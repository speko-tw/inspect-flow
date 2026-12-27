import { withBasePath } from '../../basePath'
import { request } from '../../http'

/** 報告收錄範圍裡一個項次的唯讀判定資料（來自這份報告的來源樹）。 */
export interface ReportPreviewPoint {
  id: string
  sequence: number
  title: string
  instruction: string
  /** 此項次的判定結果 id；尚未判定為 null。逐層勾選時要一起處理。 */
  result_id: string | null
  /** 判定結果底下的量測 id；逐層勾選時要一起處理。 */
  measurement_ids: string[]
  judgment: 'PASS' | 'FAIL' | 'NA' | null
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | null
}

/** 收錄範圍裡的照片 metadata 與受保護的縮圖／原圖 URL。 */
export interface ReportPreviewPhoto {
  id: string
  overview: boolean
  point_ids: string[]
  /** 有填才顯示；收錄選擇由獨立的 evidence_caption 決定。 */
  caption: string | null
  thumbnail_url: string
  image_url: string
}

/** 一份報告可收錄的一個查核項目（查驗單上的一張檢查表）。 */
export interface ReportPreviewItem {
  id: string
  task_id: string
  task_name: string
  zone_name: string | null
  title: string
  inspection_level: string
  completed_at: string | null
  eligible: boolean
  ineligible_reason: string | null
  points: ReportPreviewPoint[]
  photos: ReportPreviewPhoto[]
}

/** 後端 `GET /reports/{id}/sources` 的一個項目（內部節點樹）。 */
interface CoverageSourceItem {
  id: string
  task_id: string
  task_name: string
  zone_name: string | null
  title: string
  inspection_level: string
  completed_at: string | null
  eligible: boolean
  ineligible_reason: string | null
  points: {
    id: string
    sequence: number
    title: string
    instruction: string
    result: {
      id: string
      outcome: 'PASS' | 'FAIL' | 'NA'
      severity: 'MINOR' | 'MODERATE' | 'SEVERE' | null
      measurements: { id: string }[]
    } | null
  }[]
  photos: {
    id: string
    is_overview: boolean
    caption: string | null
    point_ids: string[]
  }[]
}

/** 照片縮圖與原圖走既有的內業版本端點（授權照原本的照片規則）。 */
function photoUrl(taskId: string, photoId: string, thumbnail: boolean) {
  return (
    `/api/v1/inspection-tasks/${taskId}/photos/${photoId}/image` +
    `?variant=office${thumbnail ? '&max_edge=320' : ''}`
  )
}

/**
 * 讀這份報告能收錄的項目樹，轉成畫面與勾選規則用的形狀；
 * 此 API 只查詢，不建立也不修改任何資料。
 */
export async function getReportCoverage(
  reportId: string,
  signal?: AbortSignal,
): Promise<ReportPreviewItem[]> {
  const result = await request<{ items: CoverageSourceItem[] }>(
    `/reports/${reportId}/sources`,
    { signal },
  )
  return result.items.map((item) => ({
    id: item.id,
    task_id: item.task_id,
    task_name: item.task_name,
    zone_name: item.zone_name,
    title: item.title,
    inspection_level: item.inspection_level,
    completed_at: item.completed_at,
    eligible: item.eligible,
    ineligible_reason: item.ineligible_reason,
    points: item.points.map((point) => ({
      id: point.id,
      sequence: point.sequence,
      title: point.title,
      instruction: point.instruction,
      result_id: point.result?.id ?? null,
      measurement_ids: point.result?.measurements.map((row) => row.id) ?? [],
      judgment: point.result?.outcome ?? null,
      severity: point.result?.severity ?? null,
    })),
    photos: item.photos.map((photo) => ({
      id: photo.id,
      overview: photo.is_overview,
      point_ids: photo.point_ids,
      caption: photo.caption,
      thumbnail_url: photoUrl(item.task_id, photo.id, true),
      image_url: photoUrl(item.task_id, photo.id, false),
    })),
  }))
}

/** 產生報告時送出的單一來源勾選（對應後端 RPT-R03 的逐層勾選）。 */
export interface ReportSelectionEntry {
  selection_type:
    | 'inspection_item'
    | 'inspection_point'
    | 'result'
    | 'measurement'
    | 'evidence'
    | 'evidence_caption'
  source_record_id: string
  selected: boolean
}

/** 同份重產成功的回應；`downloads` 是不含部署前綴的預覽檔路徑。 */
export interface GeneratedReport {
  report_id: string
  attempt_id: string
  status: string
  snapshot_sha256: string
  downloads: { docx: string; pdf: string }
}

