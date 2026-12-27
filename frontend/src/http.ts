import { withBasePath } from './basePath'
import { noteOutage, outageKindOf } from './maintenance/maintenanceState'

// 共用 HTTP 層：JSON 請求、錯誤 envelope 解析、游標分頁與錯誤文案。
//
// 各功能區的錯誤類別（ManagementApiError、FieldApiError、
// ProjectTemplatesApiError）都繼承 HttpError，所以 `status`、`code`、
// `details` 的讀法一致，`isForbidden` 也能認得所有類別。

export const API_BASE = '/api/v1'

export interface HttpFieldError {
  path: string
  code: string
}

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

/** API 回傳非預期狀態碼時拋出；`code`、`details` 取自錯誤 envelope。 */
export class HttpError extends Error {
  readonly status: number
  readonly code?: string
  readonly details?: unknown
  declare fields?: HttpFieldError[]
  /** 回應帶了可解讀的 `Retry-After`（整數秒）時的等待秒數，如 429。 */
  declare retryAfterSeconds?: number

  constructor(status: number, code?: string, details?: unknown) {
    super(`API 錯誤（狀態碼 ${status}）`)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export type HttpErrorClass = new (
  status: number,
  code?: string,
  details?: unknown,
) => HttpError

export type PageParams = Record<string, string>

interface CursorPage<T> {
  items: T[]
  next_cursor: string | null
}

/**
 * 請求超過 `timeoutMs` 沒有回應。寫入類請求這時**不知道有沒有成功**：
 * 畫面不能說成功也不能說失敗，只能請使用者重新整理確認；不是 `HttpError`，
 * 也絕不自動重送。
 */
export class RequestTimeoutError extends Error {
  readonly method: string

  constructor(method: string) {
    super('Request timed out')
    this.name = 'RequestTimeoutError'
    this.method = method
  }
}

export interface RequestOptions {
  /** 寫入要設期限：逾時丟 `RequestTimeoutError`，讀取不設。 */
  timeoutMs?: number
}

/**
 * 送出同站 JSON 請求。成功回傳解析後的本文（204 回 `undefined`）；
 * 失敗拋出 `ErrorClass`，並盡力帶上 `error.code` 與 `error.details`。
 */
export async function request<T>(
  path: string,
  init?: RequestInit,
  ErrorClass: HttpErrorClass = HttpError,
  options: RequestOptions = {},
): Promise<T> {
  if (options.timeoutMs === undefined) return send<T>(path, init, ErrorClass)
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMs)
  try {
    return await send<T>(
      path,
      { ...init, signal: init?.signal ?? controller.signal },
      ErrorClass,
    )
  } catch (error) {
    if (timedOut) throw new RequestTimeoutError(init?.method ?? 'GET')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

async function send<T>(
  path: string,
  init: RequestInit | undefined,
  ErrorClass: HttpErrorClass,
): Promise<T> {
  const response = await fetch(withBasePath(`${API_BASE}${path}`), {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init?.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...init?.headers,
    },
  })

  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    }
    let code: string | undefined
    let details: unknown
    let fields: HttpFieldError[] | undefined
    try {
      const body = (await response.json()) as {
        error?: { code?: string; details?: unknown }
      }
      code = body.error?.code
      details = body.error?.details
      if (response.status === 422) {
        fields = parseFieldErrors(
          (body.error as { fields?: unknown } | undefined)?.fields,
        )
      }
    } catch {
      // 非 JSON 錯誤回應以狀態碼處理。
    }
    const retryAfter = response.headers?.get?.('Retry-After')
    noteOutage(response.status, code, details, retryAfter)
    const error = new ErrorClass(response.status, code, details)
    if (fields !== undefined) error.fields = fields
    // 429 等限流回應用它告訴使用者要等多久；只認整數秒，
    // HTTP-date 格式不解析（後端與代理都只送秒數）。
    if (retryAfter && /^\d{1,6}$/.test(retryAfter.trim())) {
      error.retryAfterSeconds = Number(retryAfter.trim())
    }
    throw error
  }

  if (response.status === 204) {
    return undefined as T
  }
  try {
    return (await response.json()) as T
  } catch {
    // 成功狀態碼但本文不是 JSON：是伺服器回應異常，不是連不上。
    throw new ErrorClass(response.status)
  }
}

