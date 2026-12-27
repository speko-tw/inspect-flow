import { ProjectCompanies } from '../projects/ProjectCompanies'
import ProjectLifecyclePanel from './ProjectLifecyclePanel'
import { Notice } from '../../ui/Notice'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router'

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
import { type WorkflowStepCode, type WorkflowSummary } from './api'
import { ProjectNotFound } from '../../RouteNotFound'
import { canViewIndoorSections } from './permissions'
import { useCompanyRoles } from '../projects/useCompanyRoles'
import { routePath, ROUTES } from '../../routes'

const STEP_CONTENT: Record<
  WorkflowStepCode,
  { label: string; action: string; suffix: string }
> = {
  add_members: {
    label: '加入專案成員',
    action: '前往加入專案成員',
    suffix: '/members',
  },
  add_inspection_items: {
    label: '新增查核項目',
    action: '前往新增查核項目',
    suffix: '/checklists',
  },
  create_plan: {
    label: '新增第一份查核計畫',
    action: '前往新增查核計畫',
    suffix: '/sheets/planning',
  },
  create_tasks: {
    label: '建立查核任務',
    action: '前往建立查核任務',
    suffix: '/sheets/planning',
  },
  dispatch_draft_tasks: {
    label: '完成草稿任務並派出',
    action: '前往完成草稿任務並派出',
    suffix: '/sheets/planning',
  },
  complete_reinspection: {
    label: '追蹤任務進度',
    action: '前往追蹤任務進度',
    suffix: '/sheets?status=reinspection',
  },
  create_report: {
    label: '可以出報告了',
    action: '前往報告',
    suffix: '/reports',
  },
}

/**
 * 各步驟的入口對應後端實際 guard 的專案權限碼；沒有該權限的人
 * 點進去只會被擋，所以一律不顯示（ADM-R49、#713）。
 * add_inspection_items 不在此表：查核項目頁目前只有「從範本新增」
 * 一種新增方式，能否套用範本須同時具範本模組、查核模組與專案編輯
 * 權（TPL-R09），改用摘要的 can_apply_templates 判斷。
 * complete_reinspection 只是進去看進度，由 canViewProgress／
 * canViewPlanning 另外把關。
 */
const STEP_PERMISSION: Partial<Record<WorkflowStepCode, string>> = {
  add_members: 'project_member.manage',
  create_plan: 'inspection_task.create',
  create_tasks: 'inspection_task.create',
  dispatch_draft_tasks: 'inspection_task.dispatch',
  create_report: 'report.generate',
}

