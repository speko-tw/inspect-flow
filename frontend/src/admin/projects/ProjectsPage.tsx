import { ProjectLifecycleBadge } from '../../projects/lifecycle'
import { Notice } from '../../ui/Notice'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { DataTable, EmptyState, RowActions, Tag } from '../../components'
import { projectDate } from './projectPresentation'
import { managementErrorMessage } from '../api'
import { Form, FormSubmitButton } from '../../ui/Form'
import { useCursorList } from '../useCursorList'
import {
  hasDuplicateCodeWarning,
  listCompanyRoles,
  listProjectsPage,
  type CompanyRole,
} from './api'
import { ROUTES } from '../../routes'
import MyProjectsPage from './MyProjectsPage'
import './ProjectCards.css'

/** 角色清單尚未載入時，仍以目前角色代碼避免清單顯示空白。 */
function roleLabel(roles: CompanyRole[], value: string): string {
  return roles.find((role) => role.value === value)?.label ?? value
}

/** 依 ADM-R23、ADM-R24 顯示可用的專案清單。 */
export default function ProjectsPage() {
  const { user } = useCurrentUser()
  return user.is_admin ? (
    <AdminProjectsPage />
  ) : (
    <MyProjectsPage canCreateProject={user.can_create_project} />
  )
}

function safeInitialProjectQuery(value: unknown): string {
  if (typeof value !== 'string') return ''
  if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(value.trim())) return ''
  return value
}

