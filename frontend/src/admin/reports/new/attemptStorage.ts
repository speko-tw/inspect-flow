/**
 * 「送出中／結果不明」的建立請求（冪等鍵與當次內容）存在瀏覽器分頁儲存：
 * 重新整理或改選又改回來，都能用原本的鍵確認，不會換新鍵再多做一份。
 *
 * 做法與缺失登記的暫存相同：sessionStorage、鍵名含版本、使用者與專案，
 * 保留一天，確認結果、取消或登出時清掉；存不進去（容量滿、停用儲存）時
 * 退回記憶體，本次開啟期間仍用同一把鍵。只存冪等鍵與查驗單識別，不存照片。
 */
import { onSignedOut } from '../../../auth/sessionMemory'

const PREFIX = 'inspectflow.report.'

/** 保留期限：一天。 */
export const ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000

interface Envelope<T> {
  savedAt: number
  value: T
}

const memory = new Map<string, Envelope<unknown>>()

/** 組出儲存鍵：種類（含版本）、使用者、專案。 */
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

export function saveAttempt<T>(key: string, value: T, now = Date.now()): void {
  const envelope: Envelope<T> = { savedAt: now, value }
  try {
    sessionStorage.setItem(key, JSON.stringify(envelope))
    memory.delete(key)
  } catch {
    memory.set(key, envelope)
  }
}

/** 讀取未過期的內容；格式不對或逾期會一併清除。 */
export function loadAttempt<T>(
  key: string,
  valid: (value: unknown) => value is T,
  now = Date.now(),
): T | null {
  let envelope: Envelope<unknown> | undefined
  try {
    const raw = sessionStorage.getItem(key)
    if (raw) envelope = JSON.parse(raw) as Envelope<unknown>
  } catch {
    envelope = undefined
  }
  envelope ??= memory.get(key)
  if (!envelope) return null
  if (
    typeof envelope.savedAt !== 'number' ||
    now < envelope.savedAt ||
    now - envelope.savedAt >= ATTEMPT_TTL_MS ||
    !valid(envelope.value)
  ) {
    removeAttempt(key)
    return null
  }
  return envelope.value
}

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

// 主動登出時一併清掉（AUT-R30 的精神：登出後不留下上一位的暫存）。
onSignedOut(clearAllAttempts)
