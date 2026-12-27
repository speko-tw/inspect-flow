// 現場上傳佇列的 provider 與讀取用的 hook（SHT-R72、FEV-R08、FUI-R16）。
//
// 佇列放在整個應用程式的最外層（`App.tsx` 的 `UploadQueueRoot`），現場、
// 管理端怎麼換頁都不會讓它卸載；各個登入後的外殼（`RequireAuth` 之內）
// 用 `UploadQueueUser` 告知目前是誰：換了使用者、或主動登出時才中止並
// 清空，舊使用者的照片不會以新使用者的身分送出。
// 離頁提示也歸這裡管：站內換頁一律不問，只有關閉分頁或重新整理才註冊
// `beforeunload`，交給瀏覽器內建提示（FEV-R08、FEV-AC11）。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

import { fetchCurrentUser } from '../../auth/api'
import { onSignedOut, onUserRemembered } from '../../auth/sessionMemory'
import { SESSION_EXPIRED_EVENT } from '../../http'
import { useCurrentUser } from '../../auth/useCurrentUser'
import type {
  UploadEntry,
  RetargetChange,
  UploadCounts,
  UploadedListener,
  UploadItem,
  FollowUpUploadItem,
  UploadQueueStore,
} from './types'
import type { UploadQueueOptions } from './uploadQueueStore'
import { countUploads, createUploadQueueStore } from './uploadQueueStore'

const UploadQueueContext = createContext<UploadQueueStore | null>(null)

