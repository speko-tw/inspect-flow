import { withBasePath } from '../basePath'
import { HttpTimeoutError, outageErrorMessage } from '../http'
import { settingsWrite, UNCERTAIN_MAIL_MESSAGE } from './settingsWrite'
import { ApiError, apiFailure } from './api'

// 帳號郵件流程的 API 包裝（#966、#1210、#1211；AUT-R57～R61）。
// 一律 same-origin；token 只出現在請求本體，不進 URL（AUT-R57）。

const AUTH_BASE = '/api/v1/auth'

/** 伺服器的固定回應：`simulated` 代表 dry-run，不會寄出實際郵件。 */
export interface DeliveryNotice {
  delivery: 'queued' | 'simulated'
}

async function post<T = void>(
  path: string,
  body?: Record<string, unknown>,
  parse = false,
  bounded = false,
): Promise<T> {
  async function send(signal?: AbortSignal): Promise<T> {
    const response = await fetch(withBasePath(`${AUTH_BASE}${path}`), {
      ...(signal ? { signal } : {}),
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) throw await apiFailure(response)
    return (parse ? await response.json() : undefined) as T
  }
  return bounded ? settingsWrite('POST', send) : send()
}

/** 忘記密碼：不論帳號是否存在、是否符合資格，回應都相同（AUT-R58）。 */
export function requestPasswordReset(login: string): Promise<DeliveryNotice> {
  return post<DeliveryNotice>('/password-reset-requests', { login }, true)
}

/** 用信中連結的 token 設定新密碼；成功後不會登入。 */
export function resetPassword(
  token: string,
  newPassword: string,
): Promise<void> {
  return post('/password-resets', { token, new_password: newPassword })
}

/**
 * 接受邀請（AUT-R62）：本人用信中連結的 token 設定自己的密碼；成功
 * 後帳號啟用、email 同時驗證，但不會自動登入。
 */
export function acceptInvitation(
  token: string,
  password: string,
): Promise<void> {
  return post('/invitation-acceptances', { token, password })
}

/** 本人一鍵寄驗證信（AUT-R61）。 */
export function requestEmailVerification(): Promise<DeliveryNotice> {
  return post<DeliveryNotice>(
    '/email-verification-requests',
    undefined,
    true,
    true,
  )
}

/** 確認信箱；只設驗證標記，不改密碼也不登入。 */
export function confirmEmailVerification(token: string): Promise<void> {
  return post('/email-verifications', { token })
}

/** 變更登入 email：驗現密碼後寄確認信，確認前正式 email 不變（AUT-R60）。 */
export function requestEmailChange(
  currentPassword: string,
  email: string,
): Promise<DeliveryNotice> {
  return post<DeliveryNotice>(
    '/email-change-requests',
    { current_password: currentPassword, email },
    true,
    true,
  )
}

/** 已登入的本人以 token 與現密碼確認新信箱。 */
export function confirmEmailChange(
  token: string,
  currentPassword: string,
): Promise<void> {
  return post('/email-changes', {
    token,
    current_password: currentPassword,
  })
}

/** 變更密碼第一步：驗現密碼後寄確認連結，不改密碼（AUT-R59）。 */
export function requestPasswordChange(
  currentPassword: string,
): Promise<DeliveryNotice> {
  return post<DeliveryNotice>(
    '/password-change-requests',
    { current_password: currentPassword },
    true,
    true,
  )
}

/** 變更密碼第二步：已登入的本人以 token 設定新密碼。 */
export function confirmPasswordChange(
  token: string,
  newPassword: string,
): Promise<void> {
  return post('/password-changes', { token, new_password: newPassword })
}

/** 各頁共用的錯誤文案：先看特例錯誤碼，再看限流與一般失敗。 */
export function mailFlowErrorMessage(
  error: unknown,
  codes: Record<string, string>,
  fallback: string,
): string {
  if (error instanceof HttpTimeoutError) return UNCERTAIN_MAIL_MESSAGE
  const outage = outageErrorMessage(error)
  if (outage) return outage
  if (error instanceof ApiError) {
    if (error.code && codes[error.code]) return codes[error.code]
    if (error.status === 429) return '寄信次數過多，請稍後再試。'
    if (error.status === 503 && error.code === 'mail.disabled') {
      return '郵件功能尚未啟用，請聯絡貴公司的系統管理員。'
    }
    if (error.status === 401) return '登入狀態已失效，請重新登入後再試。'
  }
  return fallback
}
