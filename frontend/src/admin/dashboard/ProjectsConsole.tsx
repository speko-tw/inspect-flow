import { OverduePlans } from './OverduePlans'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { CurrentUser } from '../../auth/api'
import { DataTable, EmptyState, SegmentedFilter } from '../../components'
import { PageHeader } from '../../components/PageHeader'
import { Notice } from '../../ui/Notice'
import { ProjectLifecycleBadge } from '../../projects/lifecycle'
import ProjectLifecyclePanel from '../projectHome/ProjectLifecyclePanel'
import { AssignManager } from './AssignManager'
import {
  listConsole,
  type ConsoleOptions,
  type ConsoleRow,
  type ConsoleSummary,
  type ConsoleProject,
  type ConsoleManager,
  type ConsolePerson,
} from './consoleApi'
import './ProjectsConsole.css'

const rate = (value: number) =>
  new Intl.NumberFormat('zh-TW', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(value)
const anomalies = [
  ['overdue', '逾期計畫', 'overdue_count'],
  ['stalled', '停滯任務', 'stalled_count'],
  ['undispatched', '待派出', 'undispatched_count'],
  ['no_manager', '沒有專案經理', 'no_manager_count'],
] as const

/** #1080：全站跨專案管理入口，資料按伺服器排序與分頁。 */
export default function ProjectsConsole({ user }: { user: CurrentUser }) {
  const [options, setOptions] = useState<ConsoleOptions>({
    view: 'projects',
    lifecycle: 'current',
    anomaly: '',
    sort: 'anomalies',
    q: '',
  })
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    key: string
    items: ConsoleRow[]
    summary: ConsoleSummary | null
    cursor: string | null
    error: boolean
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [noticeProject, setNoticeProject] = useState('')
  const key = JSON.stringify([user.id, options, attempt])
  const latest = useRef(key)
  useLayoutEffect(() => {
    latest.current = key
  }, [key])
  const current = result?.key === key ? result : null
  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      listConsole(options)
        .then((page) => {
          if (active)
            setResult({
              key,
              items: page.items,
              summary: page.summary,
              cursor: page.next_cursor,
              error: false,
            })
        })
        .catch(() => {
          if (active)
            setResult({
              key,
              items: [],
              summary: null,
              cursor: null,
              error: true,
            })
        })
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [key, options])
  function change(patch: Partial<ConsoleOptions>) {
    setOptions((previous) => ({ ...previous, ...patch }))
    setOpen(null)
    setNotice('')
    setMoreError(false)
  }
  function changed(projectId: string) {
    setNoticeProject(projectId)
    setNotice('已更新專案。')
    setAttempt((n) => n + 1)
  }
  async function more() {
    if (!current?.cursor || loadingMore) return
    const pendingKey = key
    setLoadingMore(true)
    setMoreError(false)
    try {
      const page = await listConsole({ ...options, cursor: current.cursor })
      if (latest.current !== pendingKey) return
      setResult({
        key,
        summary: page.summary,
        cursor: page.next_cursor,
        items: [
          ...current.items,
          ...page.items.filter(
            (row) => !current.items.some((old) => rowKey(old) === rowKey(row)),
          ),
        ],
        error: false,
      })
    } catch {
      if (latest.current === pendingKey) setMoreError(true)
    } finally {
      setLoadingMore(false)
    }
  }
  const projects = (current?.items ?? []) as ConsoleProject[]
  return (
    <section className="projects-console" aria-label="全部專案管理台">
      <PageHeader
        title="全部專案"
        description="查看所有專案的進度、異常與人員工作量。"
        action={
          <Link
            className="btn btn-primary"
            to="/projects/new"
            state={{ returnTo: '/overview' }}
          >
            新增專案
          </Link>
        }
      />
      <div className="console-toolbar">
        <SegmentedFilter
          label="檢視方式"
          value={options.view}
          onChange={(view) => change({ view, managerId: undefined, q: '' })}
          options={[
            { value: 'projects', label: '依專案' },
            { value: 'managers', label: '依專案經理' },
            { value: 'people', label: '依人員' },
          ]}
        />
        <label>
          專案狀態
          <select
            value={options.lifecycle}
            onChange={(event) => change({ lifecycle: event.target.value })}
          >
            <option value="current">使用中與已結案</option>
            <option value="ACTIVE">使用中</option>
            <option value="CLOSED">已結案</option>
            <option value="ARCHIVED">已封存</option>
            <option value="all">全部狀態</option>
          </select>
        </label>
      </div>
      {!current && (
        <Notice variant="info" autoReveal={false}>
          正在載入全部專案…
        </Notice>
      )}
      {current?.error && (
        <Notice variant="error">
          <p>無法載入全部專案，請重新載入。</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            重新載入
          </button>
        </Notice>
      )}
      {current?.summary && (
        <section aria-label="概況" className="console-overview">
          <h2>概況</h2>
          <dl className="console-metrics">
            {(
              [
                ['使用中專案', current.summary.active_project_count],
                ['完成率', rate(current.summary.completion_rate)],
                ['待開始', current.summary.pending_count],
                ['進行中', current.summary.in_progress_count],
                ['已完成', current.summary.completed_count],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div
            className="console-anomalies"
            role="group"
            aria-label="異常篩選"
          >
            {anomalies.map(([value, label, field]) => (
              <button
                key={value}
                type="button"
                aria-pressed={options.anomaly === value}
                onClick={() =>
                  change({ anomaly: options.anomaly === value ? '' : value })
                }
              >
                {options.anomaly === value ? '✓ ' : ''}
                {label} {current.summary?.[field]}
              </button>
            ))}
          </div>
          <p>統計以目前篩選的全部專案計算；異常數為件數，沒有經理為專案數。</p>
        </section>
      )}
      <div className="console-toolbar console-search">
        <label>
          搜尋{options.view === 'projects' ? '專案' : '人員'}
          <input
            type="search"
            value={options.q}
            placeholder="輸入名稱或代號"
            onChange={(event) => change({ q: event.target.value })}
          />
        </label>
        <label>
          排序
          <select
            value={options.sort}
            onChange={(event) => change({ sort: event.target.value })}
          >
            <option value="anomalies">異常優先</option>
            <option value="name">名稱</option>
          </select>
        </label>
        {options.managerId && (
          <button
            type="button"
            onClick={() => change({ view: 'managers', managerId: undefined })}
          >
            返回經理彙總
          </button>
        )}
      </div>
      {notice &&
        current &&
        !current.items.some(
          (row) => 'project_id' in row && row.project_id === noticeProject,
        ) && (
          <Notice focusResult variant="success">
            {notice}
          </Notice>
        )}
      {current && !current.error && (
        <>
          {current.items.length === 0 ? (
            <EmptyState
              kind={options.q || options.anomaly ? 'filtered' : 'empty'}
              subject="資料"
              description="目前篩選範圍沒有資料。"
              action={{
                label: '清除篩選',
                onClick: () =>
                  change({
                    anomaly: '',
                    q: '',
                    managerId: undefined,
                    lifecycle: 'current',
                  }),
              }}
            />
          ) : options.view === 'projects' ? (
            <DataTable
              label="專案進度"
              rows={projects}
              rowKey={(p) => p.project_id}
              columns={[
                {
                  key: 'name',
                  label: '專案',
                  render: (p) => (
                    <>
                      <Link
                        to={
                          p.can_open_project
                            ? `/projects/${p.project_id}`
                            : `/overview/projects/${p.project_id}/tasks`
                        }
                      >
                        {p.name}
                      </Link>
                      <span className="console-meta">{p.project_code}</span>
                      <ProjectLifecycleBadge state={p.lifecycle_state} />
                    </>
                  ),
                },
                {
                  key: 'manager',
                  label: '專案經理',
                  render: (p) =>
                    p.managers.map((m) => m.name).join('、') || '沒有專案經理',
                },
                {
                  key: 'rate',
                  label: '完成率',
                  numeric: true,
                  render: (p) => rate(p.completion_rate),
                },
                {
                  key: 'overdue',
                  label: '逾期計畫',
                  numeric: true,
                  render: (p) => p.overdue_count,
                },
                {
                  key: 'stalled',
                  label: '停滯任務',
                  numeric: true,
                  render: (p) => p.stalled_count,
                },
                {
                  key: 'draft',
                  label: '待派出',
                  numeric: true,
                  render: (p) => p.undispatched_count,
                },
                {
                  key: 'date',
                  label: '預定完工日',
                  render: (p) => p.planned_completion_date || '—',
                },
                {
                  key: 'updated',
                  label: '最後更新',
                  render: (p) =>
                    new Intl.DateTimeFormat('zh-TW').format(
                      new Date(p.updated_at),
                    ),
                },
                {
                  key: 'actions',
                  label: '操作',
                  render: (p) => (
                    <button
                      type="button"
                      aria-expanded={open === p.project_id}
                      onClick={() => {
                        setOpen(open === p.project_id ? null : p.project_id)
                        setNotice('')
                      }}
                    >
                      {open === p.project_id
                        ? '收合操作'
                        : p.manager_count === 0 &&
                            p.lifecycle_state === 'ACTIVE'
                          ? '指定專案經理'
                          : '管理專案'}
                    </button>
                  ),
                },
              ]}
              renderDetail={(p) =>
                open === p.project_id && (
                  <div className="console-detail">
                    {notice && noticeProject === p.project_id && (
                      <Notice focusResult variant="success">
                        {notice}
                      </Notice>
                    )}
                    {p.manager_count === 0 &&
                      p.lifecycle_state === 'ACTIVE' && (
                        <AssignManager
                          projectId={p.project_id}
                          onChanged={() => changed(p.project_id)}
                        />
                      )}
                    {p.lifecycle_state !== 'ARCHIVED' && (
                      <OverduePlans
                        key={`${p.project_id}:${attempt}`}
                        projectId={p.project_id}
                      />
                    )}
                    <ProjectLifecyclePanel
                      key={p.project_id}
                      projectId={p.project_id}
                      state={p.lifecycle_state}
                      taskListPath={
                        p.can_open_project
                          ? undefined
                          : `/overview/projects/${p.project_id}/tasks`
                      }
                      onChanged={() => changed(p.project_id)}
                    />
                  </div>
                )
              }
            />
          ) : options.view === 'managers' ? (
            <DataTable
              label="專案經理彙總"
              rows={current.items as ConsoleManager[]}
              rowKey={(p) => p.manager_id}
              columns={[
                { key: 'name', label: '專案經理', render: (p) => p.name },
                {
                  key: 'projects',
                  label: '負責專案',
                  numeric: true,
                  render: (p) => p.project_count,
                },
                {
                  key: 'rate',
                  label: '彙總完成率',
                  numeric: true,
                  render: (p) => rate(p.completion_rate),
                },
                {
                  key: 'overdue',
                  label: '逾期計畫',
                  numeric: true,
                  render: (p) => p.overdue_count,
                },
                {
                  key: 'stalled',
                  label: '停滯任務',
                  numeric: true,
                  render: (p) => p.stalled_count,
                },
                {
                  key: 'draft',
                  label: '待派出',
                  numeric: true,
                  render: (p) => p.undispatched_count,
                },
                {
                  key: 'open',
                  label: '操作',
                  render: (p) => (
                    <button
                      type="button"
                      onClick={() =>
                        change({
                          view: 'projects',
                          managerId: p.manager_id,
                          q: '',
                        })
                      }
                    >
                      查看負責專案
                    </button>
                  ),
                },
              ]}
            />
          ) : (
            <DataTable
              label="人員工作量"
              rows={current.items as ConsolePerson[]}
              rowKey={(p) => p.user_id}
              columns={[
                {
                  key: 'name',
                  label: '人員',
                  render: (p) => (
                    <>
                      {p.name}
                      <span className="console-meta">{p.username}</span>
                    </>
                  ),
                },
                {
                  key: 'pending',
                  label: '待開始',
                  numeric: true,
                  render: (p) => p.assigned_pending_count,
                },
                {
                  key: 'progress',
                  label: '進行中',
                  numeric: true,
                  render: (p) => p.assigned_in_progress_count,
                },
                {
                  key: 'started',
                  label: '實際進行',
                  numeric: true,
                  render: (p) => p.started_in_progress_count,
                },
                {
                  key: 'completed',
                  label: '累計完成',
                  numeric: true,
                  render: (p) => p.completed_by_count,
                },
                {
                  key: 'overdue',
                  label: '逾期任務',
                  numeric: true,
                  render: (p) => p.overdue_count,
                },
                {
                  key: 'recent',
                  label: '近 30 天完成',
                  numeric: true,
                  render: (p) => p.recent_completed_count,
                },
                {
                  key: 'stalled',
                  label: '停滯任務',
                  numeric: true,
                  render: (p) => p.stalled_count,
                },
              ]}
            />
          )}
          {options.view === 'managers' && (
            <p>多位經理共同負責的專案會分別計入，群組數字不能加總。</p>
          )}
          {options.view === 'people' && (
            <p>
              待開始與進行中依建議指派人，實際進行依開始者，累計完成依完成者；同件任務可能重複計入，不能加總。
            </p>
          )}
          {moreError && (
            <Notice variant="error">
              後續資料載入失敗，可按載入更多重試。
            </Notice>
          )}
          {current.cursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void more()}
            >
              {loadingMore ? '正在載入…' : '載入更多'}
            </button>
          )}
        </>
      )}
      <Notice variant="info" autoReveal={false}>
        <p>
          跨專案管理權只提供數字、異常及任務清單；照片、查核結果與報告仍須專案內容權限。
        </p>
        <p>
          停滯指派出七天未開始，或開始七天未完成。待派出包含草稿任務及尚無任務的查核計畫。已結案仍計入工作量與逾期，已封存預設不列入。
        </p>
      </Notice>
    </section>
  )
}

function rowKey(row: ConsoleRow) {
  return 'project_id' in row
    ? row.project_id
    : 'manager_id' in row
      ? row.manager_id
      : row.user_id
}
