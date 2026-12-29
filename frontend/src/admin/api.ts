// 使用者與公司管理 API（DOM-R04、DOM-R05、DOM-R06、DOM-R14）。

import {
  RequestTimeoutError,
  errorDetailStrings,
  httpErrorMessage,
  listAllPages as listAllHttpPages,
  request as httpRequest,
  type PageParams,
  type RequestOptions,
} from '../http'
import { ManagementApiError } from '../shared/managementApiError'

export { ManagementApiError } from '../shared/managementApiError'

/**
 * AUT-R62、ADM-R88：待接受邀請的狀態；只有狀態、時間與安全的失敗類別，
 * 不含連結或密碼。
 */
export interface InvitationInfo {
  state: 'queued' | 'sent' | 'dry_run' | 'failed' | 'expired' | 'revoked'
  last_sent_at?: string | null
  expires_at?: string | null
  failure_category?: string | null
}

export interface User {
  id: string
  username: string
  email: string | null
  /** DOM-R96：目前 email 的驗證時間；未驗證為 null。 */
  email_verified_at?: string | null
  /** AUT-R60：等本人確認的新信箱。 */
  pending_email?: string | null
  /** DOM-R97：待接受邀請者尚未設定密碼、不能登入。 */
  account_activation?: 'pending_invitation' | 'ready'
  invitation?: InvitationInfo | null
  name_zh: string | null
  name_en: string | null
  company_id: string | null
  company_name?: string | null
  department: string | null
  location: string | null
  employee_no: string | null
  extension_1: string | null
  extension_2: string | null
  mobile: string | null
  line_id: string | null
  wechat_id: string | null
  responsibilities: string | null
  auth_source: string
  is_active: boolean
  deleted_at?: string | null
  is_admin: boolean
  is_system: boolean
  management_rights?: {
    people: boolean
    all_projects: boolean
    templates: boolean
  }
}

/** 參與專案摘要：每個專案只有一個固定角色（DOM-R19）。 */
export interface ParticipatingProject {
  id: string
  project_code: string
  name: string
  roles: Array<{ id: string; name: string }>
}

/** ADM-R47：詳情與單筆修改回應保證包含公司名稱，未連結時為 null。 */
export interface UserDetail extends User {
  company_name: string | null
  management_rights: UserManagementRights
}

/** 系統管理員可讀的人員參與專案與角色摘要。 */
export interface UserParticipatingProject {
  id: string
  project_code: string
  name: string
  roles: Array<{ id: string; name: string }>
}

/** P2 三項全域管理權，與專案角色授權分開。 */
export interface UserManagementRights {
  people: boolean
  all_projects: boolean
  templates: boolean
}

/** 指定人員的管理權查詢與更新回應。 */
export interface UserManagementRightsResponse {
  user_id: string
  management_rights: UserManagementRights
}

/** 重新啟用預覽：將恢復的管理權與擔任專案經理的專案數（裁定 9）。 */
export interface RestorePreviewRights {
  management_rights: UserManagementRights
  is_admin: boolean
  manager_project_count: number
}

/** 系統管理員看到的完整預覽，可逐項勾選要恢復的專案與任務。 */
export interface RestorePreview extends RestorePreviewRights {
  user_id: string
  username: string
  project_memberships: Array<{
    project_id: string
    project_code: string
    project_name: string
    role_id: string | null
    role_name?: string | null
    /** 回去後的角色：原為經理但專案已有其他經理時是工程師（#1071）。 */
    restored_role_id?: string | null
    restored_role_name?: string | null
  }>
  tasks: Array<{
    task_id: string
    project_id: string
    name: string
    status: string
  }>
}

/**
 * 人員管理者看到的摘要預覽：只有角色名稱與數量，沒有專案與任務內容，
 * 因此只能「全部還原」或「全部不還原」。
 */
export interface RestorePreviewSummary extends RestorePreviewRights {
  user_id: string
  username: string
  project_count: number
  task_count: number
  /** 其中回去後由經理改為工程師的專案數（已有其他經理）；不含名稱。 */
  manager_demoted_count?: number
  role_summary: Array<{
    role_id: string | null
    role_name: string | null
    count: number
  }>
}