/**
 * 預覽檔下載網址。後端回的是不含前綴的路徑，連結由瀏覽器直接開啟、
 * 不經 http.ts，所以要自己補部署子路徑（DPL-R09）。
 */
export function previewDownloadUrl(path: string): string {
  return withBasePath(path)
}

/** 最近一次產製結果；失敗時附白話原因，重整後仍在。 */
export interface ReportAttempt {
  status: string
  error_code: string | null
  reason?: string | null
  advice?: string | null
  started_at?: string | null
  finished_at?: string | null
}

/** 已保存的報告；重新整理與跨頁接續以此為準。 */
export interface ReportRecord {
  project_id?: string
  event_count?: number
  can_read_history?: boolean
  id: string
  series_id?: string
  current_revision_label?: string | null
  has_working_revision?: boolean
  send_no?: number | null
  sent_on?: string | null
  sent_by_name?: string | null
  owner_response?: {
    kind: 'OWNER_ACCEPTED' | 'OWNER_REJECTED'
    occurred_on: string
    note?: string | null
    actor_name?: string | null
    responder_name?: string | null
    reply_channel?: 'EMAIL' | 'MESSAGE' | 'PHONE' | 'IN_PERSON' | null
  } | null
  /** 後端明確專案角色；未提供時按查閱者處理。 */
  viewer_project_role?: string | null
  print_ready?: boolean
  print_ready_on?: string | null
  print_action?: {
    can_mark: boolean
    reason: string | null
    accepted_on: string | null
    accepted_by_name: string | null
    event_id: string | null
    expires_on: string | null
  } | null
  optional_pages?: string[]
  paper_returned_on?: string | null
  numbering?: {
    letter: string
    send_no: number
    provisional: boolean
  }
  working?: {
    report_id: string
    status: string
    letter: string
    send_no: number
  } | null
  issued_at?: string | null
  issued_by_name?: string | null
  revision_note?: string | null
  name: string | null
  status: string
  document_number: string
  revision: number
  letter?: string
  /** 舊版 API 使用 revision_label；讀取時由 adapter 正規化為 letter。 */
  revision_label?: string | null
  lifecycle?: ReportLifecycle
  preview_stale: boolean
  last_attempt: ReportAttempt | null
  /** 列表「內容」欄：已收錄的項目與照片數。 */
  /** 後端有提供檢查表張數才顯示，不以項目數推算。 */
  content?: { sheets?: number; items: number; photos: number }
  updated_at?: string | null
  /** 預覽過期時一句話說明是表單、查核資料改過或系統已更新。 */
  change_summary?: string | null
  /** 預覽由舊版系統產生（#1270）；不得說成有人改過資料。 */
  system_updated?: boolean
}

type LegacyReportRecord = Omit<ReportRecord, 'letter'> & {
  letter?: string
  revision_label?: string | null
  lifecycle?: ReportLifecycle
}

export type ReportLifecycle =
  | 'CURRENT'
  | 'SUPERSEDED_SENT'
  | 'SUPERSEDED_UNSENT'
  | 'WORKING'
  | 'GENERATING'
  | 'CANCELLED'

function lifecycleFromLegacy(record: LegacyReportRecord): ReportLifecycle {
  if (record.lifecycle) return record.lifecycle
  if (record.status === 'CANCELLED') return 'CANCELLED'
  if (record.status === 'GENERATING') return 'GENERATING'
  if (record.status === 'SUPERSEDED') return 'SUPERSEDED_SENT'
  if (record.status === 'ISSUED') return 'CURRENT'
  return 'WORKING'
}

function normalizeReportRecord(record: LegacyReportRecord): ReportRecord {
  return {
    ...record,
    letter: record.letter ?? record.revision_label ?? '',
    has_working_revision: record.working ? true : record.has_working_revision,
    lifecycle: lifecycleFromLegacy(record),
  }
}

/** 讀取新舊 API 版次字母；正規化 GET 通常已提供 letter。 */
export function reportLetter(
  record: Pick<ReportRecord, 'letter' | 'revision_label'>,
): string {
  return record.letter ?? record.revision_label ?? ''
}

/** 已存勾選與目前查核資料的落差；blocking 的會擋下產生。 */
export interface SelectionIssue {
  kind: string
  item_id: string | null
  item_title: string | null
  count: number
  blocking: boolean
  message: string
}

