import { request } from './api'

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && typeof value === 'number' && value >= 0
}

/** 人員刪除影響只含安全計數與唯一專案經理旗標。 */
export interface UserDeleteImpact {
  referenced_project_count: number
  incomplete_assignment_count: number
  sole_project_manager: boolean
}

/** 公司刪除前的目前盤點，零引用不代表從未被引用。 */
export interface CompanyDeleteImpact {
  employee_count: number
  report_project_count: number
  project_company_count: number
  unfinished_assignments: number
  sole_project_manager: boolean
  reference_count: number
}

/** 人員刪除確認值必須是帳號名稱，不是顯示姓名。 */
export interface UserDeleteRequest {
  confirmation_name: string
}

/** 公司永久退場前以公司名稱確認。 */
export interface CompanyDeleteRequest {
  confirmation_name: string
}

/** 人員刪除的實際結果，不能從預覽數字推測移除分支。 */
export interface UserDeleteResponse {
  id: string
  deleted: true
  permanently_disabled: true
  display_name: '已刪除人員'
  physically_deleted: boolean
}

/** 公司刪除回應區分永久退場與實體移除。 */
export interface CompanyDeleteResponse {
  id: string
  deleted: true
  permanently_retired: boolean
  physically_deleted: boolean
}

/** 取得人員刪除影響摘要，不回傳專案名稱或清單。 */
export async function getUserDeleteImpact(
  id: string,
): Promise<UserDeleteImpact> {
  const result: unknown = await request<unknown>(
    `/users/${encodeURIComponent(id)}/delete-impact`,
  )
  if (
    result === null ||
    typeof result !== 'object' ||
    !('referenced_project_count' in result) ||
    !isNonNegativeInteger(result.referenced_project_count) ||
    !('incomplete_assignment_count' in result) ||
    !isNonNegativeInteger(result.incomplete_assignment_count) ||
    !('sole_project_manager' in result) ||
    typeof result.sole_project_manager !== 'boolean'
  ) {
    throw new Error('人員刪除影響摘要格式不正確。')
  }
  return {
    referenced_project_count: result.referenced_project_count,
    incomplete_assignment_count: result.incomplete_assignment_count,
    sole_project_manager: result.sole_project_manager,
  }
}

/** 取得公司刪除前盤點，依公司契約驗證五項欄位。 */
export async function getCompanyDeleteImpact(
  id: string,
): Promise<CompanyDeleteImpact> {
  const result: unknown = await request<unknown>(
    `/companies/${encodeURIComponent(id)}/delete-impact`,
  )
  if (
    result === null ||
    typeof result !== 'object' ||
    !('employee_count' in result) ||
    !isNonNegativeInteger(result.employee_count) ||
    !('project_company_count' in result) ||
    !isNonNegativeInteger(result.project_company_count) ||
    !('report_project_count' in result) ||
    !isNonNegativeInteger(result.report_project_count) ||
    !('unfinished_assignments' in result) ||
    !isNonNegativeInteger(result.unfinished_assignments) ||
    !('sole_project_manager' in result) ||
    typeof result.sole_project_manager !== 'boolean' ||
    !('reference_count' in result) ||
    !isNonNegativeInteger(result.reference_count)
  ) {
    throw new Error('公司刪除影響摘要格式不正確。')
  }
  return {
    employee_count: result.employee_count,
    report_project_count: result.report_project_count,
    project_company_count: result.project_company_count,
    unfinished_assignments: result.unfinished_assignments,
    sole_project_manager: result.sole_project_manager,
    reference_count: result.reference_count,
  }
}

/** 依確認名稱刪除人員，並驗證伺服器回報的實際結果。 */
export async function deleteUser(
  id: string,
  body: UserDeleteRequest,
): Promise<UserDeleteResponse> {
  const result: unknown = await request<unknown>(
    `/users/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      body: JSON.stringify({ confirmation_name: body.confirmation_name }),
    },
  )
  if (
    result === null ||
    typeof result !== 'object' ||
    !('id' in result) ||
    typeof result.id !== 'string' ||
    !('deleted' in result) ||
    result.deleted !== true ||
    !('permanently_disabled' in result) ||
    result.permanently_disabled !== true ||
    !('display_name' in result) ||
    result.display_name !== '已刪除人員' ||
    !('physically_deleted' in result) ||
    typeof result.physically_deleted !== 'boolean'
  ) {
    throw new Error('人員刪除結果格式不正確。')
  }
  return {
    id: result.id,
    deleted: true as const,
    permanently_disabled: true as const,
    display_name: '已刪除人員' as const,
    physically_deleted: result.physically_deleted,
  }
}

/** 依確認名稱退場公司，並驗證伺服器回報的實際結果。 */
export async function deleteCompany(
  id: string,
  body: CompanyDeleteRequest,
): Promise<CompanyDeleteResponse> {
  const result: unknown = await request<unknown>(
    `/companies/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      body: JSON.stringify({ confirmation_name: body.confirmation_name }),
    },
  )
  if (
    result === null ||
    typeof result !== 'object' ||
    !('id' in result) ||
    typeof result.id !== 'string' ||
    !('deleted' in result) ||
    result.deleted !== true ||
    !('permanently_retired' in result) ||
    typeof result.permanently_retired !== 'boolean' ||
    !('physically_deleted' in result) ||
    typeof result.physically_deleted !== 'boolean'
  ) {
    throw new Error('公司退場結果格式不正確。')
  }
  return {
    id: result.id,
    deleted: true as const,
    permanently_retired: result.permanently_retired,
    physically_deleted: result.physically_deleted,
  }
}