export interface DeactivationCheck {
  user_id: string
  last_manager_projects: Array<{
    id: string
    project_code: string
    name: string
  }>
}

export interface UnmanagedProject {
  id: string
  project_code: string
  name: string
  member_count: number
}

export interface Company {
  id: string
  name: string
  is_active: boolean
  deleted_at: string | null
}

/** GET /companies 清單的彙總欄位；單筆公司回應不包含這些資料。 */
export interface CompanyListItem extends Company {
  report_name: string | null
  tax_id: string | null
  work_scope: string | null
  people_count: number
  contact_count: number
}

/** 公司可見名冊中的一般帳號，不包含聯絡窗口資料。 */
export interface CompanyUser {
  id: string
  username: string
  name_zh: string | null
  is_active: boolean
  deleted_at: string | null
}

/** 未刪除旗下人員的完整可見名冊，不使用游標分頁。 */
export interface CompanyUsersResponse {
  items: CompanyUser[]
}

export interface BatchCompanyStatusItem {
  company_id: string
  is_active: boolean
  disable_user_ids: string[]
}

export interface Page<T> {
  items: T[]
  next_cursor: string | null
}

/** 人員清單固定帶退場時間，供介面辨識已刪除人員。 */
export interface UserListItem extends User {
  deleted_at: string | null
  management_rights: UserManagementRights
}

/** 保留非狀態篩選的全量計數，不受游標頁面限制。 */
export interface UserListCounts {
  all: number
  active: number
  inactive: number
  deleted: number
}

/** 人員游標分頁與伺服器全量狀態計數。 */
export interface UserPage extends Page<UserListItem> {
  counts: UserListCounts
}

export interface ListPageOptions {
  q?: string
  company_id?: string
  is_active?: boolean
  without_projects?: boolean
  cursor?: string | null
  limit?: number
}

export interface ActiveCompanyUsers {
  count: number
  users: Array<Pick<User, 'id' | 'username' | 'name_zh'>>
}

export type UserInput = {
  username: string
  email: string
  name_zh: string
  name_en?: string | null
  company_id?: string | null
  department?: string | null
  location?: string | null
  employee_no?: string | null
  is_admin?: boolean
}

export interface CreatedUser extends User {
  /** 郵件啟用時走邀請，這裡為 null（AUT-R46）。 */
  temporary_password: string | null
}

export interface TemporaryPasswordReset {
  user_id: string
  username: string
  temporary_password: string
  must_change_password: true
}

export interface UserRestoreSelection {
  project_ids: string[]
  task_ids: string[]
}

export interface BatchUserStatusItem {
  user_id: string
  restore: UserRestoreSelection
}

export interface BatchUserStatusInput {
  user_ids: string[]
  is_active: boolean
  restore?: BatchUserStatusItem[]
}

export function request<T>(
  path: string,
  init?: RequestInit,
  options?: RequestOptions,
): Promise<T> {
  return httpRequest<T>(path, init, ManagementApiError, options)
}

/** 人員與公司頁寫入的期限：超過就說「還不確定有沒有存到」，不自動重送。 */
export const WRITE_TIMEOUT_MS = 30_000

/** 寫入請求：同 `request`，但有期限；逾時丟 `RequestTimeoutError`。 */
export function writeRequest<T>(path: string, init: RequestInit): Promise<T> {
  return httpRequest<T>(path, init, ManagementApiError, {
    timeoutMs: WRITE_TIMEOUT_MS,
  })
}

/**
 * 逾時後結果不明、重按會重複影響的寫入：重新讀取確認之前不准再送，
 * 避免多建帳號、重複操作邀請，或重設兩次讓第一組密碼白費。
 */
const unsureWrites = new Set<string>()

async function guardedWrite<T>(
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  if (unsureWrites.has(key)) throw new RequestTimeoutError('POST')
  try {
    return await run()
  } catch (error) {
    if (error instanceof RequestTimeoutError) unsureWrites.add(key)
    throw error
  }
}

/** 重新讀取到這個人（或人員清單）後，才解開結果不明的鎖。 */
function confirmedByRead(prefix: string) {
  for (const key of [...unsureWrites]) {
    if (key.startsWith(prefix)) unsureWrites.delete(key)
  }
}

