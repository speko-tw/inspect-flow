import type { ReactNode } from 'react'
import { Button, Card } from '../../../components'
import type { PermissionBundle } from '../api'

/** 進階設定裡的「套用權限組合」卡片；每個組合旁就近顯示套用結果。 */
export function PermissionBundlesCard({
  bundles,
  selectedUser,
  busy,
  operationFeedback,
  onApply,
}: {
  bundles: PermissionBundle[]
  selectedUser: string
  busy: boolean
  operationFeedback: (scope: string) => ReactNode
  onApply: (bundle: PermissionBundle) => void
}) {
  return (
    <Card>
      <h2>套用權限組合</h2>
      <ul className="permission-bundle-list">
        {bundles.map((bundle) => (
          <li className="permission-bundle-row" key={bundle.id}>
            <span>{bundle.name}</span>{' '}
            <Button
              disabled={!selectedUser || busy}
              onClick={() => onApply(bundle)}
              type="button"
            >
              套用{bundle.name}
            </Button>
            {operationFeedback(`bundle:${bundle.id}`)}
          </li>
        ))}
      </ul>
    </Card>
  )
}
