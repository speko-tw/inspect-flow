import { getBasePath } from './basePath'
import { routeForPath } from './routes'
/** 找不到對應路由樣板時，信件內文寫的頁面描述。 */
export const UNMATCHED_ROUTE_LABEL = '未對應頁面'

/**
 * 把網址路徑換成路由樣板（例如 `/projects/:projectId`）。
 *
 * 只回傳樣板而不是實際路徑：實際路徑含專案或任務 ID，回報信件不得
 * 帶出（SUP-R11）。傳入的路徑不含 query 與 hash，也不含子路徑部署的
 * 前綴（React Router 的 `location.pathname` 已去掉 basename）。
 */
export function routePatternFor(pathname: string): string {
  return routeForPath(pathname)?.path ?? UNMATCHED_ROUTE_LABEL
}

/**
 * 回報信件「網站」欄的值：網域加部署子路徑（例如
 * `example.test/inspect-flow`），客服才分得出是同一網域下的哪個服務。
 * 未設子路徑時只有網域；結尾不加斜線。「頁面」欄則維持不含子路徑的
 * 路由樣板（#963）。
 */
export function reportSiteHost(): string {
  return `${window.location.host}${getBasePath().replace(/\/+$/, '')}`
}
