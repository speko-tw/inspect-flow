import { withBasePath } from '../../basePath'
import {
  HttpError,
  HttpTimeoutError,
  httpErrorMessage,
  request,
  SESSION_EXPIRED_EVENT,
} from '../../http'
import { noteOutage } from '../../maintenance/maintenanceState'

/** RPT-R06：只有名稱、說明與版本的樣板資料，不帶專案報告內容。 */
export interface ReportTemplate {
  id: string
  name: string
  description: string
  is_builtin: boolean
  active_version_id: string | null
  /** 名稱與說明的修訂號；改名時帶回，避免蓋掉別人剛存的內容。 */
  metadata_revision?: number
  /** 內建樣板沒有自選版本時，跟著系統更新換用新版面。 */
  follows_system?: boolean
  active_version?: number | null
  /** 使用中版本的報告份數；只有範本管理權者拿得到，其他人是 null。 */
  issued_report_count?: number | null
  pending_report_count?: number | null
  updated_at?: string
}

/** 每個標記的位置用來協助使用者回 Word 修正。 */
export interface TemplateMapping {
  fields: { name: string; source_path: string; location: string }[]
  blocks: { kind: string; name: string; location: string }[]
}

/** 移除後保留版次紀錄；畫面不得再提供該版檔案。 */
export interface TemplateVersion {
  id: string
  version: number
  active: boolean
  removed_at: string | null
  mapping: TemplateMapping
  /** 系統隨程式更新帶來的內建版面，不是管理者上傳的。 */
  is_system?: boolean
  change_note?: string
  created_at?: string
  created_by_name?: string | null
  issued_report_count?: number | null
  pending_report_count?: number | null
}

/** 檢查出的一個問題：哪個標記、在哪裡、怎麼改，以及可直接貼上的寫法。 */
export interface TemplateIssue {
  code: string
  marker: string
  location: string
  hint: string
  suggestion: string | null
}

/** 移除前顯示伺服器計算的影響範圍，送出時仍由伺服器重查。 */
export interface RemovalImpact {
  pending_report_count: number
  replacement_version: number | null
}

const base = '/reports/templates'
/** 樣板寫入必須有結束點；逾時不代表後端沒有完成。 */
export const TEMPLATE_TIMEOUT_MS = 30_000
/** 只讀取全域樣板中繼資料，不取專案報告。 */
export const listTemplates = (signal?: AbortSignal, timeoutMs?: number) =>
  request<{ items: ReportTemplate[] }>(base, { signal }, HttpError, {
    timeoutMs,
  })
/** 包含已移除版次的紀錄，供管理者核對歷程。 */
export const listVersions = (
  id: string,
  signal?: AbortSignal,
  timeoutMs?: number,
) =>
  request<{ items: TemplateVersion[] }>(
    `${base}/${id}/versions`,
    { signal },
    HttpError,
    { timeoutMs },
  )

/** 檢查不保存；匯入時後端再次驗證同一份檔案。 */
export function checkTemplate(file: File, signal?: AbortSignal) {
  const body = new FormData()
  body.set('file', file)
  return request<{ mapping: TemplateMapping }>(
    `${base}:check`,
    { method: 'POST', body, signal },
    HttpError,
    { timeoutMs: TEMPLATE_TIMEOUT_MS },
  )
}

/** 成功匯入只增加未啟用版本，之後明確確認才啟用。 */
export function importTemplate(
  file: File,
  name: string,
  description: string,
  templateId?: string,
  uploadRequestId?: string,
  signal?: AbortSignal,
  changeNote = '',
) {
  const body = new FormData()
  body.set('file', file)
  body.set('name', name)
  body.set('description', description)
  if (templateId) {
    body.set('template_id', templateId)
    body.set('change_note', changeNote)
    if (uploadRequestId) body.set('upload_request_id', uploadRequestId)
  }
  return request<{ template_id: string; version_id: string; version: number }>(
    base,
    { method: 'POST', body, signal },
    HttpError,
    { timeoutMs: TEMPLATE_TIMEOUT_MS },
  )
}

