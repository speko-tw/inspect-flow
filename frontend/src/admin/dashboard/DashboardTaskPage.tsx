import { Notice } from '../../ui/Notice'
import { consoleReturnSearch } from './consoleState'
import { getConsoleProject, type ConsoleProject } from './consoleApi'
import { SuggestedAssignee } from '../../ui/SuggestedAssignee'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import { Badge, Button, InfoRow, Tag } from '../../components'
import { HttpError } from '../../http'
import {
  ListDetailLayout,
  ResourceState,
} from '../../components/layout/LayoutPatterns'
import {
  SHEET_STATUS_BADGES,
  type SheetBadgeStatus,
} from '../../ui/statusBadge'
import { ROUTES } from '../../routes'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import {
  getDashboardTask,
  listDashboardTasks,
  type DashboardTask,
} from './api'
import './DashboardTaskPage.css'
import '../../styles/g7-shell.css'

type LoadState = 'loading' | 'ready' | 'error' | 'denied'

const PAGE_SIZE = 50

// 專案名稱取不到（載入中或不在清單內）時的通用文字；任何情況都不把
// 專案或任務的 UUID 當畫面文字（ADM-R49、#713）。
const FALLBACK_PROJECT_NAME = '這個專案'

/** 建議指派的顯示名；姓名為空時不退回 user_id，改顯示「未指派」。 */
function assigneeLabel(task: DashboardTask) {
  if (!task.suggested_assignee) return '未提供建議指派'
  return (
    <SuggestedAssignee
      person={task.suggested_assignee}
      status={task.status}
      archived={Boolean(task.plan_archived)}
      unassignedLabel="未指派"
    />
  )
}

function taskStatus(status: string) {
  const badgeStatus = status === 'CANCELLED' ? 'VOIDED' : status
  const known = SHEET_STATUS_BADGES[badgeStatus as SheetBadgeStatus]
  return {
    label: known?.label ?? status,
    variant: known?.variant ?? 'neutral',
  }
}

function taskLocation(task: DashboardTask): string {
  return (
    [task.location.zone_name, task.location.location_text]
      .filter((value): value is string => Boolean(value))
      .join('・') || '未提供地點'
  )
}

/** ADM-R06：以四項白名單欄位
 * 呈現專案查驗單的唯讀清單與明細。
 */
