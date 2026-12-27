/**
 * 缺失寫入「送出中／結果不明」的請求（冪等鍵與內容）存在瀏覽器分頁儲存，
 * 重新整理後仍能用原鍵確認，不會換鍵再送而多出一筆（缺失只增不刪）。
 *
 * 沿用現場輸入備份的做法（sessionStorage、鍵名含使用者與單）與專案項目草稿
 * 的保留期限（一天），鍵名帶版本，格式改動時舊資料自然失效。
 * 存不進去（容量滿、停用儲存）時退回記憶體，本次開啟期間仍用同一把鍵。
 * 只存冪等鍵與文字輸入，不存照片或檔案（照片佇列只在記憶體，見現場佇列的靜態守衛）。
 */
const PREFIX = 'inspectflow.deficiency.'

/** 保留期限：一天（與專案項目草稿相同，IP-R35）。 */
export const ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000

interface Envelope<T> {
  savedAt: number
  value: T
}

const memory = new Map<string, Envelope<unknown>>()

/** 組出儲存鍵：種類（含版本）、使用者、其餘識別。 */
export function attemptKey(
  kind: string,
  userId: string,
  ...ids: string[]
): string {
  return (
    `${PREFIX}${kind}:` +
    [userId, ...ids].map((part) => encodeURIComponent(part)).join(':')
  )
}

/** 寫入；回傳是否寫進瀏覽器（失敗時已改放記憶體）。 */
export function saveAttempt<T>(key: string, value: T, now = Date.now()): void {
  const envelope: Envelope<T> = { savedAt: now, value }
  try {
    sessionStorage.setItem(key, JSON.stringify(envelope))
    memory.delete(key)
  } catch {
    memory.set(key, envelope)
  }
}

/**
 * 讀取送出過的請求。格式不對才清除；逾期（超過保留期限）的**不默默丟掉**，
 * 結果可能已經寫入伺服器，仍回傳並標 `expired`，讓畫面先用原鍵確認一次，
 * 確認有了明確結果再清除。
 */
export function loadAttempt<T>(
  key: string,
  valid: (value: unknown) => value is T,
  now = Date.now(),
): { value: T; expired: boolean } | null {
  let envelope: Envelope<unknown> | undefined
  try {
    const raw = sessionStorage.getItem(key)
    if (raw) envelope = JSON.parse(raw) as Envelope<unknown>
  } catch {
    envelope = undefined
  }
  envelope ??= memory.get(key)
  if (!envelope) return null
  if (typeof envelope.savedAt !== 'number' || !valid(envelope.value)) {
    removeAttempt(key)
    return null
  }
  return {
    value: envelope.value,
    expired:
      now >= envelope.savedAt && now - envelope.savedAt >= ATTEMPT_TTL_MS,
  }
}

/** 確認成功、使用者取消或明確被拒後清掉。 */
export function removeAttempt(key: string): void {
  memory.delete(key)
  try {
    sessionStorage.removeItem(key)
  } catch {
    // 儲存不可用時只剩記憶體，已清除。
  }
}

/** 登出：清掉所有人的暫存（含記憶體）。 */
export function clearAllAttempts(): void {
  memory.clear()
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key)
    }
  } catch {
    // 儲存不可用就沒有東西可清。
  }
}

/** 換人登入後第一次讀取前，清掉不屬於目前使用者的暫存。 */
export function purgeOtherUsers(kind: string, userId: string): void {
  const own = `${PREFIX}${kind}:${encodeURIComponent(userId)}:`
  const prefix = `${PREFIX}${kind}:`
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix) && !key.startsWith(own)) memory.delete(key)
  }
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(prefix) && !key.startsWith(own))
        sessionStorage.removeItem(key)
    }
  } catch {
    // 儲存不可用就沒有東西可清。
  }
}

/** 測試用：模擬重新整理，記憶體消失、瀏覽器儲存還在。 */
export function forgetAttemptMemory(): void {
  memory.clear()
}
