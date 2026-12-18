import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'

import { DataTable, SegmentedFilter } from '../../components'
import { httpErrorMessage } from '../../http'
import { listAllPages, type User } from '../api'
import type { Project } from '../projects/api'
import {
  listAuditLogs,
  listAuditLogOperators,
  type AuditLogFilters,
  type AuditLogOperatorPage,
  type AuditLogOperatorSummary,
  type AuditLogPage,
} from './api'
import { PAGE_TITLES } from '../../terms'
import {
  actorDisplay,
  actorOptionLabel,
  entityLabel,
  EVENT_TYPE_GROUPS,
  eventLabel,
  eventTypeOptionLabel,
  isGroupedEventType,
} from './auditLabels'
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

/**
 * 組出頁面網址參數。`cursors` 是已走過的 cursor 鏈（依序，不含首頁）：
 * 網址是唯一的頁面狀態來源，重新整理、返回與分享連結才會落在同一頁。
 */
function auditSearchParams(
  filters: AuditLogFilters,
  view: AuditView,
  cursors: readonly string[] = [],
): URLSearchParams {
  const params = new URLSearchParams({ view })
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value)
  }
  for (const cursor of cursors) params.append('cursor', cursor)
  return params
}

/** 第一個陣列是否為第二個陣列的前綴（含相等）。 */
function isPrefix<T>(prefix: readonly T[], full: readonly T[]): boolean {
  return prefix.length <= full.length && prefix.every((v, i) => v === full[i])
}

/**
 * 操作者摘要已載入的進度。`pages` 記錄已併入列表的每一頁起點
 * cursor（第一頁為 null），用來判斷網址上的 cursor 鏈還缺哪幾頁。
 */
interface OperatorSnapshot {
  filterKey: string
  pages: Array<string | null>
  items: AuditLogOperatorSummary[]
  nextCursor: string | null
}

interface OperatorState extends OperatorSnapshot {
  error: string
  /** 錯誤發生時的重試次數；使用者按「重試」後舊錯誤自動失效。 */
  errorRetry: number
  /** 這次載入是否由使用者發起；失敗訊息只在是時才揭露並取得焦點。 */
  reveal: boolean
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
 * Admin 專用的稽核紀錄查詢頁（ADM-R07、ADM-R08、ALG-R22、ALG-R23、
 * ALG-R37）。
 *
 * 唯讀：只查詢，不新增、修改或刪除紀錄（ALG-R04）。篩選條件按下
 * 「查詢」才生效，改了輸入但沒送出時不會重新載入。
 *
 * 網址（檢視、篩選、cursor 鏈）驅動所有請求，表單草稿由網址同步；
 * 不用 `key` 整頁重掛，否則切換檢視或點操作者時觸發元素被銷毀、
 * 焦點掉到 body，且專案／人員／角色名單會重抓（UDS-R18）。
 */
export default function AuditLogPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const view: AuditView =
    searchParams.get('view') === 'operators' ? 'operators' : 'all'
  const urlProjectId = searchParams.get('project_id') ?? ''
  const urlActorId = searchParams.get('actor_id') ?? ''
  const urlFrom = searchParams.get('from') ?? ''
  const urlTo = searchParams.get('to') ?? ''
  const urlEventType = searchParams.get('event_type') ?? ''
  const cursorChain = searchParams.getAll('cursor')
  const chainKey = JSON.stringify(cursorChain)
  // 全部紀錄只需要最後一個 cursor 取該頁，頁碼則是鏈長加一。
  const cursor = cursorChain.at(-1) ?? null
  const filters: AuditLogFilters = {
    project_id: urlProjectId,
    actor_id: urlActorId,
    from: urlFrom,
    to: urlTo,
    event_type: urlEventType,
  }
  const filterKey = [
    urlProjectId,
    urlActorId,
    urlFrom,
    urlTo,
    urlEventType,
  ].join('|')
  const [projects, setProjects] = useState<Project[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [usersReady, setUsersReady] = useState(false)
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
  // 「這次請求是使用者發起的」旗標：handler 在發請求前設 true，載入
  // effect 發出請求時讀取並立刻清除，結果記進該次載入的狀態
  // （`reveal`）。開頁、重新整理與瀏覽器返回不經 handler，所以失敗
  // 時不搶焦點；也不會因旗標在 render 中翻轉，讓仍掛著的舊錯誤訊息
  // 在使用者操作當下被揭露、隨即卸載而讓焦點掉到 body（UDS-R18）。
  const userInitiatedRef = useRef(false)
  const fromRef = useRef<HTMLInputElement>(null)
  const toRef = useRef<HTMLInputElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  // 展開改前改後的紀錄；展開內容放在該列正下方、用整列寬度。
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    new Set(),
  )

