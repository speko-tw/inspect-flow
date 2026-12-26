// 現場照片上傳佇列的記憶體實作（SHT-R72、FEV-R07、R08、FUI-R16）。
//
// 佇列屬現場層級，不屬於任何一個畫面：離開填寫頁、回清單或換到另一張單
// 都繼續上傳，每一筆照片自帶所屬的單，所以不會送到別張單。照片只存在
// 記憶體（Blob 與物件網址），不寫 IndexedDB、localStorage 或 Cache API
// （FEV-R08、FEV-AC11）；重新整理後的保留不在本版（#811）。
//
// 處理原則（沒有規格條文的情境，由本檔統一決定）：
// - 主動登出、換使用者：`reset()` 中止所有請求、釋放預覽並清空，之後
//   不會再送出任何一筆，舊使用者的照片不會以新使用者的身分上傳。
// - 登入逾時（401）：整個佇列暫停，不讓後面的照片一張張去撞 401；
//   失敗的那張可手動重送，同一位使用者重新登入後自動沿用原冪等鍵續傳。
// - 送出每一張前先確認目前登入的人還是佇列的主人（多分頁可能已換人）；
//   不是就暫停並說明，絕不以新使用者的身分送出。確認與送出之間仍有極短
//   空窗，後端目前沒有「預期使用者」的機制可帶，見 PR 說明。
// - 失去權限（403）、任務被作廢或刪除（404）、其他不會變好的 4xx：照片
//   留在清單、標為「rejected」且不重送，由使用者看過說明後捨棄；
//   不自動丟棄使用者的照片。
// - 專案結案或封存：照片留著標為「failed」，專案恢復後可原樣重送。
// - 需求變更（409）：照片留著，可用 `retarget` 改選項目後重送。
// - 同時送出至多 `MAX_CONCURRENT_UPLOADS` 張；成功或捨棄時立即釋放檔案
//   與預覽網址，記憶體只留尚未完成的照片。

import { errorDetailStrings, HttpError } from '../../http'
import {
  getMaintenanceState,
  sleepUnlessMaintenance,
  waitForRecovery,
} from '../../maintenance/maintenanceState'
import type { UploadRequest } from '../evidence/types'
import { MAX_AUTO_RETRIES, sendWithRetry } from '../evidence/uploadRetry'
import { newIdempotencyKey } from './idempotencyKey'
import type {
  UploadEntry,
  RetargetChange,
  UploadCounts,
  UploadedListener,
  UploadItem,
  UploadQueueStore,
} from './types'

/**
 * 上傳用的 API 與說明文字（連同影像處理相關的模組）只有真的要送出照片
 * 時才載入：佇列在整個應用程式之上，管理端與登入頁不該為此多載現場的
 * 程式碼。
 */
function loadUploadDeps() {
  return Promise.all([
    import('../evidence/evidenceApi'),
    import('../evidence/messages'),
  ]).then(([api, messages]) => ({
    uploadPhoto: api.uploadPhoto,
    canResend: messages.canResend,
    uploadFailureMessage: messages.uploadFailureMessage,
  }))
}
/** 上傳模組載入失敗（多半是斷線）時的說明；照片仍留著可重送。 */
const LOAD_FAILED_MESSAGE =
  '目前連不上網路，照片仍留在這個畫面。網路恢復後請按「手動重送」。'
type UploadDeps = Awaited<ReturnType<typeof loadUploadDeps>>
let uploadDeps: UploadDeps | null = null
let uploadDepsLoading: Promise<UploadDeps> | null = null

/** 載好後同步取得（送出不再多等一個微任務）；第一次才真的載入。 */
function getUploadDeps(): UploadDeps | Promise<UploadDeps> {
  if (uploadDeps) return uploadDeps
  uploadDepsLoading ??= loadUploadDeps().then(
    (deps) => (uploadDeps = deps),
    (error: unknown) => {
      uploadDepsLoading = null
      throw error
    },
  )
  return uploadDepsLoading
}

/** 同時送出的單張請求上限（全現場合計），避免手機與弱網路被塞滿。 */
export const MAX_CONCURRENT_UPLOADS = 2

/** 一筆照片的內部紀錄；檔案只在這裡，公開檢視（`entry`）不含檔案。 */
interface Slot {
  entry: UploadEntry
  request: UploadRequest | null
  followUp?: import('./types').FollowUpUploadItem
  controller: AbortController | null
  /** 因暫停而失敗：重新登入（同一人）時自動續傳。 */
  resumeOnLogin: boolean
}

/**
 * 依單或全部統計張數。排隊與維護暫停算待上傳，送出與自動重試算上傳中，
 * 等手動重送與只能放棄的都算失敗。
 */
