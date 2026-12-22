// 使用單位的公開部署資訊（SUP-R33、R35）。登入頁、首次設定頁與支援頁
// 在登入前就要用，所以這兩條端點不需要登入；回應只含白名單欄位
// （名稱、環境標籤、Logo 版本與尺寸、支援窗口），不含任何專案、
// 公司或使用者資料。

import { withBasePath } from '../basePath'
import { observeResponse } from '../maintenance/maintenanceState'

/** 單一主題的 Logo：內容雜湊版本與像素尺寸（用來預留版面）。 */
export interface DeploymentLogoImage {
  version: string
  width: number
  height: number
}

/** 使用單位 Logo 的公開描述；圖檔網址由 `deploymentLogoUrl` 組出。 */
export interface DeploymentLogo {
  /** 後端已套用「沒填 `logo_alt` 就用 `display_name`」的結果。 */
  alt: string | null
  light: DeploymentLogoImage
  /** `null` 代表沒有深色版，深色主題改把淺色版放在白底板上。 */
  dark: DeploymentLogoImage | null
}

/** 一位支援窗口（SUP-R07）；`tel` 是撥號用的純淨號碼，可為空。 */
export interface DeploymentContact {
  title: string
  name: string | null
  scope: string | null
  phone: string | null
  tel: string | null
  email: string | null
  hours: string | null
  note: string | null
}

/**
 * 由後端郵件模式衍生的登入頁旗標（SUP-R33、AUT-R64）。
 * `password_reset_enabled`：dry-run／on 為 true、off 為 false；
 * `mail_delivery_notice`：只有 dry-run 且有環境標籤時才有固定提示。
 */
export interface DeploymentAuth {
  password_reset_enabled: boolean
  /** dry-run：郵件只模擬、不會真寄（與有無環境標籤無關）。 */
  mail_simulated: boolean
  mail_delivery_notice: string | null
}

/** `GET /api/v1/deployment/profile` 的回應（SUP-R33）。 */
export interface DeploymentProfile {
  identity: {
    display_name: string | null
    environment_label: string | null
  }
  branding: { logo: DeploymentLogo | null }
  support: { contacts: DeploymentContact[] }
  auth: DeploymentAuth
}

/**
 * 逾時視同失敗：這支 API 慢或不通時，登入頁與支援頁都要照常可用
 * （SUP-R14），不能讓畫面一直等它。
 */
export const PROFILE_TIMEOUT_MS = 8000

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 字串或 null；其他型別（含 undefined）視為格式不符。 */
function textOrNull(value: unknown): string | null | undefined {
  if (value === null) return null
  return typeof value === 'string' ? value : undefined
}

function parseImage(value: unknown): DeploymentLogoImage | undefined {
  if (!isRecord(value)) return undefined
  const { version, width, height } = value
  if (
    typeof version !== 'string' ||
    version === '' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !(width > 0) ||
    !(height > 0)
  ) {
    return undefined
  }
  return { version, width, height }
}

function parseLogo(value: unknown): DeploymentLogo | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const alt = textOrNull(value.alt)
  const light = parseImage(value.light)
  const dark = value.dark === null ? null : parseImage(value.dark)
  if (alt === undefined || light === undefined || dark === undefined) {
    return undefined
  }
  return { alt, light, dark }
}

function parseContact(value: unknown): DeploymentContact | undefined {
  if (!isRecord(value)) return undefined
  const name = textOrNull(value.name)
  const scope = textOrNull(value.scope)
  const phone = textOrNull(value.phone)
  const tel = textOrNull(value.tel)
  const email = textOrNull(value.email)
  const hours = textOrNull(value.hours)
  const note = textOrNull(value.note)
  if (
    typeof value.title !== 'string' ||
    value.title === '' ||
    name === undefined ||
    scope === undefined ||
    phone === undefined ||
    tel === undefined ||
    email === undefined ||
    hours === undefined ||
    note === undefined
  ) {
    return undefined
  }
  return { title: value.title, name, scope, phone, tel, email, hours, note }
}

/**
 * 欄位缺漏或型別不符一律視為 off（AUT-R64）：登入頁維持「請聯絡
 * 管理員」，不能因為這一塊壞掉就讓整份 profile 失效。
 */
function parseAuth(value: unknown): DeploymentAuth {
  const off: DeploymentAuth = {
    password_reset_enabled: false,
    mail_simulated: false,
    mail_delivery_notice: null,
  }
  if (!isRecord(value)) return off
  const notice = textOrNull(value.mail_delivery_notice)
  if (
    typeof value.password_reset_enabled !== 'boolean' ||
    notice === undefined
  ) {
    return off
  }
  return {
    password_reset_enabled: value.password_reset_enabled,
    mail_simulated: value.mail_simulated === true,
    mail_delivery_notice: notice,
  }
}

/**
 * 把回應轉成型別化的 profile；任何欄位型別不符就整份視為格式不符
 * （回傳 `null`），不拿一半的資料畫畫面。
 */
export function parseDeploymentProfile(
  body: unknown,
): DeploymentProfile | null {
  if (!isRecord(body)) return null
  const { identity, branding, support } = body
  if (!isRecord(identity) || !isRecord(branding) || !isRecord(support)) {
    return null
  }
  const displayName = textOrNull(identity.display_name)
  const environmentLabel = textOrNull(identity.environment_label)
  const logo = parseLogo(branding.logo)
  if (
    displayName === undefined ||
    environmentLabel === undefined ||
    logo === undefined ||
    !Array.isArray(support.contacts)
  ) {
    return null
  }
  const contacts: DeploymentContact[] = []
  for (const item of support.contacts) {
    const contact = parseContact(item)
    if (contact === undefined) return null
    contacts.push(contact)
  }
  return {
    identity: {
      display_name: displayName,
      environment_label: environmentLabel,
    },
    branding: { logo },
    support: { contacts },
    auth: parseAuth(body.auth),
  }
}

/**
 * 取得公開 profile（`GET /api/v1/deployment/profile`）。
 *
 * 逾時、非 2xx、網路錯誤或格式不符都會拋出錯誤，由呼叫端退回通用版
 * （登入頁、首次設定頁）或顯示「暫時無法載入」（支援頁窗口區）。
 */
export async function fetchDeploymentProfile(): Promise<DeploymentProfile> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROFILE_TIMEOUT_MS)
  try {
    const response = await fetch(withBasePath('/api/v1/deployment/profile'), {
      // AUT-AC30 要求所有請求一律 same-origin；公開端點不讀 Cookie，
      // 不影響行為。
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      // UDS-R40：代理維護或上游中斷時，頂端橫幅也要出現。
      observeResponse(response)
      throw new Error(`deployment profile ${response.status}`)
    }
    const profile = parseDeploymentProfile(await response.json())
    if (profile === null) throw new Error('deployment profile malformed')
    return profile
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 部署 Logo 的網址。profile 不回網址（子路徑部署會錯），由前端用
 * `withBasePath` 組；`v` 帶該主題自己的版本，內容變了網址就變，
 * 才能放心長期快取（SUP-R35）。
 */
export function deploymentLogoUrl(
  variant: 'light' | 'dark',
  image: DeploymentLogoImage,
): string {
  const version = encodeURIComponent(image.version)
  return withBasePath(`/api/v1/deployment/logo/${variant}?v=${version}`)
}