/** 清單裡還有任何照片時，關閉分頁或重新整理要請瀏覽器提醒。 */
function useUnloadWarning(store: UploadQueueStore | null) {
  const hasEntries = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    () => (store ? store.getSnapshot().length > 0 : false),
  )
  useEffect(() => {
    if (!hasEntries) return
    function beforeUnload(event: BeforeUnloadEvent) {
      // 現代瀏覽器只顯示固定文字，不接受自訂訊息。
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [hasEntries])
}

function noopSubscribe() {
  return () => {}
}

/** 建立並管理一個佇列的生命週期：掛載時開啟，卸載時中止並清空。 */
function useQueueLifecycle(options?: UploadQueueOptions): UploadQueueStore {
  const [store] = useState(() => createUploadQueueStore(options))
  useEffect(() => {
    store.open()
    return () => store.close()
  }, [store])
  return store
}

/** 預設的登入者查詢：沿用登入守衛用的 `GET /auth/me`。 */
async function fetchCurrentUserId(): Promise<string | null> {
  return (await fetchCurrentUser())?.id ?? null
}

/**
 * 應用程式最外層的上傳佇列。主動登出、或驗證到不同的使用者時立刻
 * 中止並清空（同步，早於畫面重繪），不留「換人到外殼回報之間」的窗口。
 *
 * @param currentUserId 送出每張前確認登入者的查詢，測試可替換。
 */
export function UploadQueueRoot({
  children,
  currentUserId = fetchCurrentUserId,
}: {
  children: ReactNode
  currentUserId?: () => Promise<string | null>
}) {
  const store = useQueueLifecycle({ currentUserId })
  useUnloadWarning(store)
  useEffect(() => {
    const stopSignedOut = onSignedOut(store.reset)
    const stopRemembered = onUserRemembered(store.bindUser)
    // 任何地方收到 401（登入逾時）：暫停佇列，重新登入後續傳；不清空。
    window.addEventListener(SESSION_EXPIRED_EVENT, store.suspend)
    return () => {
      stopSignedOut()
      stopRemembered()
      window.removeEventListener(SESSION_EXPIRED_EVENT, store.suspend)
    }
  }, [store])
  return (
    <UploadQueueContext.Provider value={store}>
      {children}
    </UploadQueueContext.Provider>
  )
}

/**
 * 放在 `RequireAuth` 之內：登入的使用者和上一位不同時，上一位還沒傳完的
 * 照片中止並清空。同一位使用者在現場與管理端之間切換不受影響。
 */
export function UploadQueueUser({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser()
  const store = useContext(UploadQueueContext)
  const userId = user.id
  useLayoutEffect(() => {
    store?.bindUser(userId)
  }, [store, userId])
  return children
}

/** 沒有 provider（單元測試、獨立嵌入）時，退回元件自己的一份佇列。 */
function useStore(): UploadQueueStore {
  const shared = useContext(UploadQueueContext)
  const [local] = useState(() => (shared ? null : createUploadQueueStore()))
  useEffect(() => {
    if (!local) return
    local.open()
    return () => local.close()
  }, [local])
  useUnloadWarning(local)
  const store = shared ?? local
  if (!store) throw new Error('upload queue store is missing')
  return store
}

/** 佇列對外的介面：加入、清單、重試、捨棄，以及依單或全部的張數。 */
export interface UploadQueueApi {
  /** 全部照片（所有單）。 */
  entries: readonly UploadEntry[]
  enqueue: (item: UploadItem) => void
  enqueueFollowUp: (item: FollowUpUploadItem) => void
  resend: (localId: string) => void
  abandon: (localId: string) => void
  retarget: (localId: string, change: RetargetChange) => boolean
  /** 省略 `taskId` 為全部。 */
  counts: (taskId?: string) => UploadCounts
  /** 照片上傳成功後通知（此時已從清單移除）；回傳取消訂閱。 */
  onUploaded: (listener: UploadedListener) => () => void
}

/** 取得現場上傳佇列。 */
export function useUploadQueueApi(): UploadQueueApi {
  const store = useStore()
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const counts = useCallback(
    (taskId?: string) => countUploads(entries, taskId),
    [entries],
  )
  return useMemo(
    () => ({
      entries,
      enqueue: store.enqueue,
      enqueueFollowUp: store.enqueueFollowUp,
      resend: store.resend,
      abandon: store.abandon,
      retarget: store.retarget,
      counts,
      onUploaded: store.subscribeUploaded,
    }),
    [counts, entries, store],
  )
}

/**
 * 依單（或全部）的待上傳、上傳中、失敗張數；顯示未上傳提示用。
 * 沒有 provider 時一律是 0。
 */
export function useUploadCounts(taskId?: string): UploadCounts {
  const shared = useContext(UploadQueueContext)
  const entries = useSyncExternalStore(
    shared ? shared.subscribe : noopSubscribe,
    () => (shared ? shared.getSnapshot() : NO_ENTRIES),
  )
  return useMemo(() => countUploads(entries, taskId), [entries, taskId])
}

const NO_ENTRIES: readonly UploadEntry[] = []

/** 傳不上去的照片，依單分組，供清單頁顯示「有 N 張照片傳不上去」。 */
export interface FailedUploadGroup {
  taskId: string
  /** 辨認是哪張單的白話名稱；舊資料沒有時是空字串。 */
  taskLabel: string
  entries: readonly UploadEntry[]
}

/**
 * 失敗（含只能捨棄）的照片與處理動作。單被刪或沒權限而進不去該單頁面時，
 * 這是唯一能看到、重送或捨棄它們的地方，所以清單頁應顯示入口
 * （由 T31 的畫面使用）。
 */
export function useFailedUploads() {
  const store = useContext(UploadQueueContext)
  const entries = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    () => (store ? store.getSnapshot() : NO_ENTRIES),
  )
  const groups = useMemo(() => {
    const byTask = new Map<string, FailedUploadGroup>()
    for (const entry of entries) {
      if (entry.status !== 'failed' && entry.status !== 'rejected') continue
      const group = byTask.get(entry.taskId)
      if (group) {
        byTask.set(entry.taskId, {
          ...group,
          entries: [...group.entries, entry],
        })
      } else {
        byTask.set(entry.taskId, {
          taskId: entry.taskId,
          taskLabel: entry.taskLabel,
          entries: [entry],
        })
      }
    }
    return Array.from(byTask.values())
  }, [entries])
  const total = groups.reduce((sum, group) => sum + group.entries.length, 0)
  return {
    total,
    groups,
    resend: store?.resend ?? noop,
    abandon: store?.abandon ?? noop,
  }
}

function noop() {}
