import { withBasePath } from '../../basePath'
import { request } from '../../http'

/** 報告預覽中單一查核項次的唯讀判定資料。 */
export interface ReportPreviewPoint {
  id: string
  sequence: number
  title: string
  instruction: string
  /** 此項次的判定結果 id；尚未判定為 null。產生報告時要逐層勾選。 */
  result_id: string | null
  /** 判定結果底下的量測 id；產生報告時要逐層勾選。 */
  measurement_ids: string[]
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

/** 產生報告時送出的單一來源勾選（對應後端 RPT-R03 的逐層勾選）。 */
export interface ReportSelectionEntry {
  selection_type:
    | 'inspection_item'
    | 'inspection_point'
    | 'result'
    | 'measurement'
    | 'evidence'
  source_record_id: string
  selected: boolean
}

/** 產生成功的回應；`downloads` 是不含部署前綴的預覽檔路徑。 */
export interface GeneratedReport {
  report_id: string
  attempt_id: string
  status: string
  snapshot_sha256: string
  downloads: { docx: string; pdf: string }
}

/** 送出勾選，產生一份新的預覽報告（內建 DEMO 樣板）。 */
export function generateReport(
  projectId: string,
  selections: ReportSelectionEntry[],
): Promise<GeneratedReport> {
  return request(`/projects/${projectId}/reports:generate`, {
    method: 'POST',
    body: JSON.stringify({ selections }),
  })
}

/**
 * 預覽檔下載網址。後端回的是不含前綴的路徑，連結由瀏覽器直接開啟、
 * 不經 http.ts，所以要自己補部署子路徑（DPL-R09）。
 */
export function previewDownloadUrl(path: string): string {
  return withBasePath(path)
}