/** 走完分頁，失敗拋 `ManagementApiError`（其他功能區共用）。 */
export function listAllPages<T>(
  path: string,
  params?: PageParams,
): Promise<T[]> {
  return listAllHttpPages<T>(path, params, ManagementApiError)
}

function listPath(path: string, options: ListPageOptions = {}): string {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 50),
  })
  if (options.q?.trim()) params.set('q', options.q.trim())
  if (options.company_id) params.set('company_id', options.company_id)
  if (options.is_active !== undefined)
    params.set('is_active', String(options.is_active))
  if (options.without_projects) params.set('without_projects', 'true')
  if (options.cursor) params.set('cursor', options.cursor)
  return `${path}?${params.toString()}`
}

export function listUsersPage(
  options: ListPageOptions = {},
): Promise<UserPage> {
  return request<UserPage>(listPath('/users', options)).then((page) => {
    confirmedByRead('create:')
    return page
  })
}

export function createUser(input: UserInput): Promise<CreatedUser> {
  return guardedWrite(`create:${input.username}`, () =>
    writeRequest<CreatedUser>('/users', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  )
}

export function updateUser(
  id: string,
  input: Partial<UserInput>,
): Promise<UserDetail> {
  return writeRequest(`/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

/**
 * ADM-R88：系統管理員在信箱確實登記錯誤時強制更正；新舊信箱都會收到
 * 通知，新信箱需重新驗證，對方所有登入都會失效。後端要求明確的
 * `confirm: true`，缺少時回 422，所以這裡永遠帶上。
 */
export function overrideUserEmail(
  id: string,
  email: string,
): Promise<UserDetail> {
  return guardedWrite(`email-override:${id}`, () =>
    writeRequest(`/users/${encodeURIComponent(id)}/email-overrides`, {
      method: 'POST',
      body: JSON.stringify({ email, confirm: true }),
    }),
  )
}

export function getUser(id: string): Promise<UserDetail> {
  return request<UserDetail>(`/users/${encodeURIComponent(id)}`).then(
    (user) => {
      confirmedByRead(`invite:${id}`)
      confirmedByRead(`reset:${id}`)
      confirmedByRead(`email-override:${id}`)
      return user
    },
  )
}

export function linkUserCompany(
  id: string,
  companyId: string | null,
  fields: Pick<UserInput, 'department' | 'location' | 'employee_no'> = {},
): Promise<UserDetail> {
  return writeRequest(`/users/${id}/company`, {
    method: 'PUT',
    body: JSON.stringify({ company_id: companyId, ...fields }),
  })
}

export function setUserAdmin(
  id: string,
  isAdmin: boolean,
): Promise<UserDetail> {
  return writeRequest(`/users/${id}/admin`, {
    method: 'PUT',
    body: JSON.stringify({ is_admin: isAdmin }),
  })
}

/** 供系統管理員讀取指定人員的三項管理權。 */
export function getUserManagementRights(
  id: string,
): Promise<UserManagementRightsResponse> {
  return request(`/users/${encodeURIComponent(id)}/management-rights`)
}

/** 供系統管理員更新他人的三項管理權。 */
export function setUserManagementRights(
  id: string,
  managementRights: UserManagementRights,
): Promise<UserManagementRightsResponse> {
  return writeRequest(`/users/${encodeURIComponent(id)}/management-rights`, {
    method: 'PUT',
    body: JSON.stringify(managementRights),
  })
}

/** Admin 專用的人員專案角色摘要，不授予人員管理者專案資料存取權。 */
export async function getUserParticipatingProjects(
  id: string,
): Promise<UserParticipatingProject[]> {
  const response = await request<{ items: UserParticipatingProject[] }>(
    `/users/${encodeURIComponent(id)}/participating-projects`,
  )
  return response.items
}

export function setUserActive(
  id: string,
  isActive: boolean,
): Promise<UserDetail> {
  return writeRequest(`/users/${id}/active`, {
    method: 'PUT',
    body: JSON.stringify({ is_active: isActive }),
  })
}

/** ADM-R13：原子批次更新帳號狀態；啟用時需附每個帳號的恢復選擇。 */
export function setUsersActiveStatus(
  input: BatchUserStatusInput,
): Promise<{ items: User[] }> {
  return writeRequest('/users:batch-active-status', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** ADM-R13：Admin 重設既有帳號的臨時密碼，只回傳一次。 */
export function resetUserTemporaryPassword(
  id: string,
): Promise<TemporaryPasswordReset> {
  return guardedWrite(`reset:${id}`, () =>
    writeRequest<TemporaryPasswordReset>(`/users/${id}/temporary-password`, {
      method: 'POST',
    }),
  )
}

/** AUT-R62：寄送或重寄邀請；舊連結立即失效，回應不含連結。 */
export function sendInvitation(id: string): Promise<UserDetail> {
  return guardedWrite(`invite:${id}`, () =>
    writeRequest<UserDetail>(`/users/${encodeURIComponent(id)}/invitations`, {
      method: 'POST',
    }),
  )
}

/** AUT-R62：撤銷邀請；帳號維持待接受。 */
export function revokeInvitation(id: string): Promise<void> {
  return guardedWrite(`invite:${id}`, () =>
    writeRequest(`/users/${encodeURIComponent(id)}/invitations`, {
      method: 'DELETE',
    }),
  )
}

/** AUT-R46：邀請寄不到時改用臨時密碼，只回傳一次。 */
export function switchInvitationToTemporaryPassword(
  id: string,
): Promise<TemporaryPasswordReset> {
  return guardedWrite(`reset:${id}`, () =>
    writeRequest<TemporaryPasswordReset>(
      `/users/${encodeURIComponent(id)}/invitation-fallback`,
      { method: 'POST' },
    ),
  )
}

export function getDeactivationCheck(id: string): Promise<DeactivationCheck> {
  return request(`/users/${id}/deactivation-check`)
}

export function getReactivationPreview(
  id: string,
): Promise<RestorePreview | RestorePreviewSummary> {
  return request(`/users/${id}/reactivation-preview`)
}

export function reactivateUser(
  id: string,
  restore: {
    project_ids: string[]
    task_ids: string[]
    /** 人員管理者只能全部還原或全部不還原。 */
    restore_all?: boolean
  },
): Promise<User> {
  return writeRequest(`/users/${id}:reactivate`, {
    method: 'POST',
    body: JSON.stringify({ restore }),
  })
}

export function listUnmanagedProjects(): Promise<UnmanagedProject[]> {
  return listAllPages('/admin/projects/unmanaged')
}

export function listCompaniesPage(
  options: ListPageOptions = {},
): Promise<Page<CompanyListItem>> {
  return request<Page<CompanyListItem>>(listPath('/companies', options)).then(
    (page) => {
      confirmedByRead('create-company:')
      return page
    },
  )
}

export async function listCompanies(): Promise<Company[]> {
  const companies = await listAllPages<Company>('/companies')
  confirmedByRead('create-company:')
  return companies
}

/** DOM-R32：以公司自己的網址讀取詳情，不受清單搜尋或分頁範圍影響。 */
export function getCompany(id: string): Promise<Company> {
  return request(`/companies/${encodeURIComponent(id)}`)
}

/** 取得公司的可見一般人員名冊，包含停用帳號。 */
export function getCompanyUsers(id: string): Promise<CompanyUsersResponse> {
  return request(`/companies/${encodeURIComponent(id)}/users`)
}

export function createCompany(name: string): Promise<Company> {
  return guardedWrite(`create-company:${name}`, () =>
    writeRequest('/companies', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  )
}

export function renameCompany(id: string, name: string): Promise<Company> {
  return writeRequest(`/companies/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })
}