/** Admin 專案清單（ADM-R23、ADM-R32）。 */
function AdminProjectsPage() {
  const [showArchived, setShowArchived] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const [initialQuery] = useState(() => {
    const state = location.state as { projectQuery?: unknown } | null
    return safeInitialProjectQuery(state?.projectQuery)
  })
  const pageHeadingRef = useRef<HTMLHeadingElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const projectList = useCursorList(
    listProjectsPage,
    managementErrorMessage,
    initialQuery,
  )
  const {
    items: projects,
    query,
    setQuery,
    appliedQuery,
    error: listError,
    nextCursor,
    loading,
    loadingMore,
    search,
    clearSearch,
    loadMore,
  } = projectList
  const [notice] = useState(() => {
    const state = location.state as { projectNotice?: unknown } | null
    return typeof state?.projectNotice === 'string' ? state.projectNotice : ''
  })
  const [duplicateProjectCode] = useState(() => {
    const state = location.state as { duplicateProjectCode?: unknown } | null
    return typeof state?.duplicateProjectCode === 'string'
      ? state.duplicateProjectCode
      : ''
  })
  const [roles, setRoles] = useState<CompanyRole[]>([])

  useEffect(() => {
    pageHeadingRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [notice])

  useEffect(() => {
    const state = location.state as {
      duplicateProjectCode?: unknown
      projectNotice?: unknown
    } | null
    if (
      typeof state?.projectNotice !== 'string' &&
      typeof state?.duplicateProjectCode !== 'string'
    )
      return
    navigate(location.pathname + location.search + location.hash, {
      replace: true,
      state: null,
    })
  }, [
    location.hash,
    location.pathname,
    location.search,
    location.state,
    navigate,
  ])

  useEffect(() => {
    let active = true
    listCompanyRoles()
      .then((items) => {
        if (active) setRoles(items)
      })
      .catch(() => {
        if (active) setRoles([])
      })
    return () => {
      active = false
    }
  }, [])

  const stateQuery = appliedQuery
    ? {
        returnTo: ROUTES.projectListManage.path,
        returnQuery: appliedQuery,
      }
    : { returnTo: ROUTES.projectListManage.path }

  return (
    <section className="project-list-page" aria-labelledby="projects-heading">
      <div className="project-list-heading">
        <h1 id="projects-heading" ref={pageHeadingRef} tabIndex={-1}>
          專案
        </h1>
        <Link
          className="btn btn-primary"
          state={stateQuery}
          to={ROUTES.projectNew.path}
        >
          新增專案
        </Link>
      </div>
      {notice && (
        <p className="notice-success" ref={noticeRef} role="status">
          {notice}
        </p>
      )}
      {duplicateProjectCode && (
        <Notice variant="info">
          警告：專案代號「{duplicateProjectCode}」與其他專案重複，仍已儲存。
        </Notice>
      )}
      <Form
        onSubmit={(event) => {
          event.preventDefault()
          void search(query)
        }}
      >
        <div className="project-search-row">
          <label className="visually-hidden" htmlFor="project-search">
            搜尋專案
          </label>
          <input
            id="project-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <FormSubmitButton disabled={loading} aria-busy={loading}>
            搜尋
          </FormSubmitButton>
        </div>
      </Form>
      {loading ? <EmptyState kind="loading" subject="專案" /> : null}
      {listError && (
        <EmptyState
          kind="error"
          subject="專案"
          description={listError}
          action={{
            label: '重新載入',
            onClick: () => void search(appliedQuery),
          }}
        />
      )}

      {!listError && projects.length > 0 && (
        <section aria-labelledby="project-workspace-heading">
          <h2 id="project-workspace-heading">專案工作台</h2>
          <label
            className={`project-archive-filter${showArchived ? ' is-selected' : ''}`}
          >
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(event) => setShowArchived(event.target.checked)}
            />
            顯示已封存專案
          </label>
          <DataTable
            label="專案工作台"
            className="project-list-table"
            rows={projects.filter(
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
                    <Tag className="project-code">
                      {project.project_code}
                      {hasDuplicateCodeWarning(project) && (
                        <span>（代號重複）</span>
                      )}
                    </Tag>
                    <h3 data-audit-name>{project.name}</h3>
                    <ProjectLifecycleBadge state={project.lifecycle_state} />
                    <p>{project.site_location}</p>
                    {project.client_name && <p>業主：{project.client_name}</p>}
                  </>
                ),
              },
              {
                key: 'role',
                label: '本公司角色',
                fit: true,
                card: 'meta',
                render: (project) => (
                  <span>
                    本公司角色：{roleLabel(roles, project.company_role)}
                  </span>
                ),
              },
              {
                key: 'members',
                label: '啟用成員',
                fit: true,
                card: 'meta',
                numeric: true,
                render: (project) => (
                  <span className="project-member-count">
                    啟用成員 {project.member_count} 人
                  </span>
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
                      <p>
                        預定開工：{projectDate(project.planned_start_date)}
                      </p>
                    )}
                    {project.planned_completion_date && (
                      <p>
                        預定完工：
                        {projectDate(project.planned_completion_date)}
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
                      <Link
                        className="btn btn-secondary"
                        state={stateQuery}
                        aria-label={'修改專案「' + project.name + '」'}
                        to={ROUTES.projectEdit.path.replace(
                          ':projectId',
                          project.id,
                        )}
                      >
                        修改專案
                      </Link>
                      <Link
                        className="btn btn-secondary"
                        state={stateQuery}
                        to={'/projects/' + project.id}
                      >
                        開啟專案
                      </Link>
                    </RowActions>
                  </div>
                ),
              },
            ]}
          />
        </section>
      )}
      {!loading && !listError && projects.length === 0 ? (
        appliedQuery ? (
          <EmptyState
            kind="filtered"
            subject="專案"
            description={`搜尋條件：「${appliedQuery}」`}
            action={{ label: '清除搜尋', onClick: () => void clearSearch() }}
          />
        ) : (
          <EmptyState
            kind="empty"
            subject="專案"
            description="使用上方「新增專案」新增第一個專案。"
          />
        )
      ) : null}
      {nextCursor && (
        <button
          className="btn"
          aria-busy={loadingMore}
          disabled={loading || loadingMore}
          onClick={() => void loadMore()}
          type="button"
        >
          {loadingMore ? '載入中…' : '載入更多'}
        </button>
      )}
    </section>
  )
}