  // 網址的篩選改變（送出查詢、點操作者、瀏覽器返回）時，把表單草稿
  // 同步成網址的值；在 render 中調整而非 effect，避免多畫一次舊草稿。
  function resetDraftToUrl() {
    setProjectId(urlProjectId)
    setActorId(urlActorId)
    setFrom(urlFrom ? localDateTimeInput(urlFrom) : '')
    setTo(urlTo ? localDateTimeInput(urlTo) : '')
    setEventType(urlEventType)
    setFilterErrors({})
  }
  const [syncedFilterKey, setSyncedFilterKey] = useState(filterKey)
  if (syncedFilterKey !== filterKey) {
    setSyncedFilterKey(filterKey)
    resetDraftToUrl()
  }

  const requestKey = [view, filterKey, chainKey, refreshGeneration].join('|')
  const operatorFilterKey = `${filterKey}|${refreshGeneration}`
  const [auditState, setAuditState] = useState<{
    key: string
    page: AuditLogPage | null
    error: string
    reveal: boolean
  } | null>(null)
  const result = auditState?.key === requestKey ? auditState.page : null
  const error = auditState?.key === requestKey ? auditState.error : ''
  const loading = auditState?.key !== requestKey

  // 操作者摘要的載入進度。ref 是 effect 內的真實進度（可同步讀寫），
  // state 只是給畫面用的副本。
  const operatorSnapshot = useRef<OperatorSnapshot | null>(null)
  const [operatorState, setOperatorState] = useState<OperatorState | null>(
    null,
  )
  const [operatorRetry, setOperatorRetry] = useState(0)
  const wantedPages: Array<string | null> = [null, ...cursorChain]
  // 進度屬於別組篩選，或網址鏈已不含已載入的頁（例如返回較短的鏈）
  // 時視為過期，等 effect 重播，期間不顯示舊列。
  const operatorCurrent =
    operatorState &&
    operatorState.filterKey === operatorFilterKey &&
    isPrefix(operatorState.pages, wantedPages)
      ? operatorState
      : null
  const operatorError =
    operatorCurrent &&
    operatorCurrent.error &&
    operatorCurrent.errorRetry === operatorRetry
      ? operatorCurrent.error
      : ''
  const operatorPending =
    !operatorError &&
    (!operatorCurrent || operatorCurrent.pages.length < wantedPages.length)
  const operatorItems = operatorCurrent?.items ?? []
  const errorReveal =
    view === 'all'
      ? Boolean(auditState?.reveal)
      : Boolean(operatorCurrent?.reveal)

