import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
import { NONMEMBER_MESSAGE, type DiagnosticResult } from './diagnostics'

/** 依診斷的操作類型決定「開通」按鈕上的字。 */
function repairModulesLabel(diagnosticAction: string): string {
  return diagnosticAction === 'task-list'
    ? '開通查核功能'
    : diagnosticAction === 'members'
      ? '開通專案管理功能'
      : diagnosticAction === 'template'
        ? '開通範本管理權限'
        : '開通建立專案權限'
}

/**
 * 「為什麼他不能做這件事？」的診斷結果：逐層列出缺口，
 * 並在能補救的缺口旁提供開通功能或補上專案角色的入口。
 */
export function DiagnosticResultNotice({
  result,
  nonmemberProject,
  diagnosticAction,
  busy,
  roleChoices,
  onRepairModules,
}: {
  result: DiagnosticResult
  nonmemberProject: string
  diagnosticAction: string
  busy: boolean
  /** 缺專案角色時的補救區（由主頁依候選角色組出）。 */
  roleChoices: ReactNode
  onRepairModules: () => void
}) {
  return (
    <Notice variant="info">
      <ul className="diagnostic-result-list">
        {result.nonmember && (
          <li>
            {NONMEMBER_MESSAGE}
            <Link to={`/projects/${nonmemberProject}/members`}>
              前往專案成員頁
            </Link>
          </li>
        )}
        {result.moduleMessage && (
          <li>
            {result.missingRole
              ? result.moduleMessage.replace(/。$/, '') +
                `；${result.roleMessage}`
              : result.moduleMessage}
            {result.missingModuleCodes.length > 0 && (
              <Button disabled={busy} onClick={onRepairModules} type="button">
                {repairModulesLabel(diagnosticAction)}
              </Button>
            )}
          </li>
        )}
        {result.missingRole && (
          <li>
            {!result.moduleMessage && result.roleMessage}
            {roleChoices}
          </li>
        )}
      </ul>
    </Notice>
  )
}