/** 編修父樣板文字，不改已保存版本與報告快照；別人先存過就會被拒絕。 */
export function updateTemplate(
  id: string,
  name: string,
  description: string,
  expectedRevision: number,
) {
  return request<ReportTemplate>(
    `${base}/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        name,
        description,
        expected_revision: expectedRevision,
      }),
    },
    HttpError,
    { timeoutMs: TEMPLATE_TIMEOUT_MS },
  )
}
/** RPT-R06：只有確認操作才切換之後新報告可選的版本。 */
export const activateTemplate = (id: string, versionId: string) =>
  request(
    `${base}/${id}/versions/${versionId}:activate`,
    { method: 'POST' },
    HttpError,
    { timeoutMs: TEMPLATE_TIMEOUT_MS },
  )
/** 移除前由後端計算最新未核發影響份數。 */
export const getRemovalImpact = (id: string, versionId: string) =>
  request<RemovalImpact>(
    `${base}/${id}/versions/${versionId}/removal-impact`,
    undefined,
    HttpError,
    { timeoutMs: TEMPLATE_TIMEOUT_MS },
  )
/** RPT-AC33：完成影響確認後移除，後端仍重查並行狀態。 */
export const removeTemplateVersion = (
  id: string,
  versionId: string,
  impact?: RemovalImpact,
) =>
  request(
    `${base}/${id}/versions/${versionId}`,
    {
      method: 'DELETE',
      ...(impact
        ? {
            body: JSON.stringify({
              expected_pending_report_count: impact.pending_report_count,
              expected_replacement_version: impact.replacement_version,
            }),
          }
        : {}),
    },
    HttpError,
    { timeoutMs: TEMPLATE_TIMEOUT_MS },
  )

/** 一般下載與預覽連結均保留部署子路徑。 */
export function templateFileUrl(
  id: string,
  versionId: string,
  preview = false,
) {
  const file = preview ? 'preview' : 'docx'
  return withBasePath(`/api/v1${base}/${id}/versions/${versionId}/${file}`)
}

/** 檢查沒過時的全部問題；其他錯誤（檔案太大、斷線）回空陣列。 */
export function templateIssues(error: unknown): TemplateIssue[] {
  if (!(error instanceof HttpError)) return []
  const issues = (error.details as { issues?: unknown } | undefined)?.issues
  return Array.isArray(issues) ? (issues as TemplateIssue[]) : []
}

/** 以台北日期顯示上傳與更新時間；沒有時間就回傳破折號。 */
export function templateDate(value: string | null | undefined): string {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

/** 使用份數；查閱人員拿不到份數時回空字串，畫面就不顯示。 */
export function templateUsage(row: {
  issued_report_count?: number | null
  pending_report_count?: number | null
}): string {
  if (row.issued_report_count == null) return ''
  return (
    `已核發 ${row.issued_report_count} 份・` +
    `未核發 ${row.pending_report_count ?? 0} 份`
  )
}

/** 可照著改的示範樣板；內容完全虛構，原檔直接上傳就會通過檢查。 */
export const exampleTemplateUrl = () => withBasePath(`/api/v1${base}/example`)

/** 把受限的安全 hint／位置轉成使用者能採取動作的錯誤訊息。 */
export function templateError(error: unknown): string {
  if (error instanceof HttpTimeoutError) {
    return error.uncertain
      ? '還不確定是否已儲存，請先重新確認，請勿再次送出。'
      : '讀取逾時，請重新載入後再試。'
  }
  if (error instanceof HttpError) {
    const detail = error.details as
      | {
          hint?: unknown
          location?: unknown
          code?: unknown
        }
      | undefined
    const hints: Record<string, string> = {
      TEMPLATE_VERSION_ACTIVE: '這版正在使用，請先啟用別的版本再移除。',
      TEMPLATE_VERSION_BUSY: '有人正在使用這版樣板，請稍後再試。',
      TEMPLATE_VERSION_REMOVED: '這個版本已被移除，請重新載入版本清單。',
      TEMPLATE_NAME_CONFLICT: '已有同名樣板，請換個容易辨認的名稱。',
    }
    if (typeof detail?.hint === 'string') {
      return (
        detail.hint +
        (typeof detail.location === 'string' ? `（${detail.location}）` : '')
      )
    }
    if (typeof detail?.code === 'string' && hints[detail.code]) {
      return hints[detail.code]
    }
    if (error.status === 403) return '沒有權限操作，請找範本管理者協助。'
  }
  return httpErrorMessage(error)
}

/** 同站驗權後載入合成 PDF；錯誤沿既有維護與登入逾時通知。 */
export async function loadTemplatePreview(
  templateId: string,
  versionId: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(templateFileUrl(templateId, versionId, true), {
    credentials: 'same-origin',
    signal,
  })
  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    }
    const body = (await response.json().catch(() => ({}))) as {
      error?: { code?: string; details?: unknown }
    }
    const { code, details } = body.error ?? {}
    noteOutage(
      response.status,
      code,
      details,
      response.headers.get('Retry-After'),
    )
    throw new HttpError(response.status, code, details)
  }
  if (!response.headers.get('Content-Type')?.includes('application/pdf')) {
    throw new Error('INVALID_PREVIEW')
  }
  return URL.createObjectURL(await response.blob())
}
