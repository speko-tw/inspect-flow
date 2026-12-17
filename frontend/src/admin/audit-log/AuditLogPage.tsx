import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'

import { httpErrorMessage } from '../../http'
import { listAllPages, type User } from '../api'
import type { Project } from '../projects/api'
import {
  listAuditLogs,
  listAuditLogOperators,
  type AuditLogFilters,
  type AuditLogOperatorPage,
  type AuditLogPage,
} from './api'
import { PAGE_TITLES } from '../../terms'
import { entityLabel, EVENT_TYPE_OPTIONS, eventLabel } from './auditLabels'
import './AuditLogPage.css'
import { AuditChanges } from './AuditSnapshot'
import { Notice } from '../../ui/Notice'
import { revealElement } from '../../ui/reveal'

const reversedRangeError = '起始時間不得晚於結束時間。'
const technicalDetailsLabel = '技術細節（工程人員用）'
type AuditView = 'all' | 'operators'

function localDateTimeInput(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  const datePart = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-')
  const timePart = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return `${datePart}T${timePart}`
}

function auditSearchParams(
  filters: AuditLogFilters,
  view: AuditView,
): URLSearchParams {
  const params = new URLSearchParams({ view })
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value)
  }
  return params
}

interface FilterErrors {
  from?: string
  to?: string
}

// 空值顯示「無」：新增事件的 before、刪除事件的 after 本來就是空值
// （ALG-R09），不是資料遺失。
function displayJson(value: unknown): string {
  return value == null ? '無' : JSON.stringify(value, null, 2)
}

/**
 * Admin 專用的稽核紀錄查詢頁（ADM-R07、ADM-R08、ALG-R22、ALG-R23）。
 *
 * 唯讀：只查詢，不新增、修改或刪除紀錄（ALG-R04）。篩選條件按下
 * 「查詢」才生效，改了輸入但沒送出時不會重新載入。
 */
export default function AuditLogPage() {
  const [searchParams] = useSearchParams()
  const routeKey = [
    searchParams.get('view') === 'operators' ? 'operators' : 'all',
    searchParams.get('project_id') ?? '',
    searchParams.get('actor_id') ?? '',
    searchParams.get('from') ?? '',
    searchParams.get('to') ?? '',
    searchParams.get('event_type') ?? '',
  ].join('|')
  return <AuditLogPageContent key={routeKey} />
}