export function setCompanyActive(
  id: string,
  isActive: boolean,
  disableUserIds: string[] = [],
): Promise<Company> {
  return writeRequest(`/companies/${id}/active`, {
    method: 'PUT',
    body: JSON.stringify({
      is_active: isActive,
      disable_user_ids: disableUserIds,
    }),
  })
}

/** ADM-R13：原子批次更新公司狀態與明確選取的帳號。 */
export function setCompaniesStatus(
  items: BatchCompanyStatusItem[],
): Promise<{ items: Company[] }> {
  return writeRequest('/companies:batch-status', {
    method: 'POST',
    body: JSON.stringify({ items }),
  })
}

export function listActiveCompanyUsers(
  id: string,
): Promise<ActiveCompanyUsers> {
  return request(`/companies/${id}/active-users`)
}

const ERROR_MESSAGES: Record<string, string> = {
  'request.validation_failed': '資料格式不正確，請檢查輸入內容。',
  'resource.not_found': '找不到這筆資料，請重新整理後再試。',
  'user.builtin_protected': '內建 admin 帳號不可修改或停用。',
  'user.last_admin': '系統至少要保留一位啟用中的系統管理員。',
  'user.delete_blocked': '刪除條件已變動，請重新載入帳號資料與刪除影響摘要。',
  'user.restore_selection_invalid': '恢復項目已變動，請重新載入預覽。',
  'user.reactivation_required': '請使用恢復預覽選取要重新啟用的項目。',
  'user.reactivation_requires_admin': '此人具有管理權，請洽系統管理員恢復',
  'user.pending_management_requires_admin':
    '此帳號具有管理權，請洽系統管理員處理臨時密碼或更正 Email',
  'user.external_managed': '此帳號的基本資料由外部來源管理。',
  'company.inactive': '不能把帳號連結到已停用的公司。',
  'user.username_conflict': '帳號名稱已被使用。',
  'user.email_conflict': '電子郵件已被使用。',
  'user.employee_no_conflict': '這家公司已有相同工號。',
  'company.name_conflict': '公司名稱已被使用。',
  'company.vendor_code_conflict': '廠商代碼已被其他公司使用。',
  'project.member_conflict': '這個帳號已經是此專案的成員。',
  'project.member_roles_required': '請至少選擇一個專案角色。',
  'project.role_not_assignable': '所選角色已無法指派，請重新載入角色清單。',
  'project.company_role_reason_required': '改本公司角色必須填寫變更原因。',
  'auth.password_invalid': '密碼長度不符合要求。',
  'user.invitation_not_pending':
    '這個帳號已不是待接受邀請的狀態，請重新載入後再試。',
  'mail.rate_limited': '寄信次數過多，請稍後再試。',
  'mail.disabled': '郵件功能尚未啟用，請改用臨時密碼。',
}