/** 來源內容的識別；一律是目前來源的識別。 */
export type SelectionSource = Pick<
  ReportSelectionEntry,
  'selection_type' | 'source_record_id'
>

/** RPT-R12：已存勾選對照目前來源後，挑選頁需要知道的差異。 */
export interface SelectionReview {
  /** 沒有勾選紀錄、但上次確認時就看得到的內容，視為刻意不收。 */
  not_collected: SelectionSource[]
  /** 上次確認後才出現、還沒決定要不要收錄的內容。 */
  new_sources: SelectionSource[]
  /** 重新查核後判定不同的項次，不論目前有沒有收錄。 */
  judgment_changes: {
    point_id: string
    before: 'PASS' | 'FAIL' | 'NA'
    after: 'PASS' | 'FAIL' | 'NA'
  }[]
}

/** 表單可編欄位來自樣板；`where` 說明印在哪裡，`choices` 表示單選。 */
export interface EditableField {
  key: string
  label: string
  where?: string
  help: string
  choices?: string[]
}

/** 單次產生紀錄（新的在前）。 */
export interface ReportAttemptRow extends ReportAttempt {
  number: number
}

/** 表單可編欄位來自樣板；來源查核資料另以 coverage 唯讀呈現。 */
export interface ReportDetail extends ReportRecord {
  issued_downloads?: { docx: string | null; pdf: string | null }
  review_counts?: {
    items: number
    points: number
    photos: number
    nonconforming: number
  }
  can_issue?: boolean
  can_revise?: boolean
  issue_requires_named_account?: boolean
  can_read_history?: boolean
  managers?: string[]
  text_fields: Record<string, string>
  default_name?: string
  /** 範圍改變後的新預設名稱；已套用或選過「保留」就是 null。 */
  name_proposal?: string | null
  defaults: Record<string, string>
  form_revision: number
  /** 已存的勾選，識別已對回目前來源。 */
  selections: ReportSelectionEntry[]
  /** 已核發版不再對照來源，為 null。 */
  selection_review?: SelectionReview | null
  downloads: { docx: string | null; pdf: string | null }
  coverage: {
    id: string
    title: string
    task_name: string
    zone_name: string | null
    location_text: string | null
    completed_at: string | null
    eligible?: boolean
    /** 任務的檢查層級；二級（spot_check）報告目前沿用一級格式。 */
    inspection_level?: string
  }[]
  preview_form: {
    name?: string | null
    document_number?: string
    revision_label?: string
    text_fields?: Record<string, string>
  } | null
  editable_fields: EditableField[]
  generated_at?: string | null
  preview_counts?: { items: number; photos: number } | null
  selection_issues?: SelectionIssue[]
  changes?: string[]
  attempts?: ReportAttemptRow[]
  snapshot_id?: string | null
  snapshot_sha256?: string | null
  /** 這份報告用的樣板；已核發的以當時記錄的名稱與版次為準。 */
  template_name?: string | null
  template_version?: number | null
  template_is_builtin?: boolean
  /** 抬頭的公司角色；B4ABC 之前的後端沒有這個欄位。 */
  company_roles?: ReportCompanyRole[]
}

/** 報告上的公司角色（RPT-R44）：預填值、來源與本份的逐欄覆寫。 */
export interface ReportCompanyRole {
  role_key: string
  company_id: string | null
  company_name: string | null
  /** 預填來源：專案相關公司、報告人所屬公司、手動，或沒有。 */
  source: 'PROJECT' | 'OWN_COMPANY' | 'MANUAL' | 'EMPTY'
  field_overrides: Record<string, string | null>
}

/** 以 cursor 續接報告列表，不在前端全量分頁。 */
export function listReports(
  projectId: string,
  cursor?: string,
  printReady = false,
) {
  const query = new URLSearchParams({ limit: '30' })
  if (printReady) query.set('print_ready', 'true')
  if (cursor) query.set('cursor', cursor)
  return request<{ items: LegacyReportRecord[]; next_cursor: string | null }>(
    `/projects/${projectId}/reports?${query}`,
  ).then((page) => ({
    ...page,
    items: page.items.map(normalizeReportRecord),
  }))
}

/** 讀取草稿或預覽，包括目前表單與產製當時的文字。 */
export function getReport(projectId: string, reportId: string) {
  return request<ReportDetail & LegacyReportRecord>(
    `/projects/${projectId}/reports/${reportId}`,
  ).then((report) => ({ ...report, ...normalizeReportRecord(report) }))
}

