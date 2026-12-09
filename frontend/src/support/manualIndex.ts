// 手冊與 Q&A 的搜尋索引介面（SUP-R09、R23）。
//
// 手冊內容與建置時索引屬 #971；本檔是支援頁與它之間的接縫：支援頁只
// 依賴這幾個函式，#971 上線時把實作換成真的索引（建置時產生），支援
// 頁的畫面、空狀態與測試不必改。在那之前沒有任何手冊頁面，所以一律
// 回傳「沒有內容」。

/** 搜尋結果的一筆；類型用來在結果上標示「手冊」或「Q&A」。 */
export interface SupportSearchResult {
  kind: 'manual' | 'faq'
  /** 站內路徑，例如 `/support/manual/basics-login`。 */
  path: string
  title: string
  /** 命中片段，純文字。 */
  snippet: string
}

/** 在手冊與 Q&A 搜尋；Q&A 優先。尚無索引時永遠是空陣列。 */
export function searchSupportContent(query: string): SupportSearchResult[] {
  void query
  return []
}

/** 依來源頁的路由樣板找「看這一頁的說明」的目標；沒有對應頁回傳 null。 */
export function manualPageForRoute(
  routePattern: string,
): { title: string; path: string } | null {
  void routePattern
  return null
}

/** 某篇手冊頁是否已上線（例如系統管理員連結只在頁面存在時顯示）。 */
export function hasManualPage(slug: string): boolean {
  void slug
  return false
}
