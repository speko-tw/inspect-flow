import { ProjectLifecycleBadge } from '../../projects/lifecycle'
import { Notice } from '../../ui/Notice'
// 非系統管理者的專案清單（ADM-R24）：列出我可讀取的參與專案，唯讀
// 專案不顯示範本套用等修改入口。資料來自既有的 `GET /me/projects`。

import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { DataTable, EmptyState, RowActions, Tag } from '../../components'
import { projectDate } from './projectPresentation'
import { managementErrorMessage } from '../api'
import { ROUTES } from '../../routes'
import { listMyProjects, type MyProject } from './api'
import './ProjectCards.css'

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; projects: MyProject[] }

/** 依 TPL-R23、FUI-R12 組合專案範本套用的正式路徑。 */
function projectTemplatePath(projectId: string): string {
  return `/projects/${projectId}/checklists/library`
}

/**
 * 顯示帳號可進入的專案清單。
 * 入口依 ADM-R23、ADM-R24 判定。
 */
export default function MyProjectsPage({
  canCreateProject = false,
  isSystemAdmin = false,
}: {
  canCreateProject?: boolean
  isSystemAdmin?: boolean
}) {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [showArchived, setShowArchived] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    listMyProjects()
      .then((items) => {
        if (active) {
          setState({
            kind: 'ready',
            projects: items,
          })
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setState({ kind: 'error', message: managementErrorMessage(caught) })
        }
      })
    return () => {
      active = false
    }
  }, [reloadKey])

  return (
    <section
      className="project-list-page"
      aria-labelledby="my-projects-heading"
    >
      <div className="project-page-heading">
        {' '}
        <h1 id="my-projects-heading">我的專案</h1>{' '}
        <p className="project-page-description">你參與的專案會列在這裡。</p>
        {canCreateProject && (
          <div className="card-actions">
            {canCreateProject && (
              <Link
                className="btn btn-primary"
                state={{ returnTo: ROUTES.adminProjects.path }}
                to={ROUTES.projectNew.path}
              >
                新增專案
              </Link>
            )}
          </div>
        )}
      </div>
      {state.kind === 'loading' && (
        <EmptyState kind="loading" subject="專案" />
      )}
      {state.kind === 'error' && (
        <div>
          <Notice
            variant="error"
            autoReveal={reloadKey > 0}
            requestKey={reloadKey}
          >
            {state.message}
          </Notice>
          <button
            onClick={() => {
              setState({ kind: 'loading' })
              setReloadKey((key) => key + 1)
            }}
            type="button"
          >
            重新載入
          </button>
        </div>
      )}
      {state.kind === 'ready' && state.projects.length === 0 && (
        <div>
          <EmptyState
            kind="empty"
            subject="專案"
            description={
              canCreateProject
                ? '你還沒有參與的專案，可新增專案。'
                : '目前沒有可查閱的專案。請聯絡系統管理員，將你加入專案。'
            }
          />
          {isSystemAdmin && (
            <Link className="btn btn-emphasis" to={ROUTES.dashboardIndex.path}>
              前往全部專案
            </Link>
          )}
        </div>
      )}
      {state.kind === 'ready' && state.projects.length > 0 && (
        <div>
          <label
            className={`project-archive-filter${showArchived ? ' is-selected' : ''}`}
          >
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(event) => setShowArchived(event.target.checked)}
            />
            顯示已封存專案（
            {
              state.projects.filter(
                (project) => project.lifecycle_state === 'ARCHIVED',
              ).length
            }
            ）
          </label>
        </div>
      )}
      {state.kind === 'ready' && state.projects.length > 0 && (
        <DataTable
          label="我的專案"
          className="project-list-table"
          rows={state.projects.filter(
            (project) =>
              showArchived || project.lifecycle_state !== 'ARCHIVED',
          )}
          rowKey={(project) => project.id}
          columns={[
            {
              key: 'project',
              label: '專案',
              card: 'title',
              render: (project) => (
                <>
                  <Tag className="project-code">{project.project_code}</Tag>
                  <h2 data-audit-name>{project.name}</h2>
                  <ProjectLifecycleBadge state={project.lifecycle_state} />
                  <p>{project.site_location}</p>
                  {project.role_name && <p>我的角色：{project.role_name}</p>}
                </>
              ),
            },
            {
              key: 'dates',
              label: '預定日期',
              fit: true,
              card: 'note',
              render: (project) => (
                <>
                  {project.planned_start_date && (
                    <p>預定開工：{projectDate(project.planned_start_date)}</p>
                  )}
                  {project.planned_completion_date && (
                    <p>
                      預定完工：{projectDate(project.planned_completion_date)}
                    </p>
                  )}
                </>
              ),
            },
            {
              key: 'actions',
              label: '操作',
              card: 'action',
              render: (project) => (
                <div className="project-list-action-row">
                  <RowActions>
                    {project.has_office_access &&
                      project.can_apply_templates &&
                      (project.lifecycle_state ?? 'ACTIVE') === 'ACTIVE' && (
                        <Link
                          className="btn btn-secondary"
                          to={projectTemplatePath(project.id)}
                        >
                          套用範本
                        </Link>
                      )}
                    <Link
                      className="btn btn-secondary"
                      to={`/projects/${project.id}`}
                    >
                      開啟專案
                    </Link>
                  </RowActions>
                </div>
              ),
            },
          ]}
        />
      )}
    </section>
  )
}