/** 送出期望版次以防止覆蓋另一人的表單；省略欄位維持原值。 */
export function saveReportForm(
  projectId: string,
  reportId: string,
  expected_form_revision: number,
  name: string,
  text_fields: Record<string, string>,
  extras: {
    optional_pages?: string[]
    company_roles?: {
      role_key: string
      company_id: string | null
      field_overrides: Record<string, string | null>
    }[]
  } = {},
) {
  return request<{ form_revision: number }>(
    `/projects/${projectId}/reports/${reportId}/form`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        expected_form_revision,
        name,
        text_fields,
        // 沒改的不送，舊後端（沒有這兩個欄位）也不會因此被拒。
        ...extras,
      }),
    },
  )
}

/** 看過新預設名稱並選「保留目前填寫」：記在報告上，不再重問。 */
export function keepDefaultName(
  projectId: string,
  reportId: string,
  expected_form_revision: number,
) {
  return request<{ form_revision: number }>(
    `/projects/${projectId}/reports/${reportId}/form`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        expected_form_revision,
        keep_default_name: true,
      }),
    },
  )
}

/** 改號仍由後端在專案鎖內確認視覺唯一性。 */
export function saveDocumentNumber(
  projectId: string,
  reportId: string,
  document_number: string,
  expected_form_revision: number,
) {
  return request<{ document_number: string; form_revision: number }>(
    `/projects/${projectId}/reports/${reportId}/document-number`,
    {
      method: 'PATCH',
      body: JSON.stringify({ document_number, expected_form_revision }),
    },
  )
}

/** 更新收錄範圍；不建立另一份報告。 */
export function saveReportSelections(
  projectId: string,
  reportId: string,
  selections: ReportSelectionEntry[],
  expected_form_revision: number,
) {
  return request<{ form_revision: number }>(
    `/projects/${projectId}/reports/${reportId}/selections`,
    {
      method: 'PUT',
      body: JSON.stringify({ selections, expected_form_revision }),
    },
  )
}

/** 同份報告重產或重試，沿用既有 attempt、lease 與快照流程。 */
export function regenerateReport(projectId: string, reportId: string) {
  return request<GeneratedReport>(
    `/projects/${projectId}/reports/${reportId}:generate`,
    { method: 'POST' },
  )
}

/** 確認後捨棄草稿；序號不倒退，取消列保留供追溯。 */
export function discardReport(projectId: string, reportId: string) {
  return request(`/projects/${projectId}/reports/${reportId}:discard`, {
    method: 'POST',
  })
}

/** 只為本份初版草稿重新配號，不改全站或專案的預設格式。 */
export function applyDefaultNumber(
  projectId: string,
  reportId: string,
  expected_form_revision: number,
  numbering: Record<string, string>,
) {
  return request<{ document_number: string; form_revision: number }>(
    `/projects/${projectId}/reports/${reportId}/document-number:default`,
    {
      method: 'POST',
      body: JSON.stringify({ ...numbering, expected_form_revision }),
    },
  )
}

/**
 * 輸入完成後檢查視覺重複；此查詢不保留編號。
 * same_serial_number：只有前綴或樓層不同、流水號相同的既有編號，
 * 只供提醒（RPT-R10）。
 */
export function checkDocumentNumber(
  projectId: string,
  reportId: string,
  value: string,
) {
  return request<{
    conflict: boolean
    document_number: string | null
    same_serial_number: string | null
  }>(
    `/projects/${projectId}/reports/${reportId}/document-number:check?` +
      new URLSearchParams({ value }),
  )
}

/** 核發只接受畫面核對過的預覽識別。 */
export function issueReport(
  projectId: string,
  reportId: string,
  expected_snapshot_id: string,
) {
  return request(`/projects/${projectId}/reports/${reportId}:issue`, {
    method: 'POST',
    body: JSON.stringify({ expected_snapshot_id }),
  })
}

/** 從現行版出新版；修訂說明只存在新版上。 */
export function reviseReport(
  projectId: string,
  reportId: string,
  revision_note: string,
  options?: { previous_sent?: boolean; previous_sent_on?: string },
) {
  const body = options ? { revision_note, ...options } : { revision_note }
  return request<{ report_id: string }>(
    `/projects/${projectId}/reports/${reportId}:revise`,
    { method: 'POST', body: JSON.stringify(body) },
  )
}

/** 同系列歷史列；舊版的核發姓名與說明不可變。 */
export interface ReportVersion {
  report_id: string
  revision: number
  letter: string
  lifecycle: ReportLifecycle
  status: string
  issued_by_name: string | null
  issued_at: string | null
  sent_on?: string | null
  revision_note: string | null
  file_names?: { docx: string | null; pdf: string | null } | null
}