/**
 * 依 ADM-R16、IP-R30（流程摘要）呈現下一步與可見的關鍵數字。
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
    loadHomeSummary(projectId)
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
  const primary: WorkflowStepCode | null = summary?.primary_step ?? null
  const base = routePath(ROUTES.projectHome, { projectId })
  const canViewProgress =
    summary?.viewer_permission_codes.includes('inspection_task.read') ?? false
  const canViewDraftTasks =
    summary?.viewer_permission_codes.includes('inspection_task.dispatch') ??
    false
  const canViewPlanning =
    summary?.viewer_permission_codes.includes('inspection_task.read') ?? false
  const requiredCode = primary ? STEP_PERMISSION[primary] : undefined
  const canActOnPrimary =
    primary === 'add_inspection_items'
      ? (summary?.can_apply_templates ?? false)
      : requiredCode === undefined ||
        (summary?.viewer_permission_codes.includes(requiredCode) ?? false)
  // 有下一步時，只有能執行才顯示；全部完成（primary 為 null）時依
  // ADM-R16、ADM-AC15 顯示「追蹤進度」，只有沒有任何可讀進度權限才
  // 不顯示整張卡，不放「沒有你可執行」的空卡。
  const showNextStep =
    (summary?.project.lifecycle_state ?? 'ACTIVE') === 'ACTIVE' &&
    (primary === null
      ? canViewProgress || canViewPlanning
      : (canActOnPrimary || primary === 'create_report') &&
        (primary !== 'complete_reinspection' ||
          canViewProgress ||
          canViewPlanning))
  // ADM-R16：保留唯一主要步驟，報告另作有權限者的次要提示。
  const reportStep = summary?.next_steps.find(
    (step) => step.code === 'create_report',
  )
  const showReportReminder =
    (summary?.project.lifecycle_state ?? 'ACTIVE') === 'ACTIVE' &&
    primary !== 'create_report' &&
    reportStep?.pending === true &&
    summary?.viewer_permission_codes.includes('report.generate') === true
  const progressFallback = canViewProgress ? '/sheets' : '/sheets/planning'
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
        <div className="project-page-heading">
          <h2 id="project-home-heading">概況</h2>
          {summary && (
            <>
              {' '}
              {(summary.project.lifecycle_state ?? 'ACTIVE') !== 'ARCHIVED' &&
                (user.is_admin ||
                  (summary.can_update_companies ??
                    summary.viewer_permission_codes.includes(
                      'project.update',
                    ))) && (
                  <div className="card-actions">
                    <Link
                      className="btn"
                      state={{ returnTo: base }}
                      to={ROUTES.projectEdit.path.replace(
                        ':projectId',
                        projectId,
                      )}
                    >
                      {summary.project.lifecycle_state === 'CLOSED'
                        ? '修改相關公司'
                        : '修改專案'}
                    </Link>
                  </div>
                )}
            </>
          )}
        </div>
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
        {error && <p role="alert">{error}</p>}
        {summary && (
          <>
            {/* ADM-R41：資料取自流程摘要，標籤取自角色登記表。
                登記表載入中先留空，避免英文值閃一下再換成中文；
                載入失敗或登記表沒有該值時才顯示角色值本身。 */}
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
            {showNextStep && (
              <section
                aria-labelledby="project-next-step-heading"
                className="project-next-step"
              >
                <h3 id="project-next-step-heading">下一步</h3>
                {primary ? (
                  <>
                    <p>{STEP_CONTENT[primary].label}</p>
                    {primary === 'create_report' && !canActOnPrimary ? (
                      <p>請專案工程師或專案經理產生報告。</p>
                    ) : (
                      <Link
                        className="btn btn-primary"
                        to={`${base}${
                          primary === 'complete_reinspection' &&
                          !canViewProgress
                            ? '/sheets/planning'
                            : STEP_CONTENT[primary].suffix
                        }`}
                      >
                        {STEP_CONTENT[primary].action}
                      </Link>
                    )}
                  </>
                ) : (
                  <>
                    <p>目前沒有待處理的下一步。</p>
                    <Link className="btn" to={`${base}${progressFallback}`}>
                      追蹤進度
                    </Link>
                  </>
                )}
              </section>
            )}
            {showReportReminder && (
              <section
                aria-labelledby="project-report-reminder-heading"
                className="project-report-reminder"
              >
                <div>
                  <h3 id="project-report-reminder-heading">報告提示</h3>
                  <p>可以出報告了</p>
                  <p>還有 {reportStep?.count} 件已完成的查核可以放進報告。</p>
                </div>
                <Link className="btn" to={`${base}/reports`}>
                  前往報告
                </Link>
              </section>
            )}
            {/* IP-R09：草稿僅供同專案工程師以上或 Admin 查看；其他
                已派出任務數字仍依既有讀取權限顯示（IP-R30）。 */}
            <dl aria-label="專案關鍵數字" className="project-key-numbers">
              <div>
                <dt className="muted-text">啟用成員</dt>
                <dd>{summary.member_count} 人</dd>
              </div>
              <div>
                <dt className="muted-text">查核項目</dt>
                <dd>{summary.inspection_item_count} 項</dd>
              </div>
              {summary.task_counts_visible !== false && (
                <>
                  {canViewDraftTasks && (
                    <div>
                      <dt className="muted-text">草稿任務</dt>
                      <dd>
                        <Link to={`${base}/sheets?status=DRAFT`}>
                          {summary.task_counts.DRAFT} 件
                        </Link>
                        <span className="project-key-number-detail muted-text">
                          未指派 {summary.draft_tasks_missing_assignee} 件
                        </span>
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="muted-text">已派出未完成</dt>
                    <dd>
                      {summary.task_counts.PENDING +
                        summary.task_counts.IN_PROGRESS}{' '}
                      件
                      <span className="project-key-number-detail muted-text">
                        {canViewProgress ? (
                          <>
                            <Link to={`${base}/sheets?status=PENDING`}>
                              待開始 {summary.task_counts.PENDING}
                            </Link>{' '}
                            <Link to={`${base}/sheets?status=IN_PROGRESS`}>
                              進行中 {summary.task_counts.IN_PROGRESS}
                            </Link>
                          </>
                        ) : (
                          <>
                            待開始 {summary.task_counts.PENDING} 進行中{' '}
                            {summary.task_counts.IN_PROGRESS}
                          </>
                        )}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="muted-text">待重查</dt>
                    <dd>
                      {canViewProgress ? (
                        <Link to={`${base}/sheets?status=reinspection`}>
                          {summary.pending_reinspection_task_count} 件
                        </Link>
                      ) : (
                        <>{summary.pending_reinspection_task_count} 件</>
                      )}
                    </dd>
                  </div>
                </>
              )}
            </dl>
            <ProjectCompanies projectId={projectId} readOnly />
          </>
        )}
        {/* 結案、封存很少用，放在概況最下方，不擋在「下一步」之前。 */}
        {summary?.can_manage_lifecycle && (
          <ProjectLifecyclePanel
            projectId={projectId}
            state={summary.project.lifecycle_state}
            onChanged={() => setLifecycleReload((value) => value + 1)}
          />
        )}
      </section>
    </ProjectSectionShell>
  )
}
