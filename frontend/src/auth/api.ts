import { settingsWrite } from './settingsWrite'
import { withBasePath } from '../basePath'
import { noteOutage } from '../maintenance/maintenanceState'

// 認證相關 API 的 fetch 包裝（AUT-R05、AUT-R07、AUT-R08）。
//
// AUT-R30：前端不得讀取、儲存或自行傳送登入 token，Cookie 由瀏覽
// 器依同源規則自動處理，因此每個請求都明確帶
// `credentials: 'same-origin'`，且不手動設定 `Authorization` 或
// `Cookie` 標頭。

import {
  applyAppearance,
  normalizeAppearance,
  type Appearance,
} from './appearance'

const AUTH_BASE = '/api/v1/auth'

export interface CurrentUser {
  // AUT-R55：正式回應必填；舊元件 fixture 省略時安全回到 system。
  appearance?: Appearance
  id: string
  username: string
  email: string | null
  name_en: string | null
  name_zh: string | null
  is_admin: boolean
  /** P2 管理權只回本人摘要；不可從舊 module/delegate 權限推算。 */
  management_rights: {
    people: boolean
    all_projects: boolean
    templates: boolean
  }
  // 內建系統帳號（DOM-R50）；正式回應必填，舊元件 fixture 可省略。
  is_system?: boolean
  must_change_password: boolean
  /** DOM-R96：目前 email 是否已驗證；舊 fixture 可省略。 */
  email_verified?: boolean
  /** AUT-R60：待本人確認的新信箱。 */
  pending_email?: string | null
  /** AUT-R61：登入後是否提示驗證信箱（後端依模式與帳號狀態決定）。 */
  email_verification_prompt?: boolean
  // 後端依有效權限算好的存取摘要（#480）：登入落點與管理頁導覽
  // 只讀這三個值，前端不自行猜測；系統管理者三者皆為 true。
  has_office_access: boolean
  has_field_access: boolean
  can_inspect_tasks: boolean
  has_template_access: boolean
  // Capability flags are computed from the same effective-access registry
  // as the API guards; older fixtures may omit them during migration.
  can_browse_templates?: boolean
  can_manage_template_library?: boolean
  /**
   * 本人在所有專案持有的固定角色鍵（去重、由高到低：manager、engineer、
   * inspector、viewer，DOM-R19）；登入落點依此判斷（ADM-R23）。
   */
  project_roles: string[]
  can_create_project: boolean
  has_project_access: boolean
  // 登入與 `me` 回傳同一份本體（AUT-R05、AUT-R08）；這四個公司欄位
  // 由我的工作台讀取，其他呼叫端不需要，所以型別上選填。
  company?: { id: string; name: string } | null
  department?: string | null
  location?: string | null
  employee_no?: string | null
  mobile: string | null
  line_id: string | null
  wechat_id: string | null
  extension_1: string | null
  extension_2: string | null
  responsibilities: string | null
  /** 登入與 /me 同時回傳相同的 P2 權限摘要。 */
  management_grants: {
    people: boolean
    all_projects: boolean
    templates: boolean
  }
}

/** 本人可修改的六欄聯絡資料；空值以 null 清除。 */
export type PersonalContactInput = Pick<
  CurrentUser,
  | 'mobile'
  | 'line_id'
  | 'wechat_id'
  | 'extension_1'
  | 'extension_2'
  | 'responsibilities'
>

const PERSONAL_CONTACT_FIELDS = [
  'extension_1',
  'extension_2',
  'mobile',
  'line_id',
  'wechat_id',
  'responsibilities',
] as const satisfies readonly (keyof PersonalContactInput)[]

/** 更新本人聯絡方式，不接受其他帳號識別欄位。 */
export async function updateMyContacts(
  input: PersonalContactInput,
): Promise<PersonalContactInput> {
  const body = Object.fromEntries(
    PERSONAL_CONTACT_FIELDS.map((field) => {
      const value = input[field]?.trim()
      return [field, value || null]
    }),
  )
  return settingsWrite('PATCH', async (signal) => {
    const response = await fetch(withBasePath(`${AUTH_BASE}/me/contact`), {
      signal,
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw await apiFailure(response)
    const payload = (await response.json()) as Partial<PersonalContactInput>
    return Object.fromEntries(
      PERSONAL_CONTACT_FIELDS.map((field) => [field, payload[field] ?? null]),
    ) as PersonalContactInput
  })
}

/** 安全保留 API 驗證錯誤中可供表單定位的 JSON Pointer 與代碼。 */
export interface ApiFieldError {
  path: string
  code: string
}

/**
 * 目前使用者、登入、變更密碼 API 回傳非預期狀態碼時拋出。
 *
 * `code` 是錯誤 envelope 的 `error.code`（沿用 `api-conventions` 的
 * dot-namespace 命名），解析不到時為 `undefined`；呼叫端需要依錯誤
 * 碼分流訊息時才用得到（例如變更密碼頁，AUT-R34），登入頁等只顯示
 * 通用訊息的呼叫端不需要讀它。
 */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  /** 錯誤 envelope 的 `error.details`；代理維護用它帶 `reason`（UDS-R40）。 */
  readonly details?: unknown
  readonly fields?: ApiFieldError[]

  constructor(
    status: number,
    code?: string,
    details?: unknown,
    fields?: ApiFieldError[],
  ) {
    super(`API 錯誤（狀態碼 ${status}）`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.fields = fields
  }
}

/** 盡力從錯誤回應本體讀出 `error.code`；解析失敗回傳 `undefined`。 */
export async function readErrorCode(
  response: Response,
): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { error?: { code?: string } }
    return body.error?.code
  } catch {
    return undefined
  }
}

