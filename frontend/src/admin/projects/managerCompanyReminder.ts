import type { CurrentUser } from '../../auth/api'
import type { MemberCandidate } from './api'

/** ADM-R85：沿用操作者公司比較，只提醒、不阻擋跨公司指定。 */
export function managerCompanyReminder(
  user: CurrentUser | undefined,
  person: MemberCandidate | undefined | null,
): string {
  // 建立專案的自己候選快照未帶公司，仍可確定不會跨公司。
  if (!user || !person || user.id === person.id) return ''
  if (user.is_admin && !user.company) return ''
  const company = user.company?.name
  if (!company || !person.company_name)
    return '您或此人的公司資料尚未填寫，確認後仍可指定為專案經理。'
  return company.toLowerCase() === person.company_name.toLowerCase()
    ? ''
    : '此人與您的公司不同，仍可指定為專案經理。'
}
