import { fetchCurrentUser } from '../auth/api'
import { onSignedOut, onUserRemembered } from '../auth/sessionMemory'
import { HttpError } from '../http'
import {
  deficienciesApi,
  type FollowUpCreate,
  type FollowUpOut,
  type FollowUpState,
  type Method,
} from '../sheets'
import { newIdempotencyKey } from '../field/uploadQueue/idempotencyKey'
import { isUnreadableWrite, readWritten } from './writeGuard'

/** 只存記憶體，讓取消、切分頁與同人重登入保留輸入，不落地照片或帳號資料。 */
export interface FollowUpDraft {
  state: FollowUpState | ''
  method: Method | ''
  note: string
  pending: boolean
  error: string
  attempt?: { key: string; body: FollowUpCreate }
}

const EMPTY: FollowUpDraft = {
  state: '',
  method: '',
  note: '',
  pending: false,
  error: '',
}
const drafts = new Map<string, FollowUpDraft>()
const listeners = new Set<() => void>()
let owner: string | null = null
let generation = 0

function publish() {
  for (const listener of listeners) listener()
}

function clear() {
  generation += 1
  drafts.clear()
  publish()
}

onSignedOut(() => {
  owner = null
  clear()
})
onUserRemembered((id) => {
  if (owner !== null && owner !== id) clear()
  owner = id
})

/** 由登入守衛下的單頁提供登入者；切帳號同步清除前人的輸入。 */
export function bindDraftOwner(id: string) {
  if (owner !== null && owner !== id) clear()
  owner = id
}

/** 以登入者、單與缺失隔離草稿，避免跨單送錯內容。 */
export function draftKey(userId: string, sheetId: string, id: string) {
  return JSON.stringify([userId, sheetId, id])
}

/** React 外部記憶體草稿的穩定快照。 */
export function readDraft(key: string): FollowUpDraft {
  return drafts.get(key) ?? EMPTY
}

/** 訂閱草稿，離頁後進行中的寫入仍可完成並清掉該份草稿。 */
export function subscribeDraft(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 不確定伺服器是否已寫入時鎖住內容，先用原鍵確認結果（SHT-AC74）。 */
export function editDraft(key: string, change: Partial<FollowUpDraft>) {
  if (JSON.parse(key)[0] !== owner) return
  const before = readDraft(key)
  if (before.pending || before.attempt) return
  drafts.set(key, { ...before, ...change, error: '' })
  publish()
}

/**
 * 回傳 `'unreadable'` 代表伺服器已登記、回應讀不懂。
 * 同步佔用草稿，再呼叫 API：雙擊、重新掛載與逾時重送都沿用原請求。
 * 只有明確未寫入的 4xx 才開放改內容；斷線、401 與 5xx 保留原鍵重試。
 */
export async function registerDraft(
  key: string,
  sheetId: string,
  deficiencyId: string,
  photoIds: string[],
): Promise<FollowUpOut | 'unreadable' | null> {
  if (JSON.parse(key)[0] !== owner) return null
  const before = readDraft(key)
  if (before.pending || !before.state) return null
  const attempt = before.attempt ?? {
    key: newIdempotencyKey(),
    body: {
      state: before.state,
      method: before.method || null,
      note: before.note.trim(),
      photo_ids: photoIds,
    },
  }
  const currentGeneration = generation
  drafts.set(key, { ...before, attempt, pending: true, error: '' })
  publish()
  try {
    // Cookie 可能在其他分頁換人；同步鎖定後再查本人，連重送也要重驗。
    let identityError = ''
    try {
      const current = await fetchCurrentUser()
      if (!current) {
        identityError = '登入已過期，輸入已保留。請重新登入後再登記。'
      } else if (current.id !== JSON.parse(key)[0]) {
        identityError =
          '目前登入的帳號不同，尚未送出。輸入已保留，請改回原帳號後再登記。'
      }
    } catch {
      identityError =
        '暫時無法確認登入身分，尚未送出。輸入已保留，請稍後再試。'
    }
    if (currentGeneration !== generation || JSON.parse(key)[0] !== owner) {
      return null
    }
    if (identityError) {
      drafts.set(key, {
        ...before,
        pending: false,
        error: identityError,
      })
      publish()
      return null
    }
    const result = await deficienciesApi.registerFollowUp(
      sheetId,
      deficiencyId,
      attempt.body,
      attempt.key,
    )
    if (currentGeneration !== generation) return null
    drafts.delete(key)
    publish()
    // 已寫入但回應缺欄位：不插入半殘紀錄，交給呼叫端重讀清單。
    const read = readWritten<FollowUpOut>('FollowUpOut', result.data)
    return read.kind === 'ok' ? read.value : 'unreadable'
  } catch (error) {
    if (currentGeneration !== generation) return null
    if (isUnreadableWrite(error)) {
      drafts.delete(key)
      publish()
      return 'unreadable'
    }
    const rejected =
      error instanceof HttpError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 401 &&
      error.code !== 'deficiency.idempotency_conflict'
    const message =
      error instanceof HttpError && error.status === 401
        ? '登入已過期，輸入已保留。重新登入後按「確認登記」。'
        : rejected
          ? '未能登記，輸入已保留。請確認權限與欄位後再試。'
          : '尚未確認登記結果，輸入已保留。請再按「確認登記」。'
    drafts.set(key, {
      ...before,
      attempt: rejected ? undefined : attempt,
      pending: false,
      error: message,
    })
    publish()
    return null
  }
}
