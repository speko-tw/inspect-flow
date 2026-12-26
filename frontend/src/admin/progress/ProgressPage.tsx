import { Notice } from '../../ui/Notice'
import { SuggestedAssignee } from '../../ui/SuggestedAssignee'
// IP-R18 定義清單篩選、排序與游標；
// IP-R19 定義只讀任務詳情。
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { onSignedOut } from '../../auth/sessionMemory'
import RouteNotFound from '../../RouteNotFound'
import { isForbidden, isNotFound } from '../../http'
import { SegmentedFilter } from '../../components/SegmentedFilter'
import { StatusBadge } from '../../ui/Badge'
import { planningClient, type InspectionTask } from '../planning/api'
import { getWorkflowSummary, type WorkflowSummary } from '../projectHome/api'
import { listProgressTasks, type ProgressFilter } from './api'
import ProjectDeniedPage from '../projectHome/ProjectDeniedPage'

interface ListState {
  items: InspectionTask[]
  nextCursor: string | null
  pages: number
  scrollY: number
}

// ADM-R44：返回後沿用已載入頁及位置；依帳號隔離。
const listMemory = new Map<string, ListState>()
const detailReturnKeys = new Set<string>()

function clearProgressMemory(): void {
  listMemory.clear()
  detailReturnKeys.clear()
}

onSignedOut(clearProgressMemory)

/** 清除進度清單記憶，供登出與測試隔離使用。 */
export function resetProgressListMemory(): void {
  clearProgressMemory()
}

const FILTERS: Array<{ id: ProgressFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'DRAFT', label: '草稿' },
  { id: 'PENDING', label: '待開始' },
  { id: 'IN_PROGRESS', label: '進行中' },
  { id: 'COMPLETED', label: '已完成' },
  { id: 'CANCELLED', label: '已取消' },
  { id: 'reinspection', label: '待重查' },
]

function currentFilter(
  search: string,
  canViewDrafts: boolean,
): ProgressFilter {
  const value = new URLSearchParams(search).get('status')
  if (value === 'DRAFT') return canViewDrafts ? 'DRAFT' : 'all'
  return FILTERS.find(({ id }) => id === value)?.id ?? 'all'
}

/** 使用已保存 Task 名稱作清單與詳情標題。 */
export function progressTaskTitle(task: InspectionTask): string {
  return task.name
}

function taskLocation(task: InspectionTask): string {
  return (
    [task.zone?.name, task.location_text].filter(Boolean).join('／') ||
    '未填地點'
  )
}

function needsReinspection(task: InspectionTask): boolean {
  // IP-R18 與 IP-R30 的待重查口徑相同；
  // 排除封存與已完成任務。
  return (
    !task.plan.archived &&
    (task.status === 'PENDING' || task.status === 'IN_PROGRESS') &&
    task.items.some((item) => item.needs_reinspection)
  )
}

function displayTime(value: string | null): string {
  if (!value) return '尚未派出'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-TW', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(date)
}

function filterCount(
  summary: WorkflowSummary | null,
  filter: ProgressFilter,
): number | null {
  if (!summary?.task_counts_visible) return null
  if (filter === 'reinspection') {
    return summary.pending_reinspection_task_count
  }
  if (filter !== 'all') return summary.task_counts[filter]
  return Object.values(summary.task_counts).reduce(
    (total, count) => total + count,
    0,
  )
}

/** 依 ADM-R43、ADM-R44 呈現唯讀進度與任務詳情。 */
export default function ProgressPage({
  viewerPermissions,
}: {
  viewerPermissions: string[]
}) {
  const { projectId = '', sheetId: taskId } = useParams()
  const location = useLocation()
  // IP-R09：DRAFT 只對同專案工程師以上與 Admin 可見。
  const canViewDrafts = viewerPermissions.includes('inspection_task.dispatch')
  const filter = currentFilter(location.search, canViewDrafts)
  if (taskId) {
    return (
      <ProgressDetail
        key={taskId}
        taskId={taskId}
        projectId={projectId}
        filter={filter}
        canViewPlanning={viewerPermissions.includes('inspection_plan.read')}
      />
    )
  }
  return (
    <ProgressList
      projectId={projectId}
      filter={filter}
      canViewDrafts={canViewDrafts}
      canViewPlanning={viewerPermissions.includes('inspection_plan.read')}
    />
  )
}

