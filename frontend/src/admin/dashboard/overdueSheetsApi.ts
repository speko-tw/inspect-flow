import { request } from '../../http'
import type { OverdueSheetPage } from '../../sheets'

/** 每次載入的筆數；更多用游標接續。 */
export const OVERDUE_PAGE_SIZE = 20

/**
 * 逾期查驗單（以單為單位）：`GET /admin/dashboard/overdue-sheets`。
 * 契約的 `PageQuery` 只有分頁欄位，專案篩選（`project_id`）是這支端點另有的
 * 查詢參數，所以直接走共用 `request`。
 */
export function listOverdueSheets(
  projectId?: string,
  cursor?: string | null,
): Promise<OverdueSheetPage> {
  const query = new URLSearchParams({ limit: String(OVERDUE_PAGE_SIZE) })
  if (projectId) query.set('project_id', projectId)
  if (cursor) query.set('cursor', cursor)
  return request<OverdueSheetPage>(
    `/admin/dashboard/overdue-sheets?${query.toString()}`,
  )
}
