import { Badge } from '../../ui/Badge'
import type { UserManagementRights } from '../api'
import './UserManagementBadges.css'

/** 人員清單只讀顯示系統管理員或後端提供的三項管理權摘要。 */
export function UserManagementBadges({
  isAdmin,
  rights,
}: {
  isAdmin: boolean
  rights?: UserManagementRights | null
}) {
  if (isAdmin) return <Badge>系統管理員</Badge>

  if (
    !rights ||
    typeof rights.people !== 'boolean' ||
    typeof rights.all_projects !== 'boolean' ||
    typeof rights.templates !== 'boolean'
  ) {
    return <span>管理權摘要暫時無法取得</span>
  }

  const labels = [
    rights.people && '人員管理',
    rights.all_projects && '跨專案管理',
    rights.templates && '範本管理',
  ].filter((label): label is string => Boolean(label))

  if (labels.length === 0) return <span>—</span>

  if (labels.length === 1) return <Badge>{labels[0]}</Badge>

  return (
    <span className="user-management-badges" aria-label="管理權摘要">
      <Badge>管理權</Badge>
      <span>{labels.join('、')}</span>
    </span>
  )
}
