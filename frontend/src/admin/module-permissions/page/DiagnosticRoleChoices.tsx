import { Link } from 'react-router'
import { Button } from '../../../components'
import RolePermissionSummary from '../../projects/RolePermissionSummary'
import type { Role } from '../../roles/api'

/**
 * 診斷缺專案角色時的補救區：只有一個最小安全角色時一鍵補上；
 * 有多個候選時先比較「比目前多給的能力」再讓使用者選。
 * 沒有可補的角色就只給專案成員頁的連結。
 */
export function DiagnosticRoleChoices({
  canRepair,
  safeCandidateRole,
  candidateRoles,
  selectedCandidateRole,
  currentProjectRoleCodes,
  diagnosticProject,
  busy,
  onSelectRole,
  onRepair,
}: {
  canRepair: boolean
  safeCandidateRole: string
  candidateRoles: Role[]
  selectedCandidateRole: string
  currentProjectRoleCodes: string[]
  diagnosticProject: string
  busy: boolean
  onSelectRole: (roleId: string) => void
  onRepair: () => void
}) {
  if (!canRepair) {
    return (
      <Link to={`/projects/${diagnosticProject}/members`}>
        前往專案成員設定
      </Link>
    )
  }
  return (
    <section aria-label="可選專案角色">
      <h3>可補上的專案角色</h3>
      {safeCandidateRole ? (
        <Button disabled={busy} onClick={onRepair} type="button">
          補上「現場工程師」角色
        </Button>
      ) : (
        <>
          <p>請先比較角色能做的事，再選擇符合需求的角色。</p>
          {candidateRoles.map((role) => (
            <div className="role-candidate" key={role.id}>
              <label>
                <input
                  checked={selectedCandidateRole === role.id}
                  name="diagnostic-role"
                  type="radio"
                  onChange={() => onSelectRole(role.id)}
                />
                <strong>{role.name}</strong>
              </label>
              <p>比目前多給的能力</p>
              <RolePermissionSummary
                codes={role.permission_codes.filter(
                  (code) => !currentProjectRoleCodes.includes(code),
                )}
                emptyText="不會增加新的能力"
                name={`${role.name}比目前多給的能力`}
              />
            </div>
          ))}
          <div className="diagnostic-role-actions">
            <Button
              disabled={busy || !selectedCandidateRole}
              onClick={onRepair}
              type="button"
            >
              指派所選角色
            </Button>
            <Link to={`/projects/${diagnosticProject}/members`}>
              前往專案成員設定
            </Link>
          </div>
        </>
      )}
      {safeCandidateRole && (
        <Link to={`/projects/${diagnosticProject}/members`}>
          前往專案成員設定
        </Link>
      )}
    </section>
  )
}
