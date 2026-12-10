// 支援中心站內連結的 `location.state`（SUP-R05、R23）。
//
// 除了來源頁 `from`，點進搜尋結果時還要記住「搜尋了什麼、從哪一頁
// 搜的」，文章上方才有「回到搜尋結果」。這兩個欄位只用在那一次
// 跳轉；其他站內連結（入口卡、目錄）必須先拿掉，否則後面的文章會
// 誤顯示過期的搜尋結果連結。

/** 搜尋所在的頁面：支援頁的區塊 ②、手冊首頁或 Q&A 清單。 */
const RETURN_PATTERN = /^\/support(?:\/(?:manual|faq))?(?:#help)?$/

type StateRecord = Record<string, unknown>

function asRecord(state: unknown): StateRecord | null {
  return typeof state === 'object' && state !== null
    ? (state as StateRecord)
    : null
}

/** 拿掉搜尋欄位，只保留來源頁等其他狀態；沒有內容時回傳 `undefined`。 */
export function stripSearch(state: unknown): unknown {
  const record = asRecord(state)
  if (!record) return state ?? undefined
  const rest = { ...record }
  delete rest.searchQuery
  delete rest.searchReturn
  return Object.keys(rest).length > 0 ? rest : undefined
}

/** 目前頁面的「搜尋位置」：支援頁的搜尋在區塊 ②，要回到 `#help`。 */
export function searchLocationKey(pathname: string): string {
  return pathname === '/support' ? '/support#help' : pathname
}

/** 在既有狀態上記下這次搜尋。 */
export function withSearch(
  state: unknown,
  query: string,
  returnTo: string,
): StateRecord {
  return {
    ...(asRecord(stripSearch(state)) ?? {}),
    searchQuery: query,
    searchReturn: returnTo,
  }
}

export interface SearchReturn {
  query: string
  /** 站內路徑，可能帶 `#help`。 */
  to: string
}

/** 讀出搜尋紀錄；欄位缺漏或不是預期的路徑時回傳 `null`。 */
export function readSearchReturn(state: unknown): SearchReturn | null {
  const record = asRecord(state)
  if (!record) return null
  const { searchQuery, searchReturn } = record
  if (
    typeof searchQuery !== 'string' ||
    searchQuery.trim() === '' ||
    typeof searchReturn !== 'string' ||
    !RETURN_PATTERN.test(searchReturn)
  ) {
    return null
  }
  return { query: searchQuery, to: searchReturn }
}
