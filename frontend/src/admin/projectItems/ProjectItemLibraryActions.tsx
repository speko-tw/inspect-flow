import { useProjectLifecycleState } from '../projectHome/ProjectSectionShell'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getWorkflowSummary } from '../projectHome/api'
import { canManageTemplateLibrary } from '../../auth/landing'
import { useCurrentUser } from '../../auth/useCurrentUser'
import {
  ProjectSuggestionLink,
  ProposeSuggestion,
} from '../templates/suggestions'

/** UDS-R23：低頻範本操作放在項目詳情，列表保留修改與刪除。 */
export function ProjectItemLibraryActions({
  projectId,
  itemId,
  title,
  editable,
}: {
  projectId: string
  itemId: string
  title: string
  /** 已知專案權限時直接傳入；缺值時讀摘要，不能拿重查唯讀狀態推測。 */
  editable?: boolean
}) {
  const { user } = useCurrentUser()
  const lifecycleState = useProjectLifecycleState()
  const [refresh, setRefresh] = useState(0)
  const permissionKey = `${user.id}:${projectId}`
  const [permission, setPermission] = useState<{
    key: string
    allowed: boolean
  } | null>(null)
  useEffect(() => {
    if (editable !== undefined || user.is_admin) return
    let active = true
    getWorkflowSummary(projectId)
      .then((summary) => {
        if (active)
          setPermission({
            key: permissionKey,
            allowed: summary.viewer_permission_codes.includes(
              'project_inspection_item.edit',
            ),
          })
      })
      .catch(() => {
        if (active) setPermission({ key: permissionKey, allowed: false })
      })
    return () => {
      active = false
    }
  }, [editable, projectId, user.is_admin, permissionKey])
  // 複製範本的權限與結果重查的唯讀守門不同，維持原清單的專案編輯權限。
  const canPropose =
    lifecycleState === 'ACTIVE' &&
    (editable ??
      (user.is_admin ||
        (permission?.key === permissionKey && permission.allowed)))
  // TPL-R09：存為範本只看範本管理權（門檻待負責人決定，本單不改），
  // 結案與封存才收起入口。
  const canSave = lifecycleState === 'ACTIVE' && canManageTemplateLibrary(user)
  return (
    <section aria-label="範本操作" className="project-item-library-actions">
      <h3>範本操作</h3>
      <div className="project-item-actions">
        {canPropose && (
          <ProposeSuggestion
            projectId={projectId}
            itemId={itemId}
            itemTitle={title}
            onProposed={() => setRefresh((n) => n + 1)}
          />
        )}
        {canSave && (
          <Link
            className="btn"
            aria-label={`將「${title}」存為範本`}
            state={{ saveItemId: itemId }}
            to={`/projects/${projectId}/inspection-items/templates`}
          >
            存為範本
          </Link>
        )}
      </div>
      {canPropose && (
        <ProjectSuggestionLink projectId={projectId} refreshKey={refresh} />
      )}
      {canPropose && !canSave && (
        <p className="field-hint">
          要把項目存回範本庫，需要「範本管理權」，請找系統管理員開通。
        </p>
      )}
    </section>
  )
}