/** 沿著 `next_cursor` 逐頁取完；`fetchPage` 自己決定怎麼送出請求。 */
export async function collectPages<T>(
  fetchPage: (cursor: string | null) => Promise<CursorPage<T>>,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | null = null
  do {
    const page: CursorPage<T> = await fetchPage(cursor)
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return items
}

/** 走完 `path` 的所有分頁（每頁 100 筆，後端上限）。 */
export function listAllPages<T>(
  path: string,
  params: PageParams = {},
  ErrorClass: HttpErrorClass = HttpError,
): Promise<T[]> {
  return collectPages<T>((cursor) => {
    const query = new URLSearchParams({ limit: '100', ...params })
    if (cursor) query.set('cursor', cursor)
    return request<CursorPage<T>>(
      `${path}?${query.toString()}`,
      undefined,
      ErrorClass,
    )
  })
}

export const NETWORK_ERROR_MESSAGE = '無法連線到伺服器，請稍後再試。'
export const SESSION_EXPIRED_MESSAGE = '登入狀態已失效，請重新登入。'
/** 寫入逾時：不知道有沒有成功，也不會自動重送。 */
export const UNSURE_SAVE_MESSAGE =
  '還不確定有沒有存到。請先重新整理確認結果，再決定要不要再做一次；系統不會自動重送。'
export const SESSION_EXPIRED_EVENT = 'inspectflow:session-expired'
export const FORBIDDEN_MESSAGE = '你沒有權限執行這項操作。'
export const SERVER_ERROR_MESSAGE = '伺服器暫時無法處理，請稍後再試。'
export const GENERIC_FAILURE_MESSAGE = '操作失敗，請稍後再試。'
/** 代理維護頁（503）：請求沒有到達 app，內容一定沒有儲存。 */
export const MAINTENANCE_MESSAGE =
  '系統維護中，這項操作沒有送出，內容尚未儲存。恢復後請再操作一次。'
/** 代理連不上 app（502／504）：寫入有可能已經完成，要先確認。 */
export const UPSTREAM_UNAVAILABLE_MESSAGE =
  '暫時連不上伺服器，這項操作可能沒有完成。恢復後請先確認內容，再決定要不要重做。'

/** 403，或錯誤碼是 `permission.denied`（兩者都代表沒有權限）。 */
export function isForbidden(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    (error.status === 403 || error.code === 'permission.denied')
  )
}

/**
 * 網址裡的 id 找不到（404）或格式不對（422）：讀取單筆資料的頁面用它
 * 判斷要顯示「找不到」頁，而不是一句通用的錯誤文字。只用在 GET 載入；
 * 寫入請求的 422 是欄位驗證錯誤，不是找不到。
 */
export function isNotFound(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    (error.status === 404 || error.status === 422)
  )
}

/**
 * 代理維護或上游中斷（UDS-R40）的就地文案；不是這類錯誤回 `null`。
 * 不經 `HttpError` 的認證、首次設定等呼叫端也用它，區分「未儲存」與
 * 「可能沒完成」。
 */
export function outageErrorMessage(error: unknown): string | null {
  const outage = outageKindOf(error)
  if (outage === 'maintenance') return MAINTENANCE_MESSAGE
  if (outage === 'upstream') return UPSTREAM_UNAVAILABLE_MESSAGE
  return null
}

export interface ErrorMessageOptions {
  /** 各頁自己的 `error.code` 特例；優先於狀態碼對應。 */
  codes?: Record<string, string>
  /** 其餘狀態碼（400、404、409、422 等）的文案。 */
  fallback?: string
}

/**
 * 錯誤文案對應表：非 HTTP 錯誤＝網路問題；401＝登入失效；
 * 403／`permission.denied`＝沒有權限；代理維護或上游中斷（UDS-R40）有專屬
 * 文案；其他 5xx＝伺服器暫時無法處理。
 * 各頁只用 `codes`、`fallback` 覆寫自己的特例。
 */
export function httpErrorMessage(
  error: unknown,
  options: ErrorMessageOptions = {},
): string {
  if (error instanceof RequestTimeoutError) return UNSURE_SAVE_MESSAGE
  if (!(error instanceof HttpError)) return NETWORK_ERROR_MESSAGE
  if (error.code && options.codes?.[error.code]) {
    return options.codes[error.code]
  }
  const outage = outageErrorMessage(error)
  if (outage) return outage
  if (error.status === 401) return SESSION_EXPIRED_MESSAGE
  if (isForbidden(error)) return FORBIDDEN_MESSAGE
  if (error.status >= 500) return SERVER_ERROR_MESSAGE
  return options.fallback ?? GENERIC_FAILURE_MESSAGE
}

/** API-R14：新物件原因碼與既有字串陣列共存，不把缺項物件當文字。 */
export function errorDetailStrings(details: unknown): string[] {
  if (Array.isArray(details)) {
    return details.filter(
      (value): value is string => typeof value === 'string',
    )
  }
  if (details && typeof details === 'object' && 'reason' in details) {
    return typeof details.reason === 'string' ? [details.reason] : []
  }
  return []
}
