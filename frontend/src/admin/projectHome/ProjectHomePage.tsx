import { ProjectCompanies } from '../projects/ProjectCompanies'
import ProjectLifecyclePanel from './ProjectLifecyclePanel'
import { Notice } from '../../ui/Notice'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router'

import { EmptyState } from '../../components'
import './ProjectHomePage.css'
import '../projects/ProjectCards.css'
import { landingPath } from '../../auth/landing'
import { useCurrentUser } from '../../auth/useCurrentUser'
import { isForbidden, isNotFound } from '../../http'
import { managementErrorMessage } from '../api'
import ProjectSectionShell from './ProjectSectionShell'
import ProjectDeniedPage from './ProjectDeniedPage'
import { useWorkflowSummary } from './WorkflowSummaryProvider'
import { type WorkflowSummary } from './api'
import ProjectOverview from './ProjectOverview'
import { ProjectNotFound } from '../../RouteNotFound'
import { canViewIndoorSections } from './permissions'
import { useCompanyRoles } from '../projects/useCompanyRoles'

/**
 * 依 SHT-R83～R85 呈現五卡、進度矩陣、報告與開始使用步驟。
 * 純現場權限者導向自身落點，拒絕或不存在的專案不顯示空首頁。
 */
export default function ProjectHomePage() {
  const { projectId = '' } = useParams()
  const { user } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()
  const { loadHomeSummary } = useWorkflowSummary()
  const { roles: companyRoles, status: companyRolesStatus } = useCompanyRoles()
  const [lifecycleReload, setLifecycleReload] = useState(0)
  const [duplicateWarningDismissed, setDuplicateWarningDismissed] =
    useState(false)
  const [feedback] = useState(() => {
    const state = location.state as {
      duplicateProjectCode?: unknown
      projectNotice?: unknown
    } | null
    const notice =
      typeof state?.projectNotice === 'string' ? state.projectNotice : ''
    const duplicateProjectCode =
      typeof state?.duplicateProjectCode === 'string'
        ? state.duplicateProjectCode
        : ''
    if (!notice && !duplicateProjectCode) return null
    return {
      projectId,
      notice,
      duplicateProjectCode,
    }
  })
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const [result, setResult] = useState<{
    projectId: string
    summary?: WorkflowSummary
    error?: string
    denied?: boolean
    notFound?: boolean
  } | null>(null)

  // ADM-R54：先消費一次性 state，避免延後的 replace 蓋掉返回導覽。
  useLayoutEffect(() => {
    const state = location.state as {
      duplicateProjectCode?: unknown
      projectNotice?: unknown
    } | null
    if (!state) return
    const nextNotice =
      typeof state.projectNotice === 'string' ? state.projectNotice : ''
    const nextDuplicate =
      typeof state.duplicateProjectCode === 'string'
        ? state.duplicateProjectCode
        : ''
    if (!nextNotice && !nextDuplicate) return
    const navigationState = { ...state }
    delete navigationState.projectNotice
    delete navigationState.duplicateProjectCode
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: Object.keys(navigationState).length > 0 ? navigationState : null,
    })
  }, [
    location.key,
    location.pathname,
    location.search,
    location.state,
    navigate,
    projectId,
  ])

  useEffect(() => {
    let active = true
    loadHomeSummary(projectId, lifecycleReload > 0)
      .then((nextSummary) => {
        if (active) {
          setResult({ projectId, summary: nextSummary })
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setResult({
            projectId,
            denied: isForbidden(caught),
            notFound: isNotFound(caught),
            error: managementErrorMessage(caught),
          })
        }
      })
    return () => {
      active = false
    }
  }, [loadHomeSummary, projectId, lifecycleReload])

  const currentResult = result?.projectId === projectId ? result : null
  const summary = currentResult?.summary ?? null
  const error = currentResult?.error ?? ''
  const denied = currentResult?.denied ?? false
  const loading = currentResult === null
  const currentFeedback = feedback?.projectId === projectId ? feedback : null
  const projectNotice = currentFeedback?.notice ?? ''
  const duplicateProjectCode = currentFeedback?.duplicateProjectCode ?? ''

  useEffect(() => {
    if (!projectNotice || !summary) return
    noticeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [projectNotice, summary])

  if (summary && !canViewIndoorSections(summary)) {
    return <Navigate replace to={landingPath(user)} />
  }

  if (denied) return <ProjectDeniedPage />

  // 專案 id 格式不對或不存在：整頁找不到，不留空的專案頁框。
  if (currentResult?.notFound) return <ProjectNotFound />

  return (
    <ProjectSectionShell
      activeSection="home"
      project={summary?.project ?? null}
      printReadyCount={summary?.reports?.print_ready}
      projectId={projectId}
      viewerPermissions={summary?.viewer_permission_codes ?? []}
      readonlyAction={
        summary?.can_manage_lifecycle ? (
          <>
            {' '}
            <button
              className="btn btn-text"
              type="button"
              onClick={() => {
                const target = document.getElementById('project-state-heading')
                target?.scrollIntoView?.({ block: 'center' })
                target?.focus({ preventScroll: true })
              }}
            >
              恢復專案
            </button>
          </>
        ) : undefined
      }
    >
      <section
        className="project-home-page"
        aria-labelledby="project-home-heading"
      >
        {projectNotice && (
          <p className="notice-success" ref={noticeRef} role="status">
            {projectNotice}
          </p>
        )}
        {duplicateProjectCode && !duplicateWarningDismissed && (
          <Notice variant="info" className="notice-warning">
            <p>
              警告：專案代號「{duplicateProjectCode}
              」與其他專案重複，仍已儲存。
            </p>
            <button
              onClick={() => setDuplicateWarningDismissed(true)}
              type="button"
            >
              關閉警告
            </button>
          </Notice>
        )}
        {loading && <EmptyState kind="loading" subject="概況" />}
        {error && (
          <EmptyState
            kind="error"
            subject="概況"
            description={error}
            action={{
              label: '重新載入',
              onClick: () => {
                setResult(null)
                setLifecycleReload((value) => value + 1)
              },
            }}
          />
        )}

        {summary && (
          <>
            <ProjectOverview summary={summary} projectId={projectId} />
            {/* 結案、封存很少用，但經理會找：獨立一塊放在報告下面，
                標題直接看得到，不收進下方的「專案資料與相關公司」。 */}
            {summary.can_manage_lifecycle && (
              <ProjectLifecyclePanel
                projectId={projectId}
                state={summary.project.lifecycle_state}
                onChanged={({ state }) => {
                  // 寫入回應已確認狀態；摘要回讀前也不能繼續顯示舊操作。
                  setResult((current) =>
                    current?.projectId === projectId && current.summary
                      ? {
                          ...current,
                          summary: {
                            ...current.summary,
                            project: {
                              ...current.summary.project,
                              lifecycle_state: state,
                            },
                          },
                        }
                      : current,
                  )
                  setLifecycleReload((value) => value + 1)
                }}
              />
            )}
            <details className="project-home-details">
              <summary>專案資料與相關公司</summary>
              <p className="project-company-role">
                本公司角色：
                <strong>
                  {companyRolesStatus === 'loading'
                    ? ''
                    : (companyRoles.find(
                        (role) => role.value === summary.project.company_role,
                      )?.label ?? summary.project.company_role)}
                </strong>
              </p>
              <p>這是專案設定的本公司角色，與成員所屬公司無關。</p>

              <dl className="project-home-facts">
                <div>
                  <dt>啟用成員</dt>
                  <dd>{summary.member_count} 人</dd>
                </div>
                <div>
                  <dt>檢查表</dt>
                  <dd>{summary.inspection_item_count} 項</dd>
                </div>
              </dl>
              <ProjectCompanies projectId={projectId} readOnly />
            </details>
          </>
        )}
      </section>
    </ProjectSectionShell>
  )
}
