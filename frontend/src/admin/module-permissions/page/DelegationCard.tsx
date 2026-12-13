import type { ReactNode } from 'react'
import { Card } from '../../../components'

/** 可委派管理的模組代號。 */
const DELEGABLE_MODULES = ['project', 'inspection', 'template']

/** 進階設定裡的「委派管理」卡片：勾選即委派，取消即收回。 */
export function DelegationCard({
  selectedUser,
  accessLoadedFor,
  delegatedModules,
  operationFeedback,
  onChange,
}: {
  selectedUser: string
  accessLoadedFor: string
  delegatedModules: string[]
  operationFeedback: (scope: string) => ReactNode
  onChange: (module: string, enabled: boolean) => void
}) {
  return (
    <Card>
      <h2>委派管理</h2>
      <p>收回委派不會移除對方已授予帳號的權限。</p>
      {selectedUser &&
        DELEGABLE_MODULES.map((module) => (
          <div className="permission-checklist" key={module}>
            <label>
              <input
                disabled={accessLoadedFor !== selectedUser}
                checked={delegatedModules.includes(module)}
                type="checkbox"
                onChange={(event) => onChange(module, event.target.checked)}
              />
              可管理
              {{
                project: '專案',
                inspection: '查核',
                template: '範本',
              }[module] ?? module}
              權限
            </label>
            {operationFeedback(`delegation:${module}`)}
          </div>
        ))}
    </Card>
  )
}