/**
 * 把失敗的回應轉成 `ApiError`，保留 `code` 與 `details`（代理的
 * `reason`），並在是代理維護或上游中斷時進入維護狀態（UDS-R40）。
 * 所有不經共用 `request()` 的 JSON 呼叫都用它，這樣 `outageKindOf` 才
 * 認得出錯誤，畫面能分辨「沒有儲存」與「可能沒完成」。
 */
export async function apiFailure(response: Response): Promise<ApiError> {
  let code: string | undefined
  let details: unknown
  let fields: ApiFieldError[] | undefined
  try {
    const body = (await response.json()) as {
      error?: {
        code?: string
        details?: unknown
        fields?: unknown
      }
    }
    code = body.error?.code
    details = body.error?.details
    if (Array.isArray(body.error?.fields)) {
      fields = body.error.fields.filter(
        (field): field is ApiFieldError =>
          field !== null &&
          typeof field === 'object' &&
          'path' in field &&
          typeof field.path === 'string' &&
          field.path.startsWith('/') &&
          'code' in field &&
          typeof field.code === 'string' &&
          /^[a-z][a-z0-9_.-]{0,63}$/.test(field.code),
      )
    }
  } catch {
    // 非 JSON 錯誤回應只以狀態碼處理。
  }
  noteOutage(
    response.status,
    code,
    details,
    response.headers?.get?.('Retry-After'),
  )
  return new ApiError(response.status, code, details, fields)
}

/**
 * 取得目前使用者（`GET /api/v1/auth/me`）。
 *
 * 回傳 `null` 表示未登入（401 `auth.not_authenticated`，
 * AUT-R08）；其餘非成功狀態碼（例如網路錯誤轉成的例外、5xx）一律
 * 拋出 `ApiError`，呼叫端不應把這種情況當成「未登入」處理。
 */
export async function fetchCurrentUser(): Promise<CurrentUser | null> {
  const response = await fetch(withBasePath(`${AUTH_BASE}/me`), {
    credentials: 'same-origin',
  })

  if (response.status === 401) {
    return null
  }

  if (!response.ok) {
    throw await apiFailure(response)
  }

  const user = (await response.json()) as CurrentUser
  return user
}

/**
 * 以帳號名稱或 email 與密碼登入（`POST /api/v1/auth/login`）。
 *
 * 失敗（401 `auth.invalid_credentials`、422 或其他狀態碼）一律拋出
 * 帶狀態碼的 `ApiError`；登入頁對認證失敗顯示通用訊息，503 則提
 * 示伺服器暫時忙碌。
 */
export async function login(
  login: string,
  password: string,
): Promise<CurrentUser> {
  const response = await fetch(withBasePath(`${AUTH_BASE}/login`), {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ login, password }),
  })

  if (!response.ok) {
    throw await apiFailure(response)
  }

  const user = (await response.json()) as CurrentUser
  applyAppearance(normalizeAppearance(user.appearance))
  return user
}

/**
 * 登出（`POST /api/v1/auth/logout`）。後端一律回 204；非 2xx 一律
 * 拋出 `ApiError`，網路層級的例外（例如打不通）也會往上拋出，不
 * 吞掉——呼叫端（`LogoutButton`）只在確定登出成功時才清掉前端狀
 * 態並導向 `/login`，避免伺服器端的登入狀態與 Cookie 其實還有
 * 效，使用者卻誤以為已經登出。
 */
export async function logout(): Promise<void> {
  const response = await fetch(withBasePath(`${AUTH_BASE}/logout`), {
    method: 'POST',
    credentials: 'same-origin',
  })

  if (!response.ok) {
    throw await apiFailure(response)
  }
}

/**
 * 本人變更密碼（`POST /api/v1/auth/password`，AUT-R34）。
 *
 * 成功時後端以 `Set-Cookie` 換發登入 Cookie（AUT-R35），瀏覽器會自
 * 動處理，前端不必讀取或轉存。失敗（400 `auth.current_password_incorrect`、
 * 422 `auth.password_invalid`／`auth.password_unchanged`、403
 * `permission.denied` 或其他狀態碼）一律拋出帶 `code` 的
 * `ApiError`，呼叫端（`ChangePasswordPage`）依 `code` 顯示對應訊
 * 息，讀不到 `code` 時顯示通用錯誤訊息。
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  return settingsWrite('POST', async (signal) => {
    const response = await fetch(withBasePath(`${AUTH_BASE}/password`), {
      signal,
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    })

    if (!response.ok) {
      throw await apiFailure(response)
    }
  })
}

/** AUT-R55：本人偏好沿用認證 Cookie，不能指定別人的 user_id。 */
export async function saveAppearance(
  appearance: Appearance,
): Promise<{ appearance: Appearance }> {
  return settingsWrite('PATCH', async (signal) => {
    const response = await fetch(withBasePath(`${AUTH_BASE}/me`), {
      signal,
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance }),
    })
    if (!response.ok) {
      throw await apiFailure(response)
    }
    return (await response.json()) as { appearance: Appearance }
  })
}
