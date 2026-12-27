import type { ProjectLifecycleState } from '../../projects/lifecycle'
// 專案與專案成員管理 API（DOM-R40～DOM-R44、專案管理 API 介面段）。

import { notifyProjectMembershipChanged } from '../../projects/membershipEvents'
import { listAllPages, request, type Page } from '../api'
import { CANDIDATE_PAGE_SIZE } from './candidatePageSize'
export { listMyProjects } from '../../projects/myProjects'
export type { MyProject } from '../../projects/myProjects'

export interface ProjectWarning {
  code: string
}

/** DOM-R76：本公司在這個案子的角色，值取自後端的角色登記表。 */
export interface CompanyRole {
  value: string
  label: string
  inspection_level: string
}

/**
 * DOM-R76：開案時前端預設選取的角色值；選項本身仍由
 * `GET /project-company-roles` 提供，不在畫面寫死（ADM-R40）。
 */
export const DEFAULT_COMPANY_ROLE = 'contractor'

export interface Project {
  lifecycle_state?: ProjectLifecycleState
  id: string
  project_code: string
  name: string
  client_name: string
  site_location: string
  company_role: string
  planned_start_date: string | null
  planned_completion_date: string | null
  warnings: ProjectWarning[]
}

/** ADM-R12：專案清單以 API 提供的啟用成員數呈現，不由前端推算。 */
export interface ProjectListItem extends Project {
  member_count: number
}

export interface ProjectPage {
  items: ProjectListItem[]
  next_cursor: string | null
}

/** 專案基本欄位；新增另需指定專案經理（見 `ProjectInput`）。 */
export type ProjectFieldsInput = {
  project_code: string
  name: string
  client_name: string
  site_location: string
  // ADM-R40：開案一律明確送出，不靠後端預設值。
  company_role: string
  planned_start_date: string | null
  planned_completion_date: string | null
}

/** 新增專案：DOM-R65 必須同交易指定一位專案經理（可以是自己）。 */
export type ProjectInput = ProjectFieldsInput & { manager_user_id: string }

/** 修改專案；改本公司角色時必須同時帶原因（DOM-R76、ADM-R42）。 */
export type ProjectUpdateInput = Partial<ProjectFieldsInput> & {
  company_role_change_reason?: string
}

/** 專案成員與其唯一固定角色（DOM-R19、ADM-R22）；名冊不含 email 與電話。 */
export interface ProjectMember {
  id: string
  user_id: string
  username: string
  /** 固定角色鍵：viewer、inspector、engineer、manager；尚未轉換的舊資料為空。 */
  role_id: string | null
  role_name: string | null
  name_zh: string | null
  company_id: string | null
  company_name: string | null
  is_active: boolean
  is_effectively_active: boolean
  /** 由後端依人員刪除狀態判定，不從帳號名稱推測。 */
  is_deleted: boolean
}

export interface BatchProjectMemberRolesItem {
  user_id: string
  role_id: string
}

/** 四個固定角色之一，只有白話說明，沒有權限碼（ADM-R21、ADM-R26）。 */
export interface Role {
  id: string
  name: string
  role_key: string
  description: string
}

/** ADM-R26：可加入專案的人員與畫面顯示所需的公司名稱。 */
export interface MemberCandidate {
  id: string
  username: string
  name_zh: string | null
  company_name: string | null
}

/** 候選搜尋的一頁結果；`hasMore` 表示還有沒列出的人（只取第一頁）。 */
export interface CandidatePage {
  items: MemberCandidate[]
  hasMore: boolean
}

/** 專案三種主要寫入共用 30 秒期限，避免請求長掛但仍允許重送。 */
export const PROJECT_WRITE_TIMEOUT_MS = 30_000

/** 專案寫入超時只代表結果未知，不能推論伺服器沒有完成。 */
export class ProjectWriteTimeoutError extends Error {
  constructor() {
    super('專案寫入逾時，結果尚未確認。')
    this.name = 'ProjectWriteTimeoutError'
  }
}

/** 專案讀取確認逾時；原寫入結果仍按各頁的不確定狀態處理。 */
export class ProjectReadTimeoutError extends Error {
  constructor() {
    super('讀取確認逾時。')
    this.name = 'ProjectReadTimeoutError'
  }
}

/** 專案頁共用期限；超時後忽略不支援 abort 的 fetch 晚到結果。 */
export async function requestProjectWrite<T>(
  path: string,
  init: RequestInit,
): Promise<T> {
  const controller = new AbortController()
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(new ProjectWriteTimeoutError())
      controller.abort()
    }, PROJECT_WRITE_TIMEOUT_MS)
  })
  const response = request<T>(path, { ...init, signal: controller.signal })
  try {
    return await Promise.race([response, timeout])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

/**
 * 等待專案頁必要的讀取確認；期限到後忽略 fetch 不支援 abort 的晚到結果。
 *
 * @param read - 既有讀取請求。
 * @param onTimeout - 可用時中止仍在執行的讀取。
 * @returns 讀取結果，或期限到達時的明確錯誤。
 */
export function withProjectReadDeadline<T>(
  read: Promise<T>,
  onTimeout?: () => void,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(new ProjectReadTimeoutError())
      onTimeout?.()
    }, PROJECT_WRITE_TIMEOUT_MS)
  })
  return Promise.race([read, timeout]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  })
}

export const DUPLICATE_CODE_WARNING = 'project_code.duplicate'

export function hasDuplicateCodeWarning(project: Project): boolean {
  return project.warnings.some(
    (warning) => warning.code === DUPLICATE_CODE_WARNING,
  )
}

