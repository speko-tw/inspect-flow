import type { UnsavedNavigationGuard } from '../../../ui/navigation'
import { OfficeEvidencePage } from '../../evidence/OfficeEvidencePage'
import type { SheetDetail } from '../../../sheets'
import type { ProjectLifecycleState } from '../../../projects/lifecycle'
import { Notice } from '../../../ui/Notice'

/**
 * 查驗單的「照片」分頁：完整照片檢視（依角色唯讀或可編修）。
 *
 * 查閱人員（業主代表）只需要 `evidence.read`，不需要現場查核權，也不經
 * 現場殼（SHT-R44 之後的內業單頁就是他們讀照片的地方）；編修與刪除另看
 * `evidence.manage`，作廢與已刪除照片的歷程看 `evidence.read_history`。
 * 專案已結案或封存、單已作廢時一律唯讀。
 */
export function SheetPhotos({
  sheet,
  lifecycle,
  permissions,
  navigationGuard,
  onPhotoDirtyChange,
}: {
  sheet: Pick<SheetDetail, 'id' | 'project_id' | 'name' | 'status'>
  lifecycle: ProjectLifecycleState
  /** 目前使用者在這個專案的有效權限碼。 */
  permissions: readonly string[]
  /** 照片編修沿用單頁的離頁保護。 */
  navigationGuard?: UnsavedNavigationGuard
  onPhotoDirtyChange?: (dirty: boolean) => void
}) {
  if (!permissions.includes('evidence.read'))
    return <Notice variant="info">你沒有查看照片的權限。</Notice>
  const writable =
    lifecycle === 'ACTIVE' &&
    (sheet.status === 'IN_PROGRESS' || sheet.status === 'COMPLETED')
  const canEdit = writable && permissions.includes('evidence.manage')
  return (
    <OfficeEvidencePage
      navigationGuard={navigationGuard}
      onDirtyChange={onPhotoDirtyChange}
      projectId={sheet.project_id}
      taskId={sheet.id}
      taskName={sheet.name}
      // 群組標題由照片自己的標籤帶出，不必另外取檢查表項目。
      items={[]}
      canEdit={canEdit}
      canDelete={canEdit && sheet.status === 'IN_PROGRESS'}
      canReadHistory={permissions.includes('evidence.read_history')}
      taskStatus={sheet.status === 'DRAFT' ? 'PENDING' : sheet.status}
      planArchived={lifecycle === 'ARCHIVED'}
      variant="tab"
      canCompare={permissions.includes('evidence.manage')}
    />
  )
}