  // 篩選選項與對象名稱對照只載入一次；操作者主行固定使用寫入時快照，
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
          setUsersReady(true)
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
    const reveal = userInitiatedRef.current
    userInitiatedRef.current = false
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
          setAuditState({ key: requestKey, page, error: '', reveal })
        }
      },
      (caught: unknown) => {
        if (active) {
          setAuditState({
            key: requestKey,
            page: null,
            error: httpErrorMessage(caught),
            reveal,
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

  // 後端只給「下一頁」cursor，而摘要要累積成一份清單，所以網址存整條
  // cursor 鏈：重新整理或返回時才能從首頁依序重播出同一份累積列表。
  // 平常「載入更多」只是網址多一個 cursor，這裡只補抓缺的頁；失敗時
  // 保留已載入列，「重試」只重打失敗的那一頁（ALG-AC40、UDS-R18）。
  useEffect(() => {
    if (view !== 'operators') return
    let active = true
    const reveal = userInitiatedRef.current
    userInitiatedRef.current = false
    const wanted: Array<string | null> = [
      null,
      ...(JSON.parse(chainKey) as string[]),
    ]
    async function loadMissingPages() {
      const saved = operatorSnapshot.current
      let snapshot: OperatorSnapshot =
        saved &&
        saved.filterKey === operatorFilterKey &&
        isPrefix(saved.pages, wanted)
          ? saved
          : {
              filterKey: operatorFilterKey,
              pages: [],
              items: [],
              nextCursor: null,
            }
      operatorSnapshot.current = snapshot
      for (const pageCursor of wanted.slice(snapshot.pages.length)) {
        let page: AuditLogOperatorPage
        try {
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
        } catch (caught) {
          if (active) {
            setOperatorState({
              ...snapshot,
              error: httpErrorMessage(caught),
              errorRetry: operatorRetry,
              reveal,
            })
          }
          return
        }
        if (!active) return
        // 以 actor_id 去重：載入期間新事件可能讓同一人跨頁出現。
        const merged = new Map<string, AuditLogOperatorSummary>(
          snapshot.items.map((item) => [item.actor_id, item]),
        )
        for (const item of page.items) merged.set(item.actor_id, item)
        snapshot = {
          ...snapshot,
          pages: [...snapshot.pages, pageCursor],
          items: [...merged.values()],
          nextCursor: page.next_cursor,
        }
        operatorSnapshot.current = snapshot
        setOperatorState({ ...snapshot, error: '', errorRetry: 0, reveal })
      }
    }
    void loadMissingPages()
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
    chainKey,
    operatorFilterKey,
    operatorRetry,
  ])

  /** 焦點移到結果狀態區，避免觸發元素被換掉後焦點掉到 body（UDS-R18）。 */
  function focusResults() {
    revealElement(statusRef.current)
    statusRef.current?.focus({ preventScroll: true })
  }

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
    const nextParams = auditSearchParams(
      {
        project_id: projectId,
        actor_id: actorId,
        from: fromDate?.toISOString() ?? '',
        to: toDate?.toISOString() ?? '',
        event_type: eventType,
      },
      view,
    )
    // 狀態會變就讓網址驅動請求，只打一次；檢視、篩選與 cursor 鏈
    // 完全相同（重送同一組篩選，例如失敗後再查一次）才遞增 generation
    // 強制重新請求。兩者同時更新會先以舊篩選多打一次、結果又被丟棄。
    if (!navigateTo(nextParams)) {
      userInitiatedRef.current = true
      setRefreshGeneration((generation) => generation + 1)
    }
  }

  /**
   * 由使用者操作改網址；回傳 false 表示網址所代表的狀態沒有變（不會
   * 觸發請求，也就不留下旗標，免得被之後的瀏覽器返回誤用）。
   */
  function navigateTo(
    next: URLSearchParams,
    options?: { replace: boolean },
  ): boolean {
    const current = auditSearchParams(filters, view, cursorChain)
    if (next.toString() === current.toString()) return false
    userInitiatedRef.current = true
    setSearchParams(next, options)
    return true
  }

  function nextPage() {
    const nextCursor =
      view === 'all' ? result?.next_cursor : operatorCurrent?.nextCursor
    if (!nextCursor) return
    if (view === 'operators' && (operatorPending || operatorError)) return
    navigateTo(
      auditSearchParams(filters, view, [...cursorChain, nextCursor]),
      {
        replace: true,
      },
    )
  }

  function previousPage() {
    if (!cursorChain.length) return
    navigateTo(auditSearchParams(filters, view, cursorChain.slice(0, -1)), {
      replace: true,
    })
  }

  function retry() {
    userInitiatedRef.current = true
    // 重試鈕會隨錯誤訊息一起消失，焦點先移到結果狀態區；再失敗時
    // 錯誤訊息會接手焦點。
    focusResults()
    if (view === 'all') setRefreshGeneration((generation) => generation + 1)
    else setOperatorRetry((count) => count + 1)
  }

  function changeView(nextView: AuditView) {
    // 點已選中的分段不動作，否則會丟掉已載入的 cursor 鏈。
    if (nextView === view) return
    // 兩個檢視都只吃網址上的篩選；沒按「查詢」的草稿若留在表單，就會
    // 出現表單和實際條件不一致，所以切換時一併還原成網址的條件。
    resetDraftToUrl()
    navigateTo(auditSearchParams(filters, nextView))
  }

  function filterByActor(id: string) {
    navigateTo(auditSearchParams({ ...filters, actor_id: id }, 'all'))
    focusResults()
  }

  function toggleExpanded(id: string) {
    setExpandedIds((previous) => {
      const next = new Set(previous)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  /**
   * 操作者儲存格（紀錄表與彙總表共用，兩處寫法一致）：主行「姓名．單位」
   * 可點、套用該操作者篩選；次要文字依序是身分說明與登入帳號名稱。
   */
  function renderActor({
    actorId,
    snapshot,
    isDeleted = false,
    username,
  }: {
    actorId: string
    snapshot: string
    isDeleted?: boolean
    username?: string | null
  }) {
    const user = users.find((candidate) => candidate.id === actorId) ?? null
    const display = actorDisplay(snapshot, user)
    const account = username ?? accountUsername(actorId)
    return (
      <>
        <button
          className="audit-actor-link"
          onClick={() => filterByActor(actorId)}
          type="button"
        >
          {display.name}
        </button>
        {display.note && <small>{display.note}</small>}
        {isDeleted ? (
          <small>已刪除人員</small>
        ) : (
          account && <small>帳號：{account}</small>
        )}
      </>
    )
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

  // 人員名單查不到（例如人員已刪除）時，借用同一頁紀錄裡留下的名稱：
  // 對象是該人員的事件帶 name_zh 快照（如「刪除人員」），或該人員
  // 自己做過的操作帶操作者快照。停用、啟用這類事件本身不存名稱，
  // 靠這個才不會只剩「人員」兩個字。
  const knownPeople = new Map<string, string>()
  for (const entry of result?.items ?? []) {
    knownPeople.set(
      entry.created_by,
      actorDisplay(entry.actor_snapshot, null).name,
    )
  }
  for (const entry of result?.items ?? []) {
    if (entry.entity_type !== 'user') continue
    for (const payload of [entry.before, entry.after]) {
      const name = (payload as { name_zh?: unknown } | null)?.name_zh
      if (typeof name === 'string' && name)
        knownPeople.set(entry.entity_id, name)
    }
  }

  // 內部編號不給人看：查不到名稱就回 null，由呼叫端決定怎麼說。
  function userName(id: string): string | null {
    const user = users.find((candidate) => candidate.id === id)
    if (user) return `${user.name_zh || user.username} (${user.username})`
    return knownPeople.get(id) ?? null
  }

  function projectName(id: string | null): string {
    if (!id) return '無專案'
    const project = projects.find((candidate) => candidate.id === id)
    return project ? `${project.name} (${project.project_code})` : '未知專案'
  }

  // 操作者下拉只來自 /users（不含已刪除人員）。篩選中的操作者不在
  // 名單內時，補一個用事件快照姓名的選項，下拉顯示才會和實際篩選
  // 的人一致，而不是退回「全部操作者」。
  const actorMissingFromUsers =
    urlActorId !== '' && !users.some((user) => user.id === urlActorId)
  const missingActorSnapshot = actorMissingFromUsers
    ? (result?.items.find((entry) => entry.created_by === urlActorId)
        ?.actor_snapshot ??
      operatorItems.find((item) => item.actor_id === urlActorId)
        ?.actor_snapshot ??
      null)
    : null
  const missingActorLabel = usersReady
    ? missingActorSnapshot
      ? `${missingActorSnapshot}（已刪除）`
      : '已刪除人員'
    : (missingActorSnapshot ?? '指定的操作者')

  const resultStatus =
    view === 'all'
      ? loading
        ? '載入稽核紀錄中…'
        : error
          ? ''
          : result?.items.length
            ? `本頁 ${result.items.length} 筆紀錄`
            : '沒有符合條件的稽核紀錄。'
      : operatorError
        ? ''
        : !operatorCurrent || (operatorPending && !operatorItems.length)
          ? '載入操作者彙總中…'
          : operatorItems.length
            ? `已載入 ${operatorItems.length} 位操作者`
            : '沒有符合條件的操作者。'

  return (
    <section className="audit-page" aria-labelledby="audit-page-title">
      <h1 id="audit-page-title">{PAGE_TITLES.records}</h1>
      <p>查詢系統操作紀錄。這個頁面只提供查看，不會修改紀錄。</p>
      <SegmentedFilter<AuditView>
        label="紀錄檢視方式"
        value={view}
        onChange={changeView}
        options={[
          { value: 'all', label: '全部紀錄' },
          { value: 'operators', label: '依操作者' },
        ]}
      />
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
            {actorMissingFromUsers && (
              <option value={urlActorId}>{missingActorLabel}</option>
            )}
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {actorOptionLabel(user)}
              </option>
            ))}
          </select>
        </label>
        <div className="audit-datetime">
          <label htmlFor="audit-from">起始時間（含）</label>
          <input
            aria-describedby={
              filterErrors.from
                ? 'audit-from-hint audit-from-error'
                : 'audit-from-hint'
            }
            aria-invalid={Boolean(filterErrors.from)}
            id="audit-from"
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
          <p className="audit-datetime-hint" id="audit-from-hint">
            留空表示不限
            {from && (
              <button
                onClick={() => {
                  setFrom('')
                  setFilterErrors((previous) => ({
                    ...previous,
                    from: undefined,
                    to:
                      previous.to === reversedRangeError
                        ? undefined
                        : previous.to,
                  }))
                  fromRef.current?.focus()
                }}
                type="button"
              >
                清除起始時間
              </button>
            )}
          </p>
          {filterErrors.from && (
            <span
              className="audit-filter-error"
              id="audit-from-error"
              role="alert"
            >
              {filterErrors.from}
            </span>
          )}
        </div>
        <div className="audit-datetime">
          <label htmlFor="audit-to">結束時間（不含）</label>
          <input
            aria-describedby={
              filterErrors.to
                ? 'audit-to-hint audit-to-error'
                : 'audit-to-hint'
            }
            aria-invalid={Boolean(filterErrors.to)}
            id="audit-to"
            onChange={(event) => {
              setTo(event.target.value)
              setFilterErrors((previous) => ({ ...previous, to: undefined }))
            }}
            ref={toRef}
            type="datetime-local"
            value={to}
          />
          <p className="audit-datetime-hint" id="audit-to-hint">
            留空表示不限
            {to && (
              <button
                onClick={() => {
                  setTo('')
                  setFilterErrors((previous) => ({
                    ...previous,
                    to: undefined,
                  }))
                  toRef.current?.focus()
                }}
                type="button"
              >
                清除結束時間
              </button>
            )}
          </p>
          {filterErrors.to && (
            <span
              className="audit-filter-error"
              id="audit-to-error"
              role="alert"
            >
              {filterErrors.to}
            </span>
          )}
        </div>
        <label>
          事件類型
          <select
            onChange={(event) => setEventType(event.target.value)}
            value={eventType}
          >
            <option value="">全部</option>
            {/* 網址帶了下拉沒有的事件碼時補一個選項，否則會顯示「全部」，
                和實際套用的篩選不一致。 */}
            {eventType && !isGroupedEventType(eventType) && (
              <option value={eventType}>
                {eventTypeOptionLabel(eventType)}
              </option>
            )}
            {EVENT_TYPE_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.codes.map((code) => (
                  <option key={code} value={code}>
                    {eventTypeOptionLabel(code)}
                  </option>
                ))}
              </optgroup>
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
      <p
        className="audit-result-status"
        ref={statusRef}
        role="status"
        tabIndex={-1}
      >
        {resultStatus}
      </p>
      {(view === 'all' ? error : operatorError) && (
        <div className="audit-load-error">
          <Notice variant="error" autoReveal={errorReveal}>
            {view === 'all' ? error : operatorError}
          </Notice>
          <button onClick={retry} type="button">
            重新載入
          </button>
        </div>
      )}
      {view === 'all' ? (
        <>
          {!loading && result?.items.length ? (
            <DataTable
              className="audit-table"
              label="操作紀錄"
              rows={result.items}
              rowKey={(entry) => entry.id}
              renderDetail={(entry) =>
                expandedIds.has(entry.id) ? (
                  <div
                    className="audit-detail"
                    id={`audit-detail-${entry.id}`}
                  >
                    <AuditChanges
                      eventType={entry.event_type}
                      before={entry.before}
                      after={entry.after}
                      lookup={{
                        roleName,
                        userName,
                        projectName: (id) =>
                          projects.find((item) => item.id === id)?.name ??
                          null,
                      }}
                    />
                    <details>
                      <summary>{technicalDetailsLabel}</summary>
                      <h3>改前原文</h3>
                      <pre>{displayJson(entry.before)}</pre>
                      <h3>改後原文</h3>
                      <pre>{displayJson(entry.after)}</pre>
                    </details>
                  </div>
                ) : null
              }
              columns={[
                {
                  key: 'time',
                  label: '時間',
                  className: 'audit-col-time',
                  render: (entry) => (
                    <time dateTime={entry.created_at}>
                      {new Date(entry.created_at).toLocaleString('zh-TW')}
                    </time>
                  ),
                },
                {
                  key: 'event',
                  label: '事件',
                  className: 'audit-col-event',
                  render: (entry) => (
                    <>
                      <h2>{eventLabel(entry)}</h2>
                      <button
                        aria-controls={`audit-detail-${entry.id}`}
                        aria-expanded={expandedIds.has(entry.id)}
                        className="audit-expand"
                        onClick={() => toggleExpanded(entry.id)}
                        type="button"
                      >
                        查看改前與改後內容
                      </button>
                    </>
                  ),
                },
                {
                  key: 'actor',
                  label: '操作者',
                  className: 'audit-col-actor',
                  render: (entry) =>
                    renderActor({
                      actorId: entry.created_by,
                      snapshot: entry.actor_snapshot,
                    }),
                },
                {
                  key: 'entity',
                  label: '對象',
                  render: (entry) =>
                    entityLabel(entry, {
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
                    }),
                },
                {
                  key: 'project',
                  label: '專案',
                  render: (entry) => projectName(entry.project_id),
                },
              ]}
            />
          ) : null}
          <nav aria-label="稽核紀錄分頁" className="audit-pagination">
            <button
              disabled={loading || cursorChain.length === 0}
              onClick={previousPage}
              type="button"
            >
              上一頁
            </button>
            <span>第 {cursorChain.length + 1} 頁</span>
            <button
              disabled={loading || !result?.next_cursor}
              onClick={nextPage}
              type="button"
            >
              下一頁
            </button>
          </nav>
        </>
      ) : (
        <>
          {operatorItems.length ? (
            <DataTable
              className="audit-table"
              label="操作者彙總"
              rows={operatorItems}
              rowKey={(operator) => operator.actor_id}
              columns={[
                {
                  key: 'actor',
                  label: '操作者',
                  render: (operator) =>
                    renderActor({
                      actorId: operator.actor_id,
                      isDeleted: operator.is_deleted,
                      snapshot: operator.actor_snapshot,
                      username: operator.username,
                    }),
                },
                {
                  key: 'count',
                  label: '符合紀錄數',
                  numeric: true,
                  render: (operator) => operator.count,
                },
                {
                  key: 'last',
                  label: '最近操作時間',
                  render: (operator) => (
                    <time dateTime={operator.last_at}>
                      {new Date(operator.last_at).toLocaleString('zh-TW')}
                    </time>
                  ),
                },
              ]}
            />
          ) : null}
          {(operatorPending && operatorItems.length > 0) ||
          operatorCurrent?.nextCursor ? (
            <div className="audit-pagination">
              <button
                aria-busy={operatorPending || undefined}
                aria-disabled={
                  operatorPending || Boolean(operatorError) || undefined
                }
                onClick={nextPage}
                type="button"
              >
                {operatorPending ? '載入中…' : '載入更多'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