export default function DashboardTaskPage() {
  const { projectId = '', sheetId: taskId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const routeState = location.state as {
    projectNotice?: unknown
    duplicateProjectCode?: unknown
    consoleSearch?: unknown
  } | null
  const [feedback] = useState(() => ({
    projectId,
    notice:
      typeof routeState?.projectNotice === 'string'
        ? routeState.projectNotice
        : '',
    duplicate:
      typeof routeState?.duplicateProjectCode === 'string'
        ? routeState.duplicateProjectCode
        : '',
  }))
  const consumed = useRef(false)
  useLayoutEffect(() => {
    if (
      consumed.current ||
      (!routeState?.projectNotice && !routeState?.duplicateProjectCode)
    )
      return
    consumed.current = true
    const next = { ...location.state }
    delete next.projectNotice
    delete next.duplicateProjectCode
    navigate(location.pathname + location.search, {
      replace: true,
      state: next,
    })
  }, [location, navigate, routeState])
  const consoleSearch = consoleReturnSearch(routeState?.consoleSearch)
  const [summaryRetry, setSummaryRetry] = useState(0)
  const basePath = ROUTES.dashboardTasks.path.replace(
    ':projectId',
    encodeURIComponent(projectId),
  )
  const [projectInfo, setProjectInfo] = useState<{
    projectId: string
    summary: ConsoleProject | null
    error: boolean
  } | null>(null)
  const summary =
    projectInfo?.projectId === projectId ? projectInfo.summary : null
  const projectName = summary?.name ?? FALLBACK_PROJECT_NAME
  const [listResult, setListResult] = useState<{
    requestKey: string
    tasks: DashboardTask[]
    nextCursor: string | null
    state: LoadState
  }>({ requestKey: '', tasks: [], nextCursor: null, state: 'loading' })
  const [detailResult, setDetailResult] = useState<{
    requestKey: string
    task: DashboardTask | null
    state: LoadState
  }>({ requestKey: '', task: null, state: 'loading' })
  const [retryKey, setRetryKey] = useState(0)
  const listRequestKey = `${projectId}:${retryKey}`
  const detailRequestKey = `${projectId}:${taskId ?? ''}:${retryKey}`
  const currentList =
    listResult.requestKey === listRequestKey
      ? listResult
      : { tasks: [], nextCursor: null, state: 'loading' as const }
  const currentDetail =
    detailResult.requestKey === detailRequestKey
      ? detailResult
      : {
          task: null,
          state: taskId ? ('loading' as const) : ('ready' as const),
        }

  useEffect(() => {
    let active = true
    getConsoleProject(projectId)
      .then((project) => {
        if (!active) return
        setProjectInfo({ projectId, summary: project, error: !project })
      })
      .catch(() => {
        if (active) setProjectInfo({ projectId, summary: null, error: true })
      })
    return () => {
      active = false
    }
  }, [projectId, summaryRetry])

  useEffect(() => {
    let active = true
    listDashboardTasks(projectId, { limit: PAGE_SIZE })
      .then((page) => {
        if (!active) return
        setListResult({
          requestKey: listRequestKey,
          tasks: page.items,
          nextCursor: page.next_cursor,
          state: 'ready',
        })
      })
      .catch((error: unknown) => {
        if (!active) return
        setListResult({
          requestKey: listRequestKey,
          tasks: [],
          nextCursor: null,
          state:
            error instanceof HttpError && error.status === 403
              ? 'denied'
              : 'error',
        })
      })
    return () => {
      active = false
    }
  }, [projectId, retryKey, listRequestKey])

  useEffect(() => {
    if (!taskId) return
    let active = true
    getDashboardTask(projectId, taskId)
      .then((task) => {
        if (!active) return
        setDetailResult({
          requestKey: detailRequestKey,
          task,
          state: 'ready',
        })
      })
      .catch((error: unknown) => {
        if (!active) return
        setDetailResult({
          requestKey: detailRequestKey,
          task: null,
          state:
            error instanceof HttpError && error.status === 403
              ? 'denied'
              : 'error',
        })
      })
    return () => {
      active = false
    }
  }, [projectId, retryKey, taskId, detailRequestKey])

  async function loadMore() {
    if (!currentList.nextCursor) return
    setListResult({
      requestKey: listRequestKey,
      tasks: currentList.tasks,
      nextCursor: currentList.nextCursor,
      state: 'loading',
    })
    try {
      const page = await listDashboardTasks(projectId, {
        cursor: currentList.nextCursor,
        limit: PAGE_SIZE,
      })
      setListResult({
        requestKey: listRequestKey,
        tasks: [...currentList.tasks, ...page.items],
        nextCursor: page.next_cursor,
        state: 'ready',
      })
    } catch (error) {
      setListResult({
        requestKey: listRequestKey,
        tasks: currentList.tasks,
        nextCursor: currentList.nextCursor,
        state:
          error instanceof HttpError && error.status === 403
            ? 'denied'
            : 'error',
      })
    }
  }

  function retry() {
    setRetryKey((current) => current + 1)
  }

  if (currentList.state === 'denied' || currentDetail.state === 'denied') {
    return <AccessDeniedPage />
  }

  return (
    <section className="dashboard-task-page">
      <nav aria-label="頁面路徑" className="dashboard-task-crumb">
        <Link to={ROUTES.dashboardIndex.path + consoleSearch}>全部專案</Link>
        <span aria-hidden="true">／</span>
        <span>{projectName}</span>
      </nav>
      <header className="dashboard-task-heading">
        <div>
          <p className="dashboard-task-eyebrow">專案查驗單</p>
          <h1>{projectName}</h1>
          <p>以下是此專案目前可查看的查驗單進度。</p>
        </div>
        <Tag className="dashboard-task-scope">全部進度・唯讀</Tag>
      </header>
      {feedback.projectId === projectId && feedback.notice && (
        <Notice focusResult variant="success">
          {feedback.notice}
        </Notice>
      )}
      {feedback.projectId === projectId && feedback.duplicate && (
        <Notice variant="info" className="notice-warning">
          專案代號重複（{feedback.duplicate}），仍已儲存。
        </Notice>
      )}
      {projectInfo?.projectId === projectId && projectInfo.error && (
        <Notice variant="error">
          <p>進度摘要載入失敗，查驗單清單仍可查看。</p>
          <button onClick={() => setSummaryRetry((n) => n + 1)}>
            重新載入摘要
          </button>
        </Notice>
      )}
      {summary && (
        <section aria-label="專案進度摘要">
          <h2>進度摘要</h2>
          <p>
            待填 {summary.pending_count} 筆、進行中 {summary.in_progress_count}{' '}
            筆、已完成 {summary.completed_count} 筆。
          </p>
          <p>
            完成率{' '}
            {new Intl.NumberFormat('zh-TW', {
              style: 'percent',
              maximumFractionDigits: 1,
            }).format(summary.completion_rate)}
          </p>
        </section>
      )}
      <p className="dashboard-task-notice">
        {'顯示查驗單、狀態、地點與建議指派。' +
          '照片與查核結果不在此權限範圍。'}
      </p>
      <ListDetailLayout
        detail={
          taskId ? (
            <TaskDetail
              detail={currentDetail.task}
              onRetry={retry}
              projectName={projectName}
              state={currentDetail.state}
            />
          ) : undefined
        }
        detailTitle="查驗單明細"
        list={
          <TaskList
            activeTaskId={taskId}
            basePath={basePath}
            items={currentList.tasks}
            loadMore={() => void loadMore()}
            nextCursor={currentList.nextCursor}
            onRetry={retry}
            projectName={projectName}
            state={currentList.state}
          />
        }
        listTitle="查驗單清單"
        onBack={() => navigate(basePath)}
      />
    </section>
  )
}

function TaskList({
  activeTaskId,
  basePath,
  items,
  loadMore,
  nextCursor,
  onRetry,
  projectName,
  state,
}: {
  activeTaskId?: string
  basePath: string
  items: DashboardTask[]
  loadMore: () => void
  nextCursor: string | null
  onRetry: () => void
  projectName: string
  state: LoadState
}) {
  return (
    <section className="dashboard-task-panel">
      <header className="dashboard-task-panel-heading">
        <h2>查驗單清單</h2>
        {state === 'ready' && <span>{items.length} 項</span>}
      </header>
      {state === 'loading' && (
        <ResourceState
          message="正在載入專案查驗單。"
          state="loading"
          title="載入中"
        />
      )}
      {state === 'error' && (
        <ResourceState
          actionLabel="重新載入"
          message="查驗單清單載入失敗，請重新載入。"
          onAction={onRetry}
          state="error"
          title="無法載入查驗單"
        />
      )}
      {state === 'ready' && items.length === 0 && (
        <ResourceState
          message="此專案目前沒有可查看的查驗單。"
          state="empty"
          title="目前沒有查驗單"
        />
      )}
      {state === 'ready' && items.length > 0 && (
        <ul className="dashboard-task-list">
          {items.map((task) => {
            const status = taskStatus(task.status)
            const assignee = assigneeLabel(task)
            return (
              <li key={task.task_id}>
                <Link
                  aria-current={
                    activeTaskId === task.task_id ? 'true' : undefined
                  }
                  className="dashboard-task-row"
                  to={`${basePath}/${encodeURIComponent(task.task_id)}`}
                  state={{ projectName }}
                >
                  <span className="dashboard-task-row-title">
                    <strong>{taskLocation(task)}</strong>
                    <span>查驗單名稱：{task.name}</span>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </span>
                  <span className="dashboard-task-row-meta">
                    <span>建議指派：{assignee}</span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {state === 'ready' && nextCursor && (
        <Button
          className="dashboard-task-more"
          onClick={loadMore}
          variant="secondary"
        >
          載入更多查驗單
        </Button>
      )}
    </section>
  )
}

function TaskDetail({
  detail,
  onRetry,
  projectName,
  state,
}: {
  detail: DashboardTask | null
  onRetry: () => void
  projectName: string
  state: LoadState
}) {
  if (state === 'loading') {
    return (
      <ResourceState
        message="正在載入查驗單明細。"
        state="loading"
        title="載入中"
      />
    )
  }
  if (state === 'error' || !detail) {
    return (
      <ResourceState
        actionLabel="重新載入"
        message="查驗單明細載入失敗，請重新載入。"
        onAction={onRetry}
        state="error"
        title="無法載入查驗單明細"
      />
    )
  }
  const status = taskStatus(detail.status)
  const assignee = assigneeLabel(detail)
  return (
    <article className="dashboard-task-detail">
      <header className="dashboard-task-detail-heading">
        <div>
          <h2>{taskLocation(detail)}</h2>
          <p>{projectName}</p>
        </div>
        <Badge variant={status.variant}>{status.label}</Badge>
      </header>
      <div className="dashboard-task-facts">
        <InfoRow label="狀態" value={status.label} />
        <InfoRow label="地點" value={taskLocation(detail)} />
        <InfoRow label="查驗單名稱" value={detail.name} />
        <InfoRow label="建議指派" value={assignee} />
      </div>
      <footer className="dashboard-task-detail-footer">
        <Tag>唯讀</Tag>
        <span>此頁不提供照片與查核結果。</span>
      </footer>
    </article>
  )
}