export function listProjectsPage(
  options: {
    q?: string
    cursor?: string | null
    limit?: number
  } = {},
): Promise<ProjectPage> {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 50),
  })
  if (options.q?.trim()) params.set('q', options.q.trim())
  if (options.cursor) params.set('cursor', options.cursor)
  return request(`/projects?${params.toString()}`)
}

export function getProject(
  id: string,
  signal?: AbortSignal,
): Promise<Project> {
  return request(`/projects/${id}`, signal ? { signal } : undefined)
}

export function createProject(input: ProjectInput): Promise<Project> {
  return requestProjectWrite('/projects', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** DOM-R76：登記表中的本公司角色，依登記順序。 */
export function listCompanyRoles(
  signal?: AbortSignal,
): Promise<CompanyRole[]> {
  return request<{ items: CompanyRole[] }>(
    '/project-company-roles',
    signal ? { signal } : undefined,
  ).then((page) => page.items)
}

export function updateProject(
  id: string,
  input: ProjectUpdateInput,
): Promise<Project> {
  return requestProjectWrite(`/projects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function listProjectMembers(
  projectId: string,
): Promise<ProjectMember[]> {
  return request(`/projects/${projectId}/members`)
}

/** 候選人搜尋：關鍵字至少 2 字（見 useCandidateSearch）、一頁最多 20 筆。 */
function candidateQuery(q: string): string {
  return new URLSearchParams({
    q: q.trim(),
    limit: String(CANDIDATE_PAGE_SIZE),
  }).toString()
}

/** 專案範圍的候選搜尋，限專案經理與 Admin（#481、ADM-R26）。 */
export async function searchMemberCandidates(
  projectId: string,
  q: string,
): Promise<CandidatePage> {
  const page = await request<Page<MemberCandidate>>(
    `/projects/${projectId}/member-candidates?${candidateQuery(q)}`,
  )
  return { items: page.items, hasMore: Boolean(page.next_cursor) }
}

/** 開專案與代為指定經理的候選搜尋，限 Admin 與跨專案管理權（DOM-R65）。 */
export async function searchManagerCandidates(
  q: string,
): Promise<CandidatePage> {
  const page = await request<Page<MemberCandidate>>(
    `/projects/manager-candidates?${candidateQuery(q)}`,
  )
  return { items: page.items, hasMore: Boolean(page.next_cursor) }
}

/** 成員變動成功後通知頁首重讀角色（SHT-R90）；原樣回傳結果。 */
function membershipChanged(projectId: string) {
  return <T>(result: T): T => {
    notifyProjectMembershipChanged(projectId)
    return result
  }
}

/** 四個固定角色（依層級由低到高）。 */
export function listAssignableRoles(projectId: string): Promise<Role[]> {
  return listAllPages(`/projects/${projectId}/assignable-roles`)
}

export function addProjectMember(
  projectId: string,
  userId: string,
  roleId: string,
): Promise<ProjectMember> {
  return request<ProjectMember>(`/projects/${projectId}/members`, {
    method: 'POST',
    body: JSON.stringify({ user_id: userId, role_id: roleId }),
  }).then(membershipChanged(projectId))
}

export function setProjectMemberRole(
  projectId: string,
  userId: string,
  roleId: string,
  reason?: string,
): Promise<ProjectMember> {
  return request<ProjectMember>(
    `/projects/${projectId}/members/${userId}/roles`,
    {
      method: 'PUT',
      // 降級專案經理只有系統管理員能做，且必須附原因（DOM-R70、裁定 2）。
      body: JSON.stringify({ role_id: roleId, ...(reason ? { reason } : {}) }),
    },
  ).then(membershipChanged(projectId))
}

/** ADM-R13：以一個原子請求替換多位成員的固定角色。 */
export function setProjectMemberRolesBatch(
  projectId: string,
  items: BatchProjectMemberRolesItem[],
): Promise<{ items: ProjectMember[] }> {
  return request<{ items: ProjectMember[] }>(
    `/projects/${projectId}/members:batch-roles`,
    {
      method: 'POST',
      body: JSON.stringify({ items }),
    },
  ).then(membershipChanged(projectId))
}

/** DOM-R67：同一交易把專案經理責任轉給另一位現有成員。 */
export function transferProjectManager(
  projectId: string,
  toUserId: string,
  options: {
    fromUserId?: string
    previousManagerRole?: string
    leaveProject?: boolean
    reason?: string
  } = {},
): Promise<{ items: ProjectMember[] }> {
  return request<{ items: ProjectMember[] }>(
    `/projects/${projectId}/manager-transfer`,
    {
      method: 'POST',
      body: JSON.stringify({
        to_user_id: toUserId,
        ...(options.fromUserId ? { from_user_id: options.fromUserId } : {}),
        previous_manager_role: options.previousManagerRole ?? 'engineer',
        leave_project: options.leaveProject ?? false,
        ...(options.reason ? { reason: options.reason } : {}),
      }),
    },
  ).then(membershipChanged(projectId))
}

/** 移出成員；移出專案經理只有系統管理員能做，須附原因（裁定 2）。 */
export function removeProjectMember(
  projectId: string,
  userId: string,
  reason?: string,
): Promise<void> {
  const query = reason ? `?${new URLSearchParams({ reason })}` : ''
  return request<void>(`/projects/${projectId}/members/${userId}${query}`, {
    method: 'DELETE',
  }).then(membershipChanged(projectId))
}

export function personLabel(person: {
  username: string
  name_zh: string | null
}): string {
  return person.name_zh
    ? `${person.name_zh}（${person.username}）`
    : person.username
}