function ProgressList({
  projectId,
  filter,
  canViewDrafts,
  canViewPlanning,
}: {
  projectId: string
  filter: ProgressFilter
  canViewDrafts: boolean
  canViewPlanning: boolean
}) {
  const { user } = useCurrentUser()
  const navigate = useNavigate()
  const key = `${user.id}:${projectId}:${filter}`
  // ADM-R44：從詳情返回時，第一次繪製就放回已載入的卡片，頁面夠高
  // 才捲得到原位置。這裡只讀不清除標記，StrictMode 重複執行才會一致。
  const [returned] = useState(() => {
    const value = detailReturnKeys.has(key) ? listMemory.get(key) : undefined
    return value ? { key, value } : null
  })
  const pendingRestore = useRef(returned)
  const [listEntry, setListEntry] = useState<{
    key: string
    value: ListState
  } | null>(returned)
  const [loadedKey, setLoadedKey] = useState(returned?.key ?? '')
  const [errorEntry, setErrorEntry] = useState<{
    key: string
    value: 'forbidden' | 'other'
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [summary, setSummary] = useState<WorkflowSummary | null>(null)
  const [summaryError, setSummaryError] = useState(false)
  const [summaryRetry, setSummaryRetry] = useState(0)
  const [summaryRetryProject, setSummaryRetryProject] = useState('')
  const summaryManualPending = useRef('')
  const [listRetryKey, setListRetryKey] = useState('')
  const [listAttempt, setListAttempt] = useState(0)
  const [feedbackKey, setFeedbackKey] = useState(key)
  if (feedbackKey !== key) {
    setFeedbackKey(key)
    setListRetryKey('')
  }
  const state = listEntry?.key === key ? listEntry.value : null
  const error = errorEntry?.key === key ? errorEntry.value : null
  const loading = loadedKey !== key || loadingMore
  const base = `/projects/${projectId}`

  useEffect(() => {
    setSummaryRetryProject(
      summaryManualPending.current === projectId ? projectId : '',
    )
    summaryManualPending.current = ''
    let active = true
    getWorkflowSummary(projectId)
      .then((value) => {
        if (active) {
          setSummary(value)
          setSummaryError(false)
        }
      })
      .catch(() => {
        if (active) {
          setSummary(null)
          setSummaryError(true)
        }
      })
    return () => {
      active = false
    }
  }, [projectId, summaryRetry])

  useEffect(() => {
    // 路由或篩選觸發的重讀，不能繼承上次手動載入更多的身分。
    detailReturnKeys.delete(key)
    const saved = pendingRestore.current
    if (saved?.key === key) {
      // 換頁時 App 會先捲到頂端，下一個影格再還原才不會被蓋掉。
      const frame = requestAnimationFrame(() =>
        window.scrollTo(0, saved.value.scrollY),
      )
      return () => cancelAnimationFrame(frame)
    }
    // 換過篩選就不再還原；切回來要重新讀取。
    pendingRestore.current = null
    listMemory.delete(key)
    let active = true
    listProgressTasks(projectId, filter)
      .then((page) => {
        if (!active) return
        const next = {
          items: page.items,
          nextCursor: page.next_cursor,
          pages: 1,
          scrollY: 0,
        }
        setListRetryKey('')
        listMemory.set(key, next)
        setListEntry({ key, value: next })
        setErrorEntry(null)
      })
      .catch((cause: unknown) => {
        if (active) {
          setListRetryKey('')
          setErrorEntry({
            key,
            value: isForbidden(cause) ? 'forbidden' : 'other',
          })
        }
      })
      .finally(() => {
        if (active) setLoadedKey(key)
      })
    return () => {
      active = false
    }
  }, [filter, key, projectId])

  function loadMore() {
    if (!state?.nextCursor || loading) return
    setListRetryKey(key)
    setListAttempt((value) => value + 1)
    setLoadingMore(true)
    setErrorEntry(null)
    listProgressTasks(projectId, filter, state.nextCursor)
      .then((page) => {
        const seen = new Set(state.items.map((task) => task.id))
        const next = {
          items: [
            ...state.items,
            ...page.items.filter((task) => !seen.has(task.id)),
          ],
          nextCursor: page.next_cursor,
          pages: state.pages + 1,
          scrollY: window.scrollY,
        }
        listMemory.set(key, next)
        setListEntry({ key, value: next })
      })
      .catch(() => setErrorEntry({ key, value: 'other' }))
      .finally(() => setLoadingMore(false))
  }

  if (error === 'forbidden') return <ProjectDeniedPage headingLevel={2} />
  return (
    <section
      aria-labelledby="project-section-heading"
      className="progress-page"
    >
      <h2 id="project-section-heading">進度</h2>
      {/* UDS-R34：篩選不是頁籤；與「我的任務」同一套切換按鈕。 */}
      <SegmentedFilter
        label="任務狀態"
        value={filter}
        options={FILTERS.filter(
          ({ id }) => id !== 'DRAFT' || canViewDrafts,
        ).map(({ id, label }) => ({
          value: id,
          label,
          count: filterCount(summary, id) ?? undefined,
        }))}
        onChange={(id) =>
          navigate(`${base}/sheets${id === 'all' ? '' : `?status=${id}`}`, {
            replace: true,
          })
        }
      />
      {summaryError && (
        <Notice
          variant="error"
          autoReveal={summaryRetryProject === projectId}
          requestKey={summaryRetry}
        >
          無法載入任務數字。
          <button
            type="button"
            onClick={() => {
              setSummaryError(false)
              summaryManualPending.current = projectId
              setSummaryRetry((n) => n + 1)
            }}
          >
            重新載入數字
          </button>
        </Notice>
      )}
      {loading && !state && <p role="status">載入任務中…</p>}
      {state?.items.length === 0 && (
        <p>
          {filter === 'all'
            ? '還沒有查核任務，請到查核計畫新增。'
            : '這個狀態目前沒有任務。'}{' '}
          {filter === 'all' && canViewPlanning && (
            <Link to={`${base}/sheets/planning`}>前往查核計畫</Link>
          )}
        </p>
      )}
      {state && state.items.length > 0 && (
        <ul className="progress-cards" key={filter}>
          {state.items.map((task) => (
            <li key={task.id}>
              <Link
                to={`${base}/sheets/${task.id}${
                  filter === 'all' ? '' : `?status=${filter}`
                }`}
                className="progress-card"
                onClick={(event) => {
                  if (
                    event.defaultPrevented ||
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return
                  const saved = listMemory.get(key)
                  if (saved) {
                    listMemory.set(key, {
                      ...saved,
                      scrollY: window.scrollY,
                    })
                  }
                  detailReturnKeys.add(key)
                }}
              >
                <strong>{progressTaskTitle(task)}</strong>
                <StatusBadge status={task.status} />
                <span>{taskLocation(task)}</span>
                <span>
                  建議指派：
                  <SuggestedAssignee
                    person={task.assignee}
                    status={task.status}
                    archived={task.plan.archived}
                    unassignedLabel="未指派"
                  />
                </span>
                <span>計畫：{task.plan.name}</span>
                {needsReinspection(task) && (
                  <span className="badge">待重查</span>
                )}
                {task.plan.archived && <span>計畫已封存</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {error === 'other' && (
        <Notice
          variant="error"
          autoReveal={listRetryKey === key}
          requestKey={listAttempt}
        >
          無法載入任務。
          <button
            type="button"
            onClick={() => {
              setListRetryKey(key)
              setListAttempt((value) => value + 1)
              if (state?.nextCursor) loadMore()
              else {
                listMemory.delete(key)
                setLoadedKey('')
                setErrorEntry(null)
                listProgressTasks(projectId, filter)
                  .then((page) => {
                    const next = {
                      items: page.items,
                      nextCursor: page.next_cursor,
                      pages: 1,
                      scrollY: 0,
                    }
                    listMemory.set(key, next)
                    setListEntry({ key, value: next })
                    setErrorEntry(null)
                  })
                  .catch(() => setErrorEntry({ key, value: 'other' }))
                  .finally(() => setLoadedKey(key))
              }
            }}
          >
            重新載入
          </button>
        </Notice>
      )}
      {state?.nextCursor && (
        <button type="button" onClick={loadMore} disabled={loading}>
          載入更多
        </button>
      )}
    </section>
  )
}

function ProgressDetail({
  taskId,
  projectId,
  filter,
  canViewPlanning,
}: {
  taskId: string
  projectId: string
  filter: ProgressFilter
  canViewPlanning: boolean
}) {
  const [task, setTask] = useState<InspectionTask | null>(null)
  const [error, setError] = useState<'missing' | 'forbidden' | 'other' | null>(
    null,
  )
  const [retry, setRetry] = useState(0)
  const [detailRetryKey, setDetailRetryKey] = useState('')
  const detailManualPending = useRef('')
  const base = `/projects/${projectId}`
  const back = `${base}/sheets${filter === 'all' ? '' : `?status=${filter}`}`
  const { user } = useCurrentUser()
  const key = `${user.id}:${projectId}:${filter}`
  const leaving = useRef(false)
  useEffect(() => {
    leaving.current = false
    return () => {
      // 返回清單時 effect 會先消耗標記；
      // 離開詳情則清除殘留。StrictMode 會先模擬一次卸載，
      // 那時還在詳情，不能清掉剛從清單帶來的標記。
      leaving.current = true
      queueMicrotask(() => {
        if (leaving.current) detailReturnKeys.delete(key)
      })
    }
  }, [key])
  useEffect(() => {
    setDetailRetryKey(
      detailManualPending.current === `${projectId}:${taskId}`
        ? `${projectId}:${taskId}`
        : '',
    )
    detailManualPending.current = ''
    let active = true
    planningClient
      .getTask(taskId)
      .then((value) => {
        if (!active) return
        if (value.project_id !== projectId) setError('missing')
        else setTask(value)
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            isNotFound(cause)
              ? 'missing'
              : isForbidden(cause)
                ? 'forbidden'
                : 'other',
          )
      })
    return () => {
      active = false
    }
  }, [projectId, retry, taskId])

  if (error === 'missing')
    return (
      <RouteNotFound
        headingLevel={2}
        title="找不到這筆任務"
        message="網址可能輸入錯誤，或這筆任務已不存在。"
      />
    )
  if (error === 'forbidden') return <ProjectDeniedPage headingLevel={2} />
  return (
    <section
      aria-labelledby="project-section-heading"
      className="progress-page"
    >
      <Link to={back}>返回進度</Link>
      <h2 id="project-section-heading">任務詳情</h2>
      {error === 'other' && (
        <Notice
          variant="error"
          autoReveal={detailRetryKey === `${projectId}:${taskId}`}
          requestKey={retry}
        >
          無法載入任務詳情。
          <button
            type="button"
            onClick={() => {
              setError(null)
              detailManualPending.current = `${projectId}:${taskId}`
              setRetry((n) => n + 1)
            }}
          >
            重新載入
          </button>
        </Notice>
      )}
      {!task && !error && <p role="status">載入任務中…</p>}
      {task && (
        <>
          <h3>{progressTaskTitle(task)}</h3>
          <dl className="progress-detail">
            <dt>狀態</dt>
            <dd>
              <StatusBadge status={task.status} />
            </dd>
            <dt>計畫</dt>
            <dd>
              {task.plan.name}
              {task.plan.archived && '（計畫已封存）'}
            </dd>
            <dt>地點</dt>
            <dd>{taskLocation(task)}</dd>
            <dt>建議指派</dt>
            <dd>
              <SuggestedAssignee
                person={task.assignee}
                status={task.status}
                archived={task.plan.archived}
                unassignedLabel="未指派"
              />
            </dd>
            <dt>實際開始者</dt>
            <dd>
              {task.started_by_user?.name_zh ? (
                <>
                  {task.started_by_user.name_zh}
                  {task.started_by_user.name_source ===
                    'pre_deletion_last_known_name' && (
                    <small> （刪除前最後可得姓名，非開始當時快照）</small>
                  )}
                  {task.started_by_user.name_source !== 'event_time' &&
                    task.started_by_user.name_source !==
                      'pre_deletion_last_known_name' && (
                      <small>（姓名來源未註記）</small>
                    )}
                </>
              ) : task.started_by_user || task.started_by ? (
                '姓名未留存'
              ) : (
                '尚未開始'
              )}
            </dd>
            <dt>實際完成者</dt>
            <dd>
              {task.completed_by_user?.name_zh ? (
                <>
                  {task.completed_by_user.name_zh}
                  {task.completed_by_user.name_source ===
                    'pre_deletion_last_known_name' && (
                    <small> （刪除前最後可得姓名，非完成當時快照）</small>
                  )}
                  {task.completed_by_user.name_source !== 'event_time' &&
                    task.completed_by_user.name_source !==
                      'pre_deletion_last_known_name' && (
                      <small>（姓名來源未註記）</small>
                    )}
                </>
              ) : task.completed_by_user || task.completed_by ? (
                '姓名未留存'
              ) : (
                '尚未完成'
              )}
            </dd>
            <dt>派出時間</dt>
            <dd>{displayTime(task.dispatched_at)}</dd>
          </dl>
          <h3>查核項目</h3>
          <ul>
            {task.items.map((item) => (
              <li key={item.id}>
                {item.current_snapshot?.title ?? '未命名項目'}
                {item.needs_reinspection && '（待重查）'}
              </li>
            ))}
          </ul>
          {canViewPlanning && (
            <Link to={`${base}/sheets/planning`}>前往查核計畫</Link>
          )}
        </>
      )}
    </section>
  )
}
