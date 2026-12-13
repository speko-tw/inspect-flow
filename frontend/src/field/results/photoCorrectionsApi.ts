import { HttpError, SESSION_EXPIRED_EVENT, request } from '../../http'
import type { HttpFieldError } from '../../http'
import { noteOutage } from '../../maintenance/maintenanceState'
import { photoImageUrl } from '../evidence/evidenceApi'
import type {
  CaptureSource,
  FieldEditSummary,
  UploadResponse,
} from '../evidence/types'
import { sha256Hex } from '../evidence/imageEdit'

/** 完成後照片更正的 API 錯誤，保留共用 HTTP 錯誤欄位。 */
export class PhotoCorrectionApiError extends HttpError {
  constructor(status: number, code?: string, details?: unknown) {
    super(status, code, details)
    this.name = 'PhotoCorrectionApiError'
  }
}

/** 成功寫入但回應格式異常；呼叫端應重讀照片狀態。 */
export class PhotoCorrectionResponseError extends Error {
  constructor() {
    super('Photo correction response has an unexpected shape')
    this.name = 'PhotoCorrectionResponseError'
  }
}

/** 註記更正只帶目前值以防多人同時編輯。 */
export interface PhotoCaptionCorrection {
  expected_caption: string | null
  caption: string | null
  reason?: string | null
}

/** 呼叫端先備妥替換內容，確保重試沿用同一冪等鍵與位元組。 */
export interface PreparedFieldPhotoReplacement {
  key: string
  file: Blob
  sha256: string
  expectedSha256: string
  captureSource: CaptureSource
  reason: string
  fieldEdit?: FieldEditSummary
  capturedAt?: string | null
}

const photosBase = (taskId: string) =>
  `/inspection-tasks/${encodeURIComponent(taskId)}/photos`

function isJsonPointer(path: string): boolean {
  if (path === '') return true
  if (!path.startsWith('/')) return false
  return !/(?:~(?![01]))/.test(path)
}

function parseFieldErrors(value: unknown): HttpFieldError[] | undefined {
  if (!Array.isArray(value) || value.length > 100) return undefined
  const fields: HttpFieldError[] = []
  for (const entry of value) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).length !== 2 ||
      !('path' in entry) ||
      !('code' in entry)
    ) {
      return undefined
    }
    const { path, code } = entry as Record<string, unknown>
    if (
      typeof path !== 'string' ||
      !isJsonPointer(path) ||
      typeof code !== 'string' ||
      !code.trim()
    ) {
      return undefined
    }
    fields.push({ path, code })
  }
  return fields
}

async function throwHttpError(response: Response): Promise<never> {
  if (response.status === 401) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
  }
  let code: string | undefined
  let details: unknown
  let fields: HttpFieldError[] | undefined
  try {
    const body = (await response.json()) as {
      error?: { code?: string; details?: unknown; fields?: unknown }
    }
    code = body.error?.code
    details = body.error?.details
    if (response.status === 422) {
      fields = parseFieldErrors(body.error?.fields)
    }
  } catch {
    // 非 JSON 錯誤回應仍保留狀態碼供畫面判斷。
  }
  noteOutage(
    response.status,
    code,
    details,
    response.headers?.get?.('Retry-After'),
  )
  const error = new PhotoCorrectionApiError(response.status, code, details)
  if (fields !== undefined) error.fields = fields
  throw error
}

async function requestCorrection<T>(
  path: string,
  init: RequestInit,
): Promise<T> {
  try {
    return await request<T>(path, init, PhotoCorrectionApiError)
  } catch (error) {
    if (
      error instanceof PhotoCorrectionApiError &&
      error.status >= 200 &&
      error.status < 300
    ) {
      throw new PhotoCorrectionResponseError()
    }
    throw error
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isReplacementResponse(value: unknown): value is UploadResponse {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.task_id !== 'string' ||
    typeof value.item_id !== 'string' ||
    typeof value.is_overview !== 'boolean' ||
    !Array.isArray(value.point_ids) ||
    !(value.caption === null || typeof value.caption === 'string') ||
    !(value.captured_at === null || typeof value.captured_at === 'string') ||
    typeof value.uploaded_at !== 'string' ||
    !isRecord(value.variants)
  ) {
    return false
  }
  const variants = value.variants
  return ['field', 'office'].every((name) => {
    const variant = variants[name]
    return (
      isRecord(variant) &&
      typeof variant.sha256 === 'string' &&
      typeof variant.byte_size === 'number' &&
      typeof variant.width === 'number' &&
      typeof variant.height === 'number'
    )
  })
}

/** CMV-AC14：帶舊註記值執行完成後更正。 */
export async function correctPhotoCaption(
  taskId: string,
  photoId: string,
  body: PhotoCaptionCorrection,
): Promise<{ id: string; caption: string | null }> {
  const value = await requestCorrection<unknown>(
    `${photosBase(taskId)}/${encodeURIComponent(photoId)}/caption`,
    { method: 'PUT', body: JSON.stringify(body) },
  )
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !(value.caption === null || typeof value.caption === 'string')
  ) {
    throw new PhotoCorrectionResponseError()
  }
  return { id: value.id, caption: value.caption }
}

/** 從完整保存 FIELD JPEG 計算 SHA-256，不使用縮圖雜湊。 */
export async function fetchFieldPhotoHash(
  taskId: string,
  photoId: string,
  version: string,
): Promise<string> {
  const response = await fetch(photoImageUrl(taskId, photoId, version), {
    credentials: 'same-origin',
  })
  if (!response.ok) return throwHttpError(response)
  return sha256Hex(await response.blob())
}

/** 以原 metadata 做完成後 FIELD 替換，讓瀏覽器設定 multipart boundary。 */
export async function replaceFieldPhoto(
  taskId: string,
  photoId: string,
  prepared: PreparedFieldPhotoReplacement,
): Promise<UploadResponse> {
  const form = new FormData()
  form.append('file', prepared.file, 'photo.jpg')
  form.append('sha256', prepared.sha256)
  form.append('expected_sha256', prepared.expectedSha256)
  form.append('capture_source', prepared.captureSource)
  form.append('reason', prepared.reason)
  if (prepared.fieldEdit !== undefined) {
    form.append('field_edit', JSON.stringify(prepared.fieldEdit))
  }
  if (prepared.capturedAt) {
    form.append('captured_at', prepared.capturedAt)
  }
  const value = await requestCorrection<unknown>(
    `${photosBase(taskId)}/${encodeURIComponent(photoId)}/field-version`,
    {
      method: 'PUT',
      headers: { 'Idempotency-Key': prepared.key },
      body: form,
    },
  )
  if (!isReplacementResponse(value)) throw new PhotoCorrectionResponseError()
  return value
}
