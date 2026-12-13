/** T6：缺口使用結構化資料，補救不從顯示文案反推授權代碼。 */
export type DiagnosticResult = {
  requiredModuleCodes: string[]
  missingModuleCodes: string[]
  missingRole: boolean
  moduleMessage: string
  roleMessage: string
  nonmember: boolean
}

/** 診斷目標不是專案成員時顯示的提示。 */
export const NONMEMBER_MESSAGE =
  '他還不是這個專案的成員，請先到專案成員頁加入。'

/** 依帳號、專案與角色資料完整度組出成員管理診斷。 */
export function projectMemberRoleDiagnostic(
  userName: string | undefined,
  projectName: string | undefined,
  projectRoles: Array<{ name: string }> | undefined,
) {
  if (!userName || !projectName || !projectRoles) {
    return '目前的專案角色不能管理成員。'
  }
  if (projectRoles.length === 0) {
    return `${userName}在「${projectName}」尚未被指派角色，所以不能管理成員。`
  }
  return `${userName}在「${projectName}」的角色（${projectRoles
    .map((role) => role.name)
    .join('、')}）不能管理成員。`
}