function AuditLogPageContent() {
  const [searchParams, setSearchParams] = useSearchParams()
  const view: AuditView =
    searchParams.get('view') === 'operators' ? 'operators' : 'all'
  const urlProjectId = searchParams.get('project_id') ?? ''
  const urlActorId = searchParams.get('actor_id') ?? ''
  const urlFrom = searchParams.get('from') ?? ''
  const urlTo = searchParams.get('to') ?? ''
  const urlEventType = searchParams.get('event_type') ?? ''
  const cursor = searchParams.get('cursor')
  const operatorCursors = searchParams.getAll('cursor')
  const operatorCursorKey = JSON.stringify(operatorCursors)
  const filters: AuditLogFilters = {
    project_id: urlProjectId,
    actor_id: urlActorId,
    from: urlFrom,
    to: urlTo,
    event_type: urlEventType,
  }
  const [projects, setProjects] = useState<Project[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [roles, setRoles] = useState<Array<{ id: string; name: string }>>([])
  const [rolesState, setRolesState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [optionsError, setOptionsError] = useState('')
  const [projectId, setProjectId] = useState(urlProjectId)
  const [actorId, setActorId] = useState(urlActorId)
  const [from, setFrom] = useState(urlFrom ? localDateTimeInput(urlFrom) : '')
  const [to, setTo] = useState(urlTo ? localDateTimeInput(urlTo) : '')
  const [eventType, setEventType] = useState(urlEventType)
  const [filterErrors, setFilterErrors] = useState<FilterErrors>({})
  const [refreshGeneration, setRefreshGeneration] = useState(0)
  const fromRef = useRef<HTMLInputElement>(null)
  const toRef = useRef<HTMLInputElement>(null)
  // 後端只給「下一頁」的 cursor；上一頁靠前端記下走過的 cursor 往回退。
  const [history, setHistory] = useState<Array<string | null>>([])
  const requestKey = [
    view,
    urlProjectId,
    urlActorId,
    urlFrom,
    urlTo,
    urlEventType,
    cursor ?? '',
    refreshGeneration,
  ].join('|')
  const operatorFilterKey = [
    urlProjectId,
    urlActorId,
    urlFrom,
    urlTo,
    urlEventType,
    refreshGeneration,
  ].join('|')
  const [auditState, setAuditState] = useState<{
    key: string
    page: AuditLogPage | null
    error: string
  } | null>(null)
  const [operatorState, setOperatorState] = useState<{
    key: string
    page: AuditLogOperatorPage | null
    error: string
  } | null>(null)
  const [loadingMoreOperators, setLoadingMoreOperators] = useState(false)
  const result = auditState?.key === requestKey ? auditState.page : null
  const error = auditState?.key === requestKey ? auditState.error : ''
  const loading = auditState?.key !== requestKey
  const operatorResult =
    operatorState?.key === operatorFilterKey ? operatorState.page : null
  const operatorError =
    operatorState?.key === operatorFilterKey ? operatorState.error : ''
  const operatorLoading =
    operatorState?.key !== operatorFilterKey || loadingMoreOperators

  // 篩選選項與對象名稱對照一次載入；操作者主行固定使用寫入時快照，
  // 名單只提供登入名與沒有對象快照時的備援查找（ALG-R22）。
  useEffect(() => {
    let active = true
    void listAllPages<{ id: string; name: string }>('/roles')
      .then((rows) => {
        if (active) {
          setRoles(rows)
          setRolesState('ready')
        }
      })
      .catch(() => {
        if (active) setRolesState('error')
      })
    void Promise.all([
      listAllPages<Project>('/projects'),
      listAllPages<User>('/users'),
    ]).then(
      ([projectRows, userRows]) => {
        if (active) {
          setProjects(projectRows)
          setUsers(userRows)
        }
      },
      (caught: unknown) => {
        if (active) setOptionsError(httpErrorMessage(caught))
      },
    )
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (view !== 'all') return
    let active = true
    void listAuditLogs(
      {
        project_id: urlProjectId,
        actor_id: urlActorId,
        from: urlFrom,
        to: urlTo,
        event_type: urlEventType,
      },
      cursor,
    ).then(
      (page) => {
        if (active) {
          setAuditState({ key: requestKey, page, error: '' })
        }
      },
      (caught: unknown) => {
        if (active) {
          setAuditState({
            key: requestKey,
            page: null,
            error: httpErrorMessage(caught),
          })
        }
      },
    )
    return () => {
      active = false
    }
  }, [
    view,
    urlProjectId,
    urlActorId,
    urlFrom,
    urlTo,
    urlEventType,
    cursor,
    requestKey,
  ])

  useEffect(() => {
    if (view !== 'operators') return
    let active = true
    async function loadSummaryChain() {
      const savedCursors: string[] = JSON.parse(operatorCursorKey)
      const pages: Array<string | null> = [null, ...savedCursors]
      const allItems = new Map<string, AuditLogOperatorPage['items'][number]>()
      let page: AuditLogOperatorPage = { items: [], next_cursor: null }
      try {
        for (const pageCursor of pages) {
          page = await listAuditLogOperators(
            {
              project_id: urlProjectId,
              actor_id: urlActorId,
              from: urlFrom,
              to: urlTo,
              event_type: urlEventType,
            },
            pageCursor,
          )
          for (const item of page.items) allItems.set(item.actor_id, item)
        }
        if (active) {
          setOperatorState({
            key: operatorFilterKey,
            page: {
              items: [...allItems.values()],
              next_cursor: page.next_cursor,
            },
            error: '',
          })
          setLoadingMoreOperators(false)
        }
      } catch (caught) {
        if (active) {
          setOperatorState({
            key: operatorFilterKey,
            page: null,
            error: httpErrorMessage(caught),
          })
          setLoadingMoreOperators(false)
        }
      }
    }
    void loadSummaryChain()
    return () => {
      active = false
    }
  }, [
    view,
    urlProjectId,
    urlActorId,
    urlFrom,
    urlTo,
    urlEventType,
    operatorCursorKey,
    operatorFilterKey,
  ])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // 輸入是本地時間，轉成 UTC 的 ISO 字串再送出（audit-log 規格
    // 查詢 API：from、to 為 UTC ISO-8601，含起不含迄）；起訖顛倒或
    // 格式不對就擋在前端，錯誤顯示在欄位旁。
    const fromDate = from ? new Date(from) : null
    const toDate = to ? new Date(to) : null
    const nextErrors: FilterErrors = {}
    if (fromDate && Number.isNaN(fromDate.getTime())) {
      nextErrors.from = '請輸入有效的起始時間。'
    }
    if (toDate && Number.isNaN(toDate.getTime())) {
      nextErrors.to = '請輸入有效的結束時間。'
    } else if (fromDate && toDate && fromDate > toDate) {
      nextErrors.to = reversedRangeError
    }
    setFilterErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      const target = nextErrors.from ? fromRef.current : toRef.current
      revealElement(target)
      target?.focus({ preventScroll: true })
      return
    }
    setHistory([])
    setLoadingMoreOperators(false)
    setRefreshGeneration((generation) => generation + 1)
    setSearchParams(
      auditSearchParams(
        {
          project_id: projectId,
          actor_id: actorId,
          from: fromDate?.toISOString() ?? '',
          to: toDate?.toISOString() ?? '',
          event_type: eventType,
        },
        view,
      ),
    )
  }

  function nextPage() {
    const nextCursor =
      view === 'all' ? result?.next_cursor : operatorResult?.next_cursor
    if (!nextCursor) return
    const next = auditSearchParams(filters, view)
    if (view === 'operators') {
      setLoadingMoreOperators(true)
      for (const previousCursor of operatorCursors) {
        next.append('cursor', previousCursor)
      }
      next.append('cursor', nextCursor)
      setSearchParams(next, { replace: true })
      return
    }
    setHistory((previous) => [...previous, cursor])
    next.set('cursor', nextCursor)
    setSearchParams(next, { replace: true })
  }

  function previousPage() {
    if (!history.length) return
    const previousCursor = history[history.length - 1]
    setHistory((previous) => previous.slice(0, -1))
    const next = auditSearchParams(filters, view)
    if (previousCursor) next.set('cursor', previousCursor)
    setSearchParams(next, { replace: true })
  }

  function changeView(nextView: AuditView) {
    setHistory([])
    setSearchParams(auditSearchParams(filters, nextView))
  }

  function filterByActor(id: string) {
    setHistory([])
    setSearchParams(auditSearchParams({ ...filters, actor_id: id }, 'all'))
  }

  // ALG-R22：角色以「目前名稱」呈現，不是事件當時的名稱；角色清單
  // 成功載入後仍找不到才回 null（role_ids 摘要顯示「已刪除的角色」；
  // 對象欄查不到名稱時只保留類型，ALG-AC17），載入中或失敗時顯示
  // 暫時無法顯示，兩者不能混為一談，也不得顯示 UUID。
  function roleName(id: string): string | null {
    if (rolesState !== 'ready') return '角色名稱暫時無法顯示'
    return roles.find((role) => role.id === id)?.name ?? null
  }

  function accountUsername(id: string): string | null {
    const user = users.find((candidate) => candidate.id === id)
    return user?.username ?? null
  }

  // 內部編號不給人看：查不到名稱就回 null，由呼叫端決定怎麼說。
  function userName(id: string): string | null {
    const user = users.find((candidate) => candidate.id === id)
    return user ? `${user.name_zh || user.username} (${user.username})` : null
  }

  function projectName(id: string | null): string {
    if (!id) return '無專案'
    const project = projects.find((candidate) => candidate.id === id)
    return project ? `${project.name} (${project.project_code})` : '未知專案'
  }

  return (
    <section className="audit-page" aria-labelledby="audit-page-title">
      <h1 id="audit-page-title">{PAGE_TITLES.records}</h1>
      <p>查詢系統操作紀錄。這個頁面只提供查看，不會修改紀錄。</p>
      <div
        aria-label="紀錄檢視方式"
        className="audit-view-switch"
        role="group"
      >
        <button
          aria-pressed={view === 'all'}
          onClick={() => changeView('all')}
          type="button"
        >
          全部紀錄
        </button>
        <button
          aria-pressed={view === 'operators'}
          onClick={() => changeView('operators')}
          type="button"
        >
          依操作者
        </button>
      </div>
      {optionsError && <p role="alert">篩選選項載入失敗：{optionsError}</p>}
      <form className="audit-filters" onSubmit={search}>
        <label>
          專案
          <select
            aria-describedby={projectId ? 'audit-project-hint' : undefined}
            onChange={(event) => setProjectId(event.target.value)}
            value={projectId}
          >
            <option value="">全部專案</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name} ({project.project_code})
              </option>
            ))}
          </select>
        </label>
        <label>
          操作者
          <select
            onChange={(event) => setActorId(event.target.value)}
            value={actorId}
          >
            <option value="">全部操作者</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name_zh || user.username} ({user.username})
              </option>
            ))}
          </select>
        </label>
        <label>
          <span id="audit-from-label">起始時間（含）</span>
          <input
            aria-describedby={
              filterErrors.from ? 'audit-from-error' : undefined
            }
            aria-invalid={Boolean(filterErrors.from)}
            aria-labelledby="audit-from-label"
            onChange={(event) => {
              setFrom(event.target.value)
              setFilterErrors((previous) => ({
                ...previous,
                from: undefined,
                to:
                  previous.to === reversedRangeError ? undefined : previous.to,
              }))
            }}
            ref={fromRef}
            type="datetime-local"
            value={from}
          />
          {filterErrors.from && (
            <span
              className="audit-filter-error"
              id="audit-from-error"
              role="alert"
            >
              {filterErrors.from}
            </span>
          )}
        </label>
        <label>
          <span id="audit-to-label">結束時間（不含）</span>
          <input
            aria-describedby={filterErrors.to ? 'audit-to-error' : undefined}
            aria-invalid={Boolean(filterErrors.to)}
            aria-labelledby="audit-to-label"
            onChange={(event) => {
              setTo(event.target.value)
              setFilterErrors((previous) => ({ ...previous, to: undefined }))
            }}
            ref={toRef}
            type="datetime-local"
            value={to}
          />
          {filterErrors.to && (
            <span
              className="audit-filter-error"
              id="audit-to-error"
              role="alert"
            >
              {filterErrors.to}
            </span>
          )}
        </label>
        <label>
          事件類型
          <select
            onChange={(event) => setEventType(event.target.value)}
            value={eventType}
          >
            <option value="">全部</option>
            {EVENT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {projectId && (
          <p className="audit-project-hint" id="audit-project-hint">
            選擇專案後，無專案紀錄與尚未回填的歷史紀錄不會出現。
          </p>
        )}
        <button type="submit">查詢</button>
      </form>
      {view === 'all' ? (
        <>
          {error && <Notice variant="error">{error}</Notice>}
          {loading ? (
            <p role="status">載入稽核紀錄中…</p>
          ) : result?.items.length ? (
            <div className="audit-table-wrap">
              <table className="audit-table">
                <thead>
                  <tr>
                    <th>時間</th>
                    <th>事件</th>
                    <th>操作者</th>
                    <th>對象</th>
                    <th>專案</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((entry) => (
                    <tr key={entry.id}>
                      <td data-label="時間">
                        <time dateTime={entry.created_at}>
                          {new Date(entry.created_at).toLocaleString('zh-TW')}
                        </time>
                      </td>
                      <td data-label="事件">
                        <h2>{eventLabel(entry)}</h2>
                        <details>
                          <summary>查看改前與改後內容</summary>
                          <AuditChanges
                            eventType={entry.event_type}
                            before={entry.before}
                            after={entry.after}
                            lookup={{
                              roleName,
                              userName,
                              projectName: (id) =>
                                projects.find((item) => item.id === id)
                                  ?.name ?? null,
                            }}
                          />
                          <details>
                            <summary>{technicalDetailsLabel}</summary>
                            <h3>改前原文</h3>
                            <pre>{displayJson(entry.before)}</pre>
                            <h3>改後原文</h3>
                            <pre>{displayJson(entry.after)}</pre>
                          </details>
                        </details>
                      </td>
                      <td data-label="操作者">
                        <button
                          className="audit-actor-link"
                          onClick={() => filterByActor(entry.created_by)}
                          type="button"
                        >
                          {entry.actor_snapshot}
                        </button>
                        {accountUsername(entry.created_by) && (
                          <small>
                            帳號：{accountUsername(entry.created_by)}
                          </small>
                        )}
                      </td>
                      <td data-label="對象">
                        {entityLabel(entry, {
                          userName,
                          roleName,
                          projectName: (id) => {
                            const project = projects.find(
                              (candidate) => candidate.id === id,
                            )
                            return project
                              ? `${project.name} (${project.project_code})`
                              : null
                          },
                        })}
                      </td>
                      <td data-label="專案">
                        {projectName(entry.project_id)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !error ? (
            <p role="status">沒有符合條件的稽核紀錄。</p>
          ) : null}
        </>
      ) : (
        <>
          {operatorError && <Notice variant="error">{operatorError}</Notice>}
          {operatorLoading && !operatorResult?.items.length ? (
            <p role="status">載入操作者彙總中…</p>
          ) : operatorResult?.items.length ? (
            <div className="audit-table-wrap">
              <table className="audit-table audit-operator-table">
                <thead>
                  <tr>
                    <th>操作者</th>
                    <th>符合紀錄數</th>
                    <th>最近操作時間</th>
                  </tr>
                </thead>
                <tbody>
                  {operatorResult.items.map((operator) => (
                    <tr key={operator.actor_id}>
                      <td data-label="操作者">
                        <button
                          className="audit-actor-link"
                          onClick={() => filterByActor(operator.actor_id)}
                          type="button"
                        >
                          {operator.actor_snapshot}
                        </button>
                        <small>
                          {operator.is_deleted
                            ? '已刪除帳號'
                            : operator.username
                              ? `帳號：${operator.username}`
                              : ''}
                        </small>
                      </td>
                      <td data-label="符合紀錄數">{operator.count}</td>
                      <td data-label="最近操作時間">
                        <time dateTime={operator.last_at}>
                          {new Date(operator.last_at).toLocaleString('zh-TW')}
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !operatorError ? (
            <p role="status">沒有符合條件的操作者。</p>
          ) : null}
          {operatorLoading && operatorResult?.items.length ? (
            <p role="status">載入更多操作者中…</p>
          ) : null}
        </>
      )}
      {view === 'all' ? (
        <nav aria-label="稽核紀錄分頁" className="audit-pagination">
          <button
            disabled={loading || history.length === 0}
            onClick={previousPage}
            type="button"
          >
            上一頁
          </button>
          <span>第 {history.length + 1} 頁</span>
          <button
            disabled={loading || !result?.next_cursor}
            onClick={nextPage}
            type="button"
          >
            下一頁
          </button>
        </nav>
      ) : (
        <div className="audit-pagination">
          <button
            disabled={operatorLoading || !operatorResult?.next_cursor}
            onClick={nextPage}
            type="button"
          >
            載入更多
          </button>
        </div>
      )}
    </section>
  )
}
