import { OverduePlans } from './OverduePlans'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { CurrentUser } from '../../auth/api'
import { DataTable, EmptyState, SegmentedFilter } from '../../components'
import { PageHeader } from '../../components/PageHeader'
import { Notice } from '../../ui/Notice'
import { ProjectLifecycleBadge } from '../../projects/lifecycle'
import ProjectLifecyclePanel, {
  type ProjectLifecycleChange,
} from '../projectHome/ProjectLifecyclePanel'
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
import { consoleOptions, consoleParams } from './consoleState'
import './ProjectsConsole.css'

const rate = (value: number) =>
  new Intl.NumberFormat('zh-TW', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(value)
/** 停止輸入這麼久且不在組字，才把搜尋文字寫進網址。 */
const SEARCH_PAUSE_MS = 300
/** SQLite 與 PostgreSQL 的識別字格式不同（有無連字號、大小寫），比較時先正規化。 */
const sameId = (a: string, b: string) =>
  a.replaceAll('-', '').toLowerCase() === b.replaceAll('-', '').toLowerCase()
const anomalies = [
  ['overdue', '逾期查驗單', 'overdue_count'],
  ['stalled', '停滯的查驗單', 'stalled_count'],
  ['undispatched', '待派出', 'undispatched_count'],
  ['no_manager', '沒有專案經理', 'no_manager_count'],
] as const

/** #1080：全站跨專案管理入口，資料按伺服器排序與分頁。 */
export default function ProjectsConsole({ user }: { user: CurrentUser }) {
  const [params, setParams] = useSearchParams()
  const options = useMemo(() => consoleOptions(params), [params])
  const loadedPages = useRef(1)
  // 搜尋框用元件內的即時值；網址只在停止輸入且不在組字時才更新，
  // 否則每個字都等路由回寫，輸入法的組字會被還原的舊值打斷。
  const [text, setText] = useState(options.q)
  // 寫網址一律讀最新值：計時器與各控制項都在輸入或點擊之後才執行，
  // 若用建立當時的閉包，會拿舊條件蓋掉剛選的篩選。
  const textRef = useRef(options.q)
  const composingRef = useRef(false)
  const optionsRef = useRef(options)
  const timerRef = useRef<number | undefined>(undefined)
  // 已寫進網址、但路由還沒回報的值；網址回報這些值時不覆蓋輸入框。
  const [written, setWritten] = useState<string[]>([])
  const [seenQ, setSeenQ] = useState(options.q)
  if (options.q !== seenQ) {
    // 網址的 q 變了：自己寫的就消耗掉，其餘（返回、重整、外部連結）同步回輸入框。
    setSeenQ(options.q)
    const index = written.indexOf(options.q)
    if (index >= 0) setWritten(written.slice(index + 1))
    else setText(options.q)
  }
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    key: string
    items: ConsoleRow[]
    summary: ConsoleSummary | null
    cursor: string | null
    error: boolean
    filteredCount: number
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState(false)
  const [pickedManager, setPickedManager] = useState<{
    id: string
    name: string
  } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [noticeProject, setNoticeProject] = useState('')
  const [noticeVariant, setNoticeVariant] = useState<'success' | 'info'>(
    'success',
  )
  const key = JSON.stringify([user.id, options, attempt])
  const latest = useRef(key)
  useLayoutEffect(() => {
    latest.current = key
  }, [key])
  const current = result?.key === key ? result : null
  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      async function reload() {
        try {
          const first = await listConsole(options)
          const items = [...first.items]
          let cursor = first.next_cursor
          for (let n = 1; n < loadedPages.current && cursor; n++) {
            const page = await listConsole({ ...options, cursor })
            items.push(...page.items)
            cursor = page.next_cursor
          }
          if (active)
            setResult({
              key,
              items,
              summary: first.summary,
              cursor,
              error: false,
              filteredCount:
                first.filtered_project_count ?? first.summary.project_count,
            })
        } catch {
          if (active)
            setResult({
              key,
              items: [],
              summary: null,
              cursor: null,
              error: true,
              filteredCount: 0,
            })
        }
      }
      void reload()
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [key, options])
  useLayoutEffect(() => {
    optionsRef.current = options
  }, [options])
  useLayoutEffect(() => {
    textRef.current = text
  }, [text])
  useEffect(() => () => window.clearTimeout(timerRef.current), [])
  /**
   * 所有條件變更的唯一寫入點：以最新條件加搜尋框目前文字一次寫入，
   * 並取消等待中的計時。組字尚未結束時沿用網址上的搜尋字。
   */
  function commit(patch: Partial<ConsoleOptions>) {
    window.clearTimeout(timerRef.current)
    const latest = optionsRef.current
    const q = patch.q ?? (composingRef.current ? latest.q : textRef.current)
    const next = { ...latest, ...patch, q }
    // 封存專案沒有異常件數，帶著晶片切過去一定是空清單。
    if (next.lifecycle === 'ARCHIVED') next.anomaly = ''
    if (patch.q !== undefined) {
      textRef.current = patch.q
      setText(patch.q)
    }
    if (q !== latest.q) setWritten((list) => [...list, q])
    optionsRef.current = next
    setParams(consoleParams(next), { replace: true })
    loadedPages.current = 1
    setOpen(null)
    setNotice('')
    setMoreError(false)
  }
  const change = commit
  /** 停止輸入且不在組字時，才把搜尋字寫進網址。 */
  function scheduleSearchWrite() {
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      if (composingRef.current) return
      if (textRef.current !== optionsRef.current.q) commit({})
    }, SEARCH_PAUSE_MS)
  }
  function changed(project: ConsoleProject, event: ProjectLifecycleChange) {
    setNoticeProject(project.project_id)
    setNoticeVariant(event.kind === 'stale' ? 'info' : 'success')
    const suffix =
      event.kind === 'changed' && event.state === 'ARCHIVED'
        ? ' 可在專案狀態選「已封存」查看。'
        : ''
    setNotice(`「${project.name}」${event.message}${suffix}`)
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
      loadedPages.current += 1
      setResult({
        key,
        filteredCount: page.filtered_project_count ?? current.filteredCount,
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
  const overview =
    current?.summary ??
    (result?.key.startsWith(`["${user.id}"`) ? result.summary : null)
  // 網址只存經理識別碼；名稱優先取自已載入的專案資料，
  // 其次是剛按下的那一列，不依賴可被改寫的網址文字。
  const managerLabel =
    options.managerId === 'none'
      ? '沒有專案經理'
      : (projects
          .flatMap((p) => p.managers ?? [])
          .find(
            (m) =>
              options.managerId !== undefined &&
              sameId(m.user_id, options.managerId),
          )?.name ??
        (pickedManager && sameId(pickedManager.id, options.managerId ?? '')
          ? pickedManager.name
          : '所選經理'))
  // 搜尋字還沒寫進網址就離開（開專案、新增專案）時，返回來源也要帶著。
  const pendingSearch = consoleParams({ ...options, q: text }).toString()
  const returnState = {
    returnTo: '/overview',
    consoleSearch: pendingSearch ? `?${pendingSearch}` : '',
  }
  return (
    <section className="projects-console" aria-label="全部專案管理台">
      <PageHeader
        title="全部專案"
        description="查看所有專案的進度、異常與人員工作量。"
        action={
          <Link
            className="btn btn-primary"
            to="/projects/new"
            state={returnState}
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
            <option value="current">進行中與已結案</option>
            <option value="ACTIVE">進行中</option>
            <option value="CLOSED">已結案</option>
            <option value="ARCHIVED">已封存</option>
            <option value="all">全部狀態</option>
          </select>
        </label>
      </div>
      {current?.error && (
        <Notice variant="error">
          <p>無法載入全部專案，請重新載入。</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            重新載入
          </button>
        </Notice>
      )}
      <section
        aria-label="概況"
        aria-busy={!current}
        className="console-overview"
      >
        <h2>概況</h2>
        {!current && (
          <span className="console-loading" aria-hidden="true">
            數字更新中…
          </span>
        )}
        {options.lifecycle === 'ARCHIVED' ? (
          <p>已封存的專案不列入統計</p>
        ) : (
          <>
            <dl className="console-metrics">
              {(
                [
                  ['進行中專案', overview?.active_project_count ?? '—'],
                  ['完成率', overview ? rate(overview.completion_rate) : '—'],
                  ['待開始', overview?.pending_count ?? '—'],
                  ['進行中', overview?.in_progress_count ?? '—'],
                  ['已完成', overview?.completed_count ?? '—'],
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
                  className={
                    overview?.[field]
                      ? value === 'undispatched'
                        ? 'console-count'
                        : 'console-alert'
                      : 'console-zero'
                  }
                  onClick={() =>
                    change({ anomaly: options.anomaly === value ? '' : value })
                  }
                >
                  {options.anomaly === value ? '✓ ' : ''}
                  {label} {overview?.[field] ?? '—'}
                </button>
              ))}
            </div>
            <p>
              按上面的異常按鈕，只會篩選下面的清單，概況數字不變。「沒有專案經理」算的是進行中的專案，其他算的是件數。
            </p>
            {options.lifecycle === 'all' && <p>概況不含已封存</p>}
          </>
        )}
      </section>
      <div className="console-toolbar console-search">
        <label>
          搜尋{options.view === 'projects' ? '專案' : '人員'}
          <input
            type="search"
            value={text}
            placeholder={
              options.view === 'projects' ? '輸入名稱或代號' : '輸入姓名或帳號'
            }
            onChange={(event) => {
              // 瀏覽器明確回報不在組字（例如組字被失焦中斷、沒有
              // compositionend）時，不能一直當成組字中。
              const native = event.nativeEvent as { isComposing?: boolean }
              if (native.isComposing === false) composingRef.current = false
              textRef.current = event.target.value
              setText(event.target.value)
              scheduleSearchWrite()
            }}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onBlur={() => {
              // 失焦時瀏覽器會確認組字內容。
              if (composingRef.current) {
                composingRef.current = false
                scheduleSearchWrite()
              }
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false
              textRef.current = event.currentTarget.value
              setText(event.currentTarget.value)
              scheduleSearchWrite()
            }}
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
            onClick={() =>
              change({
                view: 'managers',
                managerId: undefined,
              })
            }
          >
            返回經理彙總
          </button>
        )}
      </div>
      {options.managerId && (
        <p>
          目前只看：
          {managerLabel}
          負責的專案
        </p>
      )}
      {current && !current.error && (
        <p>已篩選 {current.filteredCount} 個專案</p>
      )}
      {notice &&
        (!current ||
          !current.items.some(
            (row) => 'project_id' in row && row.project_id === noticeProject,
          ) ||
          open !== noticeProject) && (
          <Notice focusResult variant={noticeVariant}>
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
                        state={returnState}
                        to={
                          p.can_open_project
                            ? `/projects/${p.project_id}`
                            : `/overview/projects/${p.project_id}/sheets`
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
                    p.managers.length ? (
                      p.managers.map((m) => m.name).join('、')
                    ) : (
                      <>
                        <strong
                          className={
                            p.lifecycle_state === 'ACTIVE'
                              ? 'console-alert-text'
                              : ''
                          }
                        >
                          沒有專案經理
                        </strong>
                        <span className="console-meta">
                          啟用成員 {p.member_count} 人
                        </span>
                      </>
                    ),
                },
                {
                  key: 'rate',
                  label: '完成率',
                  numeric: true,
                  render: (p) => (
                    <CompletionRate
                      completed={p.completed_count}
                      total={p.completion_denominator_count}
                      value={p.completion_rate}
                    />
                  ),
                },
                {
                  key: 'overdue',
                  label: '逾期查驗單',
                  numeric: true,
                  render: (p) => (
                    <span
                      className={
                        p.overdue_count > 0 ? 'console-alert-text' : undefined
                      }
                    >
                      {p.overdue_count}
                    </span>
                  ),
                },
                {
                  key: 'stalled',
                  label: '停滯的查驗單',
                  numeric: true,
                  render: (p) => (
                    <span
                      className={
                        p.stalled_count > 0 ? 'console-alert-text' : undefined
                      }
                    >
                      {p.stalled_count}
                    </span>
                  ),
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
                  className: 'console-nowrap',
                  render: (p) =>
                    p.planned_completion_date ? (
                      date(p.planned_completion_date)
                    ) : (
                      <span className="console-empty">—</span>
                    ),
                },
                {
                  key: 'updated',
                  label: projects.some((p) => p.last_activity_at)
                    ? '最後動靜'
                    : '資料更新',
                  className: 'console-nowrap',
                  render: (p) => (
                    <>
                      {!p.last_activity_at &&
                      projects.some((r) => r.last_activity_at)
                        ? '資料更新：'
                        : ''}
                      {date(p.last_activity_at || p.updated_at)}
                    </>
                  ),
                },
                {
                  key: 'actions',
                  label: '操作',
                  className: 'console-nowrap',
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
                      <Notice focusResult variant={noticeVariant}>
                        {notice}
                      </Notice>
                    )}
                    {p.manager_count === 0 &&
                      p.lifecycle_state === 'ACTIVE' && (
                        <AssignManager
                          projectId={p.project_id}
                          user={user}
                          onChanged={() =>
                            changed(p, {
                              kind: 'changed',
                              state: p.lifecycle_state,
                              message: '已指定專案經理。',
                            })
                          }
                        />
                      )}
                    {p.lifecycle_state !== 'ARCHIVED' && (
                      <OverduePlans
                        key={`${p.project_id}:${attempt}`}
                        projectId={p.project_id}
                        canOpen={p.can_open_project}
                      />
                    )}
                    <ProjectLifecyclePanel
                      key={p.project_id}
                      projectId={p.project_id}
                      state={p.lifecycle_state}
                      taskListPath={
                        p.can_open_project
                          ? undefined
                          : `/overview/projects/${p.project_id}/sheets`
                      }
                      onChanged={(event) => changed(p, event)}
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
                  render: (p) => (
                    <CompletionRate
                      completed={p.completed_count}
                      total={p.completion_denominator_count}
                      value={p.completion_rate}
                    />
                  ),
                },
                {
                  key: 'overdue',
                  label: '逾期查驗單',
                  numeric: true,
                  render: (p) => (
                    <span
                      className={
                        p.overdue_count > 0 ? 'console-alert-text' : undefined
                      }
                    >
                      {p.overdue_count}
                    </span>
                  ),
                },
                {
                  key: 'stalled',
                  label: '停滯的查驗單',
                  numeric: true,
                  render: (p) => (
                    <span
                      className={
                        p.stalled_count > 0 ? 'console-alert-text' : undefined
                      }
                    >
                      {p.stalled_count}
                    </span>
                  ),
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
                      onClick={() => {
                        change({
                          view: 'projects',
                          managerId: p.manager_id,
                          q: '',
                        })
                        setPickedManager({ id: p.manager_id, name: p.name })
                      }}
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
                  label: '逾期查驗單',
                  numeric: true,
                  render: (p) => (
                    <span
                      className={
                        p.overdue_count > 0 ? 'console-alert-text' : undefined
                      }
                    >
                      {p.overdue_count}
                    </span>
                  ),
                },
                {
                  key: 'recent',
                  label: '近 30 天完成',
                  numeric: true,
                  render: (p) => p.recent_completed_count,
                },
                {
                  key: 'stalled',
                  label: '停滯的查驗單',
                  numeric: true,
                  render: (p) => (
                    <span
                      className={
                        p.stalled_count > 0 ? 'console-alert-text' : undefined
                      }
                    >
                      {p.stalled_count}
                    </span>
                  ),
                },
              ]}
            />
          )}
          {options.view === 'managers' && (
            <p>多位經理共同負責的專案會分別計入，群組數字不能加總。</p>
          )}
          {options.view === 'people' && (
            <p>
              待開始與進行中依建議指派人，實際進行依開始者，累計完成依完成者；同件查驗單可能重複計入，不能加總。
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
      <details className="console-help">
        <summary>數字怎麼算</summary>
        <p>
          跨專案管理權只提供數字、異常及查驗單清單；照片、查核結果與報告仍須專案內容權限。
        </p>
        <p>
          停滯指派出七天未開始，或開始七天未完成。待派出只計草稿查驗單。已結案仍計入工作量與逾期，已封存預設不列入。
        </p>
      </details>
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

/** 完成數與真正派出分母並列，小長條不增加手機列卡高度。 */
function CompletionRate({
  completed,
  total,
  value,
}: {
  completed: number
  total: number
  value: number
}) {
  return (
    <span className="console-completion">
      <span>
        {completed}／{total}・{rate(value)}
      </span>
      <span
        role="progressbar"
        aria-label="完成率"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
      >
        <span style={{ width: `${value * 100}%` }} />
      </span>
    </span>
  )
}
function date(value: string) {
  return new Intl.DateTimeFormat('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value))
}
