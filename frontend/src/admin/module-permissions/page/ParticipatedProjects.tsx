import { Link } from 'react-router'
import { Button, DataTable, EmptyState } from '../../../components'
import { Notice } from '../../../ui/Notice'
import type { ParticipatingProject } from '../api'

/**
 * 「參與專案與角色」清單：沒有角色的專案附「補上」連結，
 * 載入失敗時就近提供重新載入。participation 為 null 代表尚在載入。
 * 電腦是表格、手機轉列卡（UDS-R33）。
 */
export function ParticipatedProjects({
  participation,
  onReload,
}: {
  participation: { projects: ParticipatingProject[]; error: string } | null
  onReload: () => void
}) {
  return (
    <>
      <h3>參與專案與角色</h3>
      {participation?.error && (
        <>
          <Notice autoReveal={false} variant="error">
            {participation.error}
          </Notice>
          <Button onClick={onReload} type="button">
            重新載入參與專案
          </Button>
        </>
      )}
      {!participation && (
        <EmptyState
          headingLevel={4}
          kind="loading"
          subject="參與專案"
          title="載入參與專案…"
        />
      )}
      {!participation?.error && participation?.projects.length === 0 && (
        <EmptyState
          description="加入專案後，這裡會列出他在各專案的角色。"
          headingLevel={4}
          kind="empty"
          subject="參與的專案"
        />
      )}
      {participation && participation.projects.length > 0 && (
        <DataTable
          columns={[
            {
              key: 'project',
              label: '專案',
              render: (project) => (
                <Link to={`/projects/${project.id}/members`}>
                  {project.project_code}／{project.name}
                </Link>
              ),
            },
            {
              key: 'roles',
              label: '角色',
              render: (project) =>
                project.roles.length > 0 ? (
                  project.roles.map((role) => role.name).join('、')
                ) : (
                  <>
                    尚未指派角色（
                    <Link to={`/projects/${project.id}/members`}>補上</Link>）
                  </>
                ),
            },
          ]}
          label="參與專案與角色"
          rowKey={(project) => project.id}
          rows={participation.projects}
        />
      )}
    </>
  )
}
