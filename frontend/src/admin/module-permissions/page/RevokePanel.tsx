import type { ReactNode } from 'react'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import type { ModulePermission } from '../api'
import type { RevokeRequest } from './useRevokeFocus'

/**
 * ADM-R10：收回權限前的確認框，列出要收回的權限與影響的專案成員數，
 * 讓使用者在確認前看到後果。
 */
export function RevokePanel({
  revoke,
  permissions,
  busy,
  feedback,
  onCancel,
  onConfirm,
}: {
  revoke: RevokeRequest
  permissions: ModulePermission[]
  busy: boolean
  /** 確認失敗時顯示在框內的就近訊息。 */
  feedback: ReactNode
  onCancel: () => void
  onConfirm: () => void | Promise<void>
}) {
  return (
    <ConfirmBox
      title="收回這項權限？"
      variant="danger"
      confirmLabel="確認收回"
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
      role="region"
    >
      <p>
        要收回的權限：
        {permissions
          .find((item) => item.code === revoke.code)
          ?.description.replace('模組', '功能') ?? revoke.code}
      </p>
      {(revoke.impact.membership_count > 0 ||
        revoke.impact.projects_becoming_unmanaged.length > 0) && (
        <p>
          影響 {revoke.impact.membership_count}{' '}
          位專案成員；可能失去管理權的專案：
          {revoke.impact.projects_becoming_unmanaged
            .map((item) => item.name)
            .join('、') || '無'}
        </p>
      )}
      {feedback}
    </ConfirmBox>
  )
}
