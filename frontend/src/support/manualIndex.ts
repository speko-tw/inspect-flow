// 手冊與 Q&A 的索引介面（SUP-R09、R23）。
//
// 支援頁（區塊 ②、窗口卡的管理員連結）只依賴這幾個函式；內容來自
// `manual/content.ts`，搜尋邏輯在 `manual/search.ts`。

import { getContent } from './manual/content'
import { searchContent, type SupportSearchResult } from './manual/search'

export type { SupportSearchResult }

/** 在手冊與 Q&A 搜尋；Q&A 優先。 */
export function searchSupportContent(query: string): SupportSearchResult[] {
  return searchContent(getContent(), query)
}

/** 依來源頁的路由樣板找「看這一頁的說明」的目標；沒有對應頁回傳 null。 */
export function manualPageForRoute(
  routePattern: string,
): { title: string; path: string } | null {
  const page = getContent().manual.find(
    (entry) => entry.route === routePattern,
  )
  return page
    ? { title: page.title, path: `/support/manual/${page.slug}` }
    : null
}

/** 某篇手冊頁是否已上線（例如系統管理員連結只在頁面存在時顯示）。 */
export function hasManualPage(slug: string): boolean {
  return getContent().manual.some((page) => page.slug === slug)
}
