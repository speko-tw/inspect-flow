import { listAllPages, request } from '../../http'
import { requestProjectWrite } from './api'

/** DOM-R84：公司業務角色，與專案成員四角色分開。 */
export const RELATED_COMPANY_ROLES = [
  ['owner', '業主'],
  ['contractor', '承包商'],
  ['supervisor', '監造'],
  ['designer', '設計單位'],
  ['project_manager', '專案管理單位'],
] as const
/** 專案相關公司的五種業務角色鍵。 */
export type RelatedCompanyRole = (typeof RELATED_COMPANY_ROLES)[number][0]

/** 候選僅含必要的名稱與識別，不使用公司管理資料端點。 */
export interface CompanyCandidate {
  id: string
  name: string
  is_active: boolean
}

/** 既有關係須保留停用／已刪除狀態，不能默默清空。 */
export interface CompanyRelation {
  role_key: RelatedCompanyRole
  company_id: string
  company_name: string
  company_is_active: boolean
  company_deleted_at: string | null
}

/** 集合修訂用於保存前置條件，與公司主檔狀態版本分開。 */
export interface CompanySet {
  items: CompanyRelation[]
  revision: number
}

/** 回應不完整時交給區塊顯示載入錯誤，避免非預期資料造成整頁失敗。 */
function checkedSet(data: CompanySet): CompanySet {
  if (
    !data ||
    !Number.isInteger(data.revision) ||
    data.revision < 0 ||
    !Array.isArray(data.items) ||
    !data.items.every(
      (row) =>
        row &&
        typeof row.company_id === 'string' &&
        typeof row.company_name === 'string' &&
        typeof row.company_is_active === 'boolean' &&
        (row.company_deleted_at === null ||
          typeof row.company_deleted_at === 'string') &&
        RELATED_COMPANY_ROLES.some(([role]) => role === row.role_key),
    )
  ) {
    throw new Error('公司設定回應格式不正確。')
  }
  return data
}

/** 讀取空設定也不建立公司關係或猜測業主名稱。 */
export function getProjectCompanies(
  projectId: string,
  signal?: AbortSignal,
): Promise<CompanySet> {
  return request<CompanySet>(
    `/projects/${encodeURIComponent(projectId)}/companies`,
    signal ? { signal } : undefined,
  ).then(checkedSet)
}

/** 分頁取候選；權限由伺服器按工程師門檻覆核。 */
export function getCompanyCandidates(
  projectId: string,
): Promise<CompanyCandidate[]> {
  return listAllPages(
    `/projects/${encodeURIComponent(projectId)}/companies/candidates`,
  )
}

/** 完整替換；移除所有角色時送空陣列。 */
export function saveProjectCompanies(
  projectId: string,
  revision: number,
  items: Pick<CompanyRelation, 'role_key' | 'company_id'>[],
): Promise<CompanySet> {
  return requestProjectWrite<CompanySet>(
    `/projects/${encodeURIComponent(projectId)}/companies`,
    {
      method: 'PUT',
      body: JSON.stringify({ expected_revision: revision, items }),
    },
  ).then(checkedSet)
}