export function managementErrorMessage(error: unknown): string {
  if (error instanceof ManagementApiError) {
    const lifecycleMessages: Record<string, string> = {
      'project.closed':
        '專案已結案，查核資料只能查看。請由專案經理、跨專案管理者或系統管理員恢復專案。',
      'project.archived':
        '專案已封存，所有資料只能查看。請由專案經理、跨專案管理者或系統管理員恢復專案。',
      'project.lifecycle_conflict': '專案狀態已變更，請重新載入後再操作。',
      'project.invalid_transition': '目前專案狀態不能執行此操作，請重新載入。',
      'project.restore_reason_required': '請填寫恢復原因。',
      'project.generation_in_progress':
        '報告正在產製，請等產製結束後再封存專案。',
    }
    if (error.code && lifecycleMessages[error.code])
      return lifecycleMessages[error.code]
  }
  const batchLimitMessage = '一次最多選取 200 筆，請減少數量後再試。'
  // ADM-R13、#414：只轉達已知的批次提示，不顯示其他原始錯誤細節。
  if (
    error instanceof ManagementApiError &&
    error.code === 'request.validation_failed' &&
    errorDetailStrings(error.details).includes(batchLimitMessage)
  ) {
    return batchLimitMessage
  }
  // 恢復選擇被拒時，後端 details 是白話原因（例如「此人是專案經理，移出
  // 經理須由系統管理員處理」）；有就顯示，沒有才用通用的「項目已變動」。
  if (
    error instanceof ManagementApiError &&
    error.code === 'user.restore_selection_invalid'
  ) {
    // 只放行白話（含中文）原因；英文 details 是內部描述，不外露。
    const reasons = errorDetailStrings(error.details).filter((reason) =>
      /[\u4e00-\u9fff]/.test(reason),
    )
    if (reasons.length) return reasons.join('；')
  }
  return httpErrorMessage(error, { codes: ERROR_MESSAGES })
}
