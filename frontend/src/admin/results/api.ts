import { collectPages, request } from '../../http'
import {
  canvasToJpeg,
  loadImageSource,
  renderFieldVersion,
  sha256Hex,
  type ImageSource,
} from '../../field/evidence/imageEdit'
import { readCaptureTime } from '../../field/evidence/captureTime'

/** 解碼或重新編碼失敗時，讓表單指出照片內容問題而非一般儲存失敗。 */
export class FollowUpPhotoError extends Error {
  constructor() {
    super('照片格式或內容無法處理，請改選 JPEG、PNG 或 WebP 照片。')
    this.name = 'FollowUpPhotoError'
  }
}

/** CMV-R22：歷程使用寫入時的身分快照，不回查目前帳號。 */
export type Identity = {
  name_zh: string | null
  company_name?: string | null
  department?: string | null
  is_external_collaborator?: boolean
}

/** CMV-R06：內業結果含改善摘要；作廢結果由獨立端點取得。 */
export type Result = {
  point_id: string
  outcome: 'PASS' | 'FAIL' | 'NA'
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | null
  comment: string | null
  na_reason: string | null
  measurements: Array<{ field_id: string; value: string; unit: string | null }>
  revision: number
  recorded_by: { name_zh: string | null; is_me: boolean }
  updated_at: string
  voided_at: string | null
  void_reason: string | null
  follow_up: {
    status: 'OPEN' | 'NOT_IMPROVED' | 'IMPROVED'
    count: number
    latest: { created_at: string; note: string } | null
  } | null
}

/** CMV-R03：欄位名稱與單位來自任務快照，值以字串保存。 */
export type MeasurementField = {
  id: string
  name: string
  field_type: 'number' | 'text'
  unit: string | null
}

/** CMV-R06：未作答保留 null，避免把待補查誤認成符合。 */
export type Point = {
  point_id: string
  sequence: number
  title: string
  measurement_fields: MeasurementField[]
  result: Result | null
}

/** CMV-R19：依查核項目分組，待重查與不符合分開計數。 */
export type ResultSheet = {
  items: Array<{
    item_id: string
    title: string
    item_status: string
    needs_reinspection: boolean
    points: Point[]
  }>
  has_defects: boolean
}

/** CMV-R13：改善登記只增不改，每筆保留自己的照片與登記人。 */
export type FollowUp = {
  id: string
  outcome: 'IMPROVED' | 'NOT_IMPROVED'
  note: string
  created_at: string
  created_by: Identity
  photos: Array<{
    id: string
    caption: string | null
    uploaded_at: string
    captured_at: string | null
    image_version?: string
  }>
}

/** CMV-R11：原檢查人與更正者快照由後端保存，前端不得自行比對。 */
export type Correction = {
  id: string
  target_type: string
  target_id: string
  before: Record<string, unknown>
  after: Record<string, unknown>
  reason: string | null
  corrected_by: Identity
  is_original_inspector: boolean
  corrected_at: string
}

/** CMV-R06：讀取目前任務結果，權限由頁面先封閉、後端再覆核。 */
export function getResults(taskId: string): Promise<ResultSheet> {
  return request(`/inspection-tasks/${taskId}/results`)
}

/** 歷史資料沿 cursor 取完，避免默默遺漏第一頁之後的紀錄。 */
export function readHistory<T>(path: string): Promise<T[]> {
  return collectPages((cursor) => {
    const query = new URLSearchParams({ limit: '100' })
    if (cursor) query.set('cursor', cursor)
    return request<{ items: T[]; next_cursor: string | null }>(
      `${path}?${query}`,
    )
  })
}

/** CMV-R13：先上傳照片取得識別，登記時才掛接；重試沿用冪等鍵。 */
export async function uploadFollowUpPhoto(
  taskId: string,
  pointId: string,
  file: File,
  uploadKey: string,
): Promise<{ id: string }> {
  let source: ImageSource | undefined
  let prepared: Blob
  let capturedAt: string | null
  try {
    source = await loadImageSource(file)
    capturedAt = await readCaptureTime(file)
    // 與現場共用縮放／JPEG／metadata 清理，不能把原檔送給只收 JPEG 的 API。
    prepared = await canvasToJpeg(
      renderFieldVersion(source, { rotation: 0, brightness: 0 }),
    )
  } catch {
    throw new FollowUpPhotoError()
  } finally {
    source?.release()
  }
  const sha256 = await sha256Hex(prepared)
  const form = new FormData()
  form.append('file', prepared, 'photo.jpg')
  form.append('sha256', sha256)
  form.append('capture_source', 'library')
  if (capturedAt) form.append('captured_at', capturedAt)
  return request(
    `/inspection-tasks/${taskId}/results/${pointId}/follow-up-photos`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': uploadKey },
      body: form,
    },
  )
}

/** CMV-R13：只送登記欄位，改善狀態及計數一律讀回後端結果。 */
export function registerFollowUp(
  taskId: string,
  pointId: string,
  input: { outcome: string; note: string; photo_ids: string[] },
): Promise<unknown> {
  return request(`/inspection-tasks/${taskId}/results/${pointId}/follow-ups`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** CMV-R11：保留版本檢查；完成後更正不允許改判定或嚴重度。 */
export function correctResult(
  taskId: string,
  pointId: string,
  input: {
    expected_revision: number
    comment?: string
    na_reason?: string
    measurements: Array<{ field_id: string; value: string }>
    reason: string
  },
): Promise<Result> {
  return request(`/inspection-tasks/${taskId}/results/${pointId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}
