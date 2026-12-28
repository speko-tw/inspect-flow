/**
 * 開查驗單「已送出、結果未確認」的暫存（只在本分頁的 sessionStorage）。
 *
 * 為什麼要存：網路卡住時使用者的第一個動作常是重新整理；若沒有留下原內容
 * 與冪等鍵，重新填再送就會重複開單。這裡存下送出前的專案、模式、原內容、
 * 冪等鍵與時間，載入頁面時先用原內容、原鍵核對。
 * 成功、明確被拒絕、使用者確認不要這批，或超過 24 小時，都清除；登出不清除
 * （已綁使用者，換人看不到，同一人重新登入仍可核對）。
 * sessionStorage 不可用（隱私模式、容量滿）時一律退回「沒有暫存」，不拋錯。
 */
const PREFIX = 'inspect-flow:open-pending:'

/** 超過一天就不再沿用，避免長期保留未確認的送出。 */
export const PENDING_OPEN_TTL_MS = 24 * 60 * 60 * 1000

export type PendingOpen<Body, Form> = {
  projectId: string
  /** 送出的人：換人登入（登入逾時後不經登出）時不得看到上一個人的內容。 */
  userId: string
  mode: string
  body: Body
  form: Form
  key: string
  savedAt: number
}

/** 暫存屬於哪一種開單表單：多張的內容有 rows 陣列，單張沒有。 */
export type PendingKind = 'single' | 'many'

/** 依內容形狀判斷種類並檢查必要欄位；形狀不對回 null（視為壞掉的暫存）。 */
export function pendingKind(form: unknown): PendingKind | null {
  if (typeof form !== 'object' || form === null) return null
  const value = form as Record<string, unknown>
  if (
    Array.isArray(value.rows) &&
    typeof value.shared === 'object' &&
    value.shared
  )
    return 'many'
  if (typeof value.name === 'string' && Array.isArray(value.locations))
    return 'single'
  return null
}

const keyOf = (projectId: string) =>
  `${PREFIX}${encodeURIComponent(projectId)}`

/** 送出前先存；存不了就算了，行為退回現行（重新整理後不會留下鍵）。 */
export function savePendingOpen<Body, Form>(
  entry: PendingOpen<Body, Form>,
): boolean {
  try {
    window.sessionStorage.setItem(
      keyOf(entry.projectId),
      JSON.stringify(entry),
    )
    return true
  } catch {
    return false
  }
}

/** 讀未過期的暫存；格式錯誤、逾期、專案或使用者不符都視為沒有並清掉。 */
export function readPendingOpen<Body, Form>(
  projectId: string,
  userId: string,
  now = Date.now(),
): PendingOpen<Body, Form> | null {
  let raw: string | null
  try {
    raw = window.sessionStorage.getItem(keyOf(projectId))
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as PendingOpen<Body, Form>
    if (
      parsed.projectId !== projectId ||
      parsed.userId !== userId ||
      typeof parsed.key !== 'string' ||
      typeof parsed.savedAt !== 'number' ||
      now - parsed.savedAt >= PENDING_OPEN_TTL_MS ||
      now < parsed.savedAt ||
      !parsed.body ||
      !parsed.form
    ) {
      clearPendingOpen(projectId)
      return null
    }
    return parsed
  } catch {
    clearPendingOpen(projectId)
    return null
  }
}

export function clearPendingOpen(projectId: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(projectId))
  } catch {
    // 不可用就沒有東西可清。
  }
}
