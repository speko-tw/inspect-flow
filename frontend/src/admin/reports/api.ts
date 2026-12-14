import { request } from '../../http'

/** 報告預覽中單一查核項次的唯讀判定資料。 */
export interface ReportPreviewPoint {
  id: string
  sequence: number
  title: string
  instruction: string
  judgment: 'PASS' | 'FAIL' | 'NA' | null
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | null
}

/** 報告預覽用照片 metadata 與受保護的縮圖／原圖 URL。 */
export interface ReportPreviewPhoto {
  id: string
  overview: boolean
  point_ids: string[]
  thumbnail_url: string
  image_url: string
}

/** 專案報告挑選畫面顯示的一筆查核來源及其唯讀摘要。 */
export interface ReportPreviewItem {
  id: string
  task_id: string
  task_name: string
  plan_id: string
  plan_name: string
  zone_id: string | null
  zone_name: string | null
  project_item_id: string
  title: string
  inspection_level: string
  completed_at: string | null
  eligible: boolean
  ineligible_reason: string | null
  points: ReportPreviewPoint[]
  photos: ReportPreviewPhoto[]
}

/** 報告預覽 API 支援的專案、日期、分區與計畫篩選條件。 */
export interface ReportPreviewFilters {
  completed_from?: string
  completed_to?: string
  zone_id?: string
  work_item_id?: string
  plan_id?: string
}

/** 讀取專案報告來源；此 API 僅查詢，不建立報告草稿。 */
export async function getReportPreviewSources(
  projectId: string,
  filters: ReportPreviewFilters,
  signal?: AbortSignal,
): Promise<{ items: ReportPreviewItem[] }> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue
    if (key === 'completed_from') {
      query.set(key, `${value}T00:00:00Z`)
    } else if (key === 'completed_to') {
      query.set(key, `${value}T23:59:59.999999Z`)
    } else {
      query.set(key, value)
    }
  }
  const suffix = query.size ? `?${query.toString()}` : ''
  return request(`/projects/${projectId}/report-preview/sources${suffix}`, {
    signal,
  })
}