export function countUploads(
  entries: readonly UploadEntry[],
  taskId?: string,
): UploadCounts {
  const counts: UploadCounts = { pending: 0, uploading: 0, failed: 0 }
  for (const entry of entries) {
    if (taskId !== undefined && entry.taskId !== taskId) continue
    if (entry.status === 'waiting' || entry.status === 'paused') {
      counts.pending += 1
    } else if (entry.status === 'sending' || entry.status === 'retrying') {
      counts.uploading += 1
    } else {
      counts.failed += 1
    }
  }
  return counts
}

/** 目前登入者不是佇列的主人時，掛在照片上的說明。 */
const USER_CHANGED_MESSAGE =
  '目前登入的帳號和拍這些照片時不同，照片先不送出，仍留在這個畫面。請改回原本的帳號後按「手動重送」。'

/** 登入逾時時掛在照片上的說明（與 `evidence/messages.ts` 的 401 同文）。 */
const SESSION_MESSAGE = '登入狀態已失效，請重新登入後再上傳。'

/**
 * 送出前發現不能送（暫停中、登入逾時、帳號不符）。以 401 的 `HttpError`
 * 表示，重試機制就不會把它當成可重試的失敗。
 */
class HeldError extends HttpError {
  readonly userMessage: string
  constructor(userMessage: string) {
    super(401)
    this.name = 'HeldError'
    this.userMessage = userMessage
  }
}

export interface UploadQueueOptions {
  /**
   * 查目前登入的使用者 id；沒登入回 null，查不到（斷線等）就丟錯。
   * 沒給就不做送出前的帳號確認（單元測試、獨立嵌入）。
   */
  currentUserId?: () => Promise<string | null>
}