/** 版次歷史有界分頁；查閱人員不呼叫此入口。 */
export function reportHistory(
  projectId: string,
  reportId: string,
  cursor?: string,
) {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : ''
  return request<{
    items: (Omit<ReportVersion, 'letter' | 'lifecycle'> & {
      letter?: string
      revision_letter?: string
      lifecycle?: ReportLifecycle
      is_current?: boolean
    })[]
    next_cursor: string | null
  }>(`/projects/${projectId}/reports/${reportId}/history${query}`).then(
    (page) => ({
      ...page,
      items: page.items.map((item) => ({
        ...item,
        letter: item.letter ?? item.revision_letter ?? '',
        lifecycle:
          item.lifecycle ??
          (item.status === 'CANCELLED'
            ? 'CANCELLED'
            : item.status === 'GENERATING'
              ? 'GENERATING'
              : item.status === 'SUPERSEDED'
                ? item.sent_on
                  ? 'SUPERSEDED_SENT'
                  : 'SUPERSEDED_UNSENT'
                : item.status === 'ISSUED'
                  ? 'CURRENT'
                  : 'WORKING'),
      })),
    }),
  )
}

/** 讀取單一報告系列的對外與內部事件歷程（RPT-R36）。 */
export function fetchReportEvents(
  projectId: string,
  reportId: string,
  options: { audience?: 'EXTERNAL' | 'INTERNAL'; cursor?: string } = {},
) {
  const query = new URLSearchParams()
  if (options.audience) query.set('audience', options.audience)
  if (options.cursor) query.set('cursor', options.cursor)
  const suffix = query.size ? `?${query}` : ''
  return request<{ items: ReportEvent[]; next_cursor: string | null }>(
    `/projects/${projectId}/reports/${reportId}/events${suffix}`,
  )
}

/** 作廢登記事件；原事件保留，原因寫入追加的作廢事件。 */
export function voidReportEvent(
  projectId: string,
  reportId: string,
  eventId: string,
  note: string,
) {
  return request(
    `/projects/${projectId}/reports/${reportId}/events/${eventId}:void`,
    { method: 'POST', body: JSON.stringify({ note }) },
  )
}

/** 報告系列歷程中的追加事件。 */
export interface ReportEvent {
  id: string
  kind: string
  created_at: string
  occurred_on?: string
  expires_on?: string | null
  actor_name: string | null
  note: string | null
  audience: 'EXTERNAL' | 'INTERNAL'
  responder_name?: string | null
  reply_channel?: 'EMAIL' | 'MESSAGE' | 'PHONE' | 'IN_PERSON' | null
  voided?: boolean
  void_of_event_id?: string | null
  report_id?: string | null
  letter?: string
  send_no?: number | null
  preview_no?: number | null
  file: { downloadable: boolean; name: string | null }
}

/** RPT-R33：沿用既有登記事件端點，不改寫報告狀態。 */
export function registerReportEvent(
  projectId: string,
  reportId: string,
  input: import('./delivery/types').EventInput,
) {
  return request(`/projects/${projectId}/reports/${reportId}/events`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** RPT-R46：缺少或未知角色時少給不多給，不從歷程權限反推角色。 */
export function isReportViewer(
  report: Pick<ReportRecord, 'viewer_project_role'>,
) {
  return !['manager', 'engineer', 'inspector'].includes(
    report.viewer_project_role ?? '',
  )
}

/** RPT-R37：專案預設欄位由既有設定端點讀取。 */
export function getReportDefaults(projectId: string) {
  return request<import('./delivery/types').ReportDefaults>(
    `/projects/${projectId}/report-defaults`,
  )
}

/** 只PATCH改過的欄位，未編輯的序號不參與驗證或清除。 */
export function patchReportDefaults(
  projectId: string,
  patch: Partial<import('./delivery/types').ReportDefaults>,
) {
  return request<import('./delivery/types').ReportDefaults>(
    `/projects/${projectId}/report-defaults`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  )
}

/** 版次以字母進位顯示；實際配號仍由後端交易決定。 */
export function nextReportLetter(letter: string): string {
  if (!/^[A-Z]+$/.test(letter)) return '下一版'
  const chars = [...letter]
  for (let i = chars.length - 1; i >= 0; i--) {
    if (chars[i] !== 'Z') {
      chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1)
      return chars.join('')
    }
    chars[i] = 'A'
  }
  return 'A' + chars.join('')
}