/** 建立一個空的佇列；呼叫 `open()` 後才接受與送出。 */
export function createUploadQueueStore(
  options: UploadQueueOptions = {},
): UploadQueueStore {
  const records = new Map<string, Slot>()
  const waiting: string[] = []
  const listeners = new Set<() => void>()
  const uploadedListeners = new Set<UploadedListener>()
  let snapshot: readonly UploadEntry[] = []
  let closed = false
  // 登入逾時或帳號不符：暫停，不再啟動新的上傳，直到重新登入或手動重送。
  let held = false
  let heldMessage = SESSION_MESSAGE
  let owner: string | null = null
  let identityCheck: Promise<'ok' | 'session' | 'mismatch'> | null = null

  /** 送出前確認登入者；同一時間的多張共用一次查詢。 */
  function checkIdentity() {
    const expected = owner
    const lookup = options.currentUserId
    if (!lookup || expected === null) return null
    identityCheck ??= lookup()
      .then((id) =>
        id === null ? 'session' : id === expected ? 'ok' : 'mismatch',
      )
      .catch(() => 'ok' as const)
      .finally(() => {
        identityCheck = null
      })
    return identityCheck
  }

  function publish() {
    snapshot = Array.from(records.values(), (record) => record.entry)
    for (const listener of Array.from(listeners)) listener()
  }

  function patch(localId: string, change: Partial<UploadEntry>) {
    const record = records.get(localId)
    if (!record) return
    record.entry = { ...record.entry, ...change }
    publish()
  }

  function drop(localId: string) {
    const record = records.get(localId)
    if (!record) return
    const index = waiting.indexOf(localId)
    if (index >= 0) waiting.splice(index, 1)
    URL.revokeObjectURL(record.entry.previewUrl)
    records.delete(localId)
    publish()
  }

  async function run(localId: string) {
    const record = records.get(localId)
    if (!record || closed || record.controller) return
    const controller = new AbortController()
    record.controller = controller
    // 同一個 request 物件（同鍵、同檔）送出所有嘗試（FEV-R07、R08）。
    const { request, entry } = record
    patch(localId, { status: 'sending', retry: 0, message: '' })
    try {
      const pendingDeps = getUploadDeps()
      const { uploadPhoto, canResend, uploadFailureMessage } =
        pendingDeps instanceof Promise ? await pendingDeps : pendingDeps
      if (controller.signal.aborted) return
      const result = await sendWithRetry(
        async () => {
          // 每一次實際送出前（含自動重試、維護恢復後）都確認：佇列沒被
          // 暫停，且目前登入的人還是照片的主人。
          if (held) throw new HeldError(heldMessage)
          const identity = checkIdentity()
          const who = identity ? await identity : 'ok'
          if (controller.signal.aborted)
            throw new DOMException('Aborted', 'AbortError')
          if (who === 'session') throw new HeldError(SESSION_MESSAGE)
          if (who === 'mismatch') throw new HeldError(USER_CHANGED_MESSAGE)
          if (record.followUp) {
            return record.followUp.send(controller.signal, async () => {
              // JPEG 處理可能耗時；傳送前再確認，避免這段期間換了帳號。
              if (held) throw new HeldError(heldMessage)
              const identity = checkIdentity()
              const who = identity ? await identity : 'ok'
              controller.signal.throwIfAborted()
              if (who === 'session') throw new HeldError(SESSION_MESSAGE)
              if (who === 'mismatch') throw new HeldError(USER_CHANGED_MESSAGE)
            })
          }
          if (!request) throw new Error('upload request is missing')
          return uploadPhoto(entry.taskId, request, controller.signal)
        },
        {
          signal: controller.signal,
          onRetry: (retry) => patch(localId, { status: 'retrying', retry }),
          // 維護中暫停：照片與冪等鍵留在這裡，恢復後同一鍵續傳一次。
          waitUntilResumed: (signal) => {
            if (!getMaintenanceState().active) return
            patch(localId, { status: 'paused', message: '' })
            return waitForRecovery(signal).then(() =>
              patch(localId, { status: 'sending', message: '' }),
            )
          },
          sleepFn: sleepUnlessMaintenance,
        },
      )
      if (controller.signal.aborted) return
      if (result.ok) {
        const done = records.get(localId)?.entry
        record.followUp?.onUploaded(result.value.id)
        drop(localId)
        if (done) {
          for (const listener of Array.from(uploadedListeners)) listener(done)
        }
        return
      }
      if (
        result.error instanceof HttpError &&
        errorDetailStrings(result.error.details).length > 0
      ) {
        // API 的 details 只含固定原因碼，不含照片位元組或個資。
        console.info(
          'Photo upload rejected:',
          errorDetailStrings(result.error.details),
        )
      }
      if (result.error instanceof HeldError) {
        hold(localId, result.error.userMessage)
        return
      }
      if (result.error instanceof HttpError && result.error.status === 401) {
        // 登入逾時：整個佇列暫停；這一張可重送，重新登入後自動續傳。
        hold(localId, uploadFailureMessage(result.error))
        return
      }
      const resendable = canResend(result.error, result.retryable)
      patch(localId, {
        status: resendable ? 'failed' : 'rejected',
        retry: MAX_AUTO_RETRIES,
        message: uploadFailureMessage(result.error),
      })
    } catch (error) {
      // 放棄時的中止不是失敗；其他例外（例如回應格式不符）當成可重送。
      if (controller.signal.aborted) return
      console.error('Photo upload failed unexpectedly:', error)
      let message = LOAD_FAILED_MESSAGE
      try {
        message = (await getUploadDeps()).uploadFailureMessage(error)
      } catch {
        // 連說明文字的模組都載不到：用固定說明，照片仍可手動重送。
      }
      patch(localId, { status: 'failed', message })
    } finally {
      if (record.controller === controller) record.controller = null
      pump()
    }
  }

  /** 中止、清空並忘掉主人；之後仍接受新的照片。 */
  function reset() {
    close()
    open()
    owner = null
  }

  function open() {
    closed = false
  }

  function close() {
    closed = true
    held = false
    heldMessage = SESSION_MESSAGE
    waiting.length = 0
    for (const record of records.values()) {
      record.controller?.abort()
      URL.revokeObjectURL(record.entry.previewUrl)
    }
    records.clear()
    if (snapshot.length > 0) publish()
  }

  /** 把一張還沒送出的照片標成可重送，等重新登入或手動重送後續傳。 */
  function park(localId: string, message: string) {
    const record = records.get(localId)
    if (!record) return
    record.resumeOnLogin = true
    const index = waiting.indexOf(localId)
    if (index >= 0) waiting.splice(index, 1)
    patch(localId, { status: 'failed', retry: MAX_AUTO_RETRIES, message })
  }

  /**
   * 暫停整個佇列：這一張與所有還沒開始的照片都標成可重送並說明原因，
   * 不讓後面的照片一張張去撞同一個問題。
   */
  function hold(localId: string, message: string) {
    held = true
    heldMessage = message
    park(localId, message)
    for (const id of [...waiting]) park(id, message)
  }

  /** 解除暫停並讓因暫停而失敗的照片重新排隊（同冪等鍵）。 */
  function resume() {
    held = false
    const parked = [...records]
      .filter(([, record]) => record.resumeOnLogin)
      .map(([localId]) => localId)
    // 先前就該送的，依原順序排在還沒開始的照片前面。
    for (const localId of parked.reverse()) {
      const record = records.get(localId)
      if (record) record.resumeOnLogin = false
      schedule(localId, true, false)
    }
    pump()
  }

  function activeCount() {
    let count = 0
    for (const record of records.values()) if (record.controller) count += 1
    return count
  }

  function pump() {
    while (
      !closed &&
      !held &&
      waiting.length &&
      activeCount() < MAX_CONCURRENT_UPLOADS
    ) {
      const localId = waiting.shift()
      // `run` 在第一個 await 之前就會標上 controller，所以下一圈的
      // `activeCount` 會把這一張算進去。
      if (localId) void run(localId)
    }
  }

  function schedule(localId: string, front = false, pumpNow = true) {
    const record = records.get(localId)
    if (closed || !record || record.controller || waiting.includes(localId))
      return
    if (held) {
      park(localId, heldMessage)
      return
    }
    if (front) waiting.unshift(localId)
    else waiting.push(localId)
    patch(localId, { status: 'waiting', message: '' })
    if (pumpNow) pump()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeUploaded(listener) {
      uploadedListeners.add(listener)
      return () => {
        uploadedListeners.delete(listener)
      }
    },
    enqueue(item: UploadItem) {
      const localId = item.request.key
      if (closed || records.has(localId)) return
      const target = {
        itemId: item.request.itemId,
        pointIds: [...item.request.pointIds],
        overview: item.request.isOverview,
      }
      records.set(localId, {
        request: item.request,
        controller: null,
        resumeOnLogin: false,
        entry: {
          localId,
          taskId: item.taskId,
          taskLabel: item.taskLabel ?? '',
          itemTitle: item.itemTitle,
          targetText: item.targetText,
          caption: item.request.caption,
          previewUrl: item.previewUrl,
          status: 'waiting',
          retry: 0,
          message: '',
          target,
          origin: item.origin
            ? { ...item.origin, pointIds: [...item.origin.pointIds] }
            : target,
        },
      })
      publish()
      schedule(localId)
    },
    enqueueFollowUp(item) {
      const localId = item.key
      if (closed || records.has(localId)) return
      // 改善照片不屬於一般照片的改選項目流程；空 itemId 不冒充檢查表。
      const target = {
        itemId: '',
        pointIds: [item.pointId],
        overview: false,
      }
      records.set(localId, {
        request: null,
        followUp: item,
        controller: null,
        resumeOnLogin: false,
        entry: {
          localId,
          taskId: item.taskId,
          taskLabel: item.taskLabel ?? '',
          itemTitle: item.itemTitle,
          targetText: '改善後照片',
          caption: '',
          previewUrl: item.previewUrl,
          status: 'waiting',
          retry: 0,
          message: '',
          target,
          origin: target,
          deficiencyId: item.deficiencyId,
        },
      })
      publish()
      schedule(localId)
    },
    resend(localId) {
      // 後端明確拒絕的照片重送也不會被收，只能捨棄（或改選項目）。
      if (records.get(localId)?.entry.status === 'rejected') return
      // 使用者主動重送就是要再試一次：解除暫停（仍不通會再暫停）。
      held = false
      const record = records.get(localId)
      if (record) record.resumeOnLogin = false
      schedule(localId)
      resume()
    },
    abandon(localId) {
      records.get(localId)?.controller?.abort()
      drop(localId)
    },
    retarget(localId: string, change: RetargetChange) {
      const record = records.get(localId)
      if (
        closed ||
        !record ||
        // 只有後端明確拒絕（沒建立任何紀錄）的才能換鍵；failed 可能
        // 已在伺服器建立，換鍵會重複。
        record.entry.status !== 'rejected' ||
        !record.request
      ) {
        return false
      }
      // 歸屬變了就是另一個請求：換新的冪等鍵，不與舊請求混在一起。
      record.request = {
        ...record.request,
        key: newIdempotencyKey(),
        itemId: change.itemId,
        isOverview: change.isOverview,
        pointIds: [...change.pointIds],
      }
      record.entry = {
        ...record.entry,
        itemTitle: change.itemTitle,
        targetText: change.targetText,
        target: {
          itemId: change.itemId,
          pointIds: [...change.pointIds],
          overview: change.isOverview,
        },
      }
      schedule(localId)
      return true
    },
    bindUser(userId) {
      if (owner !== null && owner !== userId) reset()
      const wasHeld = held
      owner = userId
      if (wasHeld) resume()
    },
    suspend() {
      // 別處收到 401（登入逾時）：沒開始的照片先停，進行中的自己會結束。
      hold('', SESSION_MESSAGE)
    },
    reset,
    open,
    close,
  }
}
