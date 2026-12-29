import { useWideSheetLayout } from '../ui/useWideSheetLayout'
import { SHEET_STATUS_BADGES } from '../ui/statusBadge'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Link,
  matchPath,
  useLocation,
  useNavigate,
  useNavigation,
  useNavigationType,
  useSearchParams,
} from 'react-router'

import { useCurrentUser } from '../auth/useCurrentUser'
import {
  Button,
  Card,
  ChipFilter,
  EmptyState,
  Input,
  SegmentedFilter,
} from '../components'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { HttpError } from '../http'
import AppHeader, { memberNavItems } from '../layout/AppHeader'
import { canAccessRoute, ROUTES, routePath } from '../routes'
import RouteNotFound from '../RouteNotFound'
import { fieldApi, type FieldSheet, type FieldSheetPage } from '../sheets'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import {
  fieldQuery,
  orderFloors,
  SHEET_TYPES,
  SheetBadges,
  sheetPath,
} from './FieldPage.shared'
import StartAction from './StartAction'
import { SheetSaveNotice } from './results/sheet/SheetSaveNotice'
import { NextSheetNotice } from './results/sheet/NextSheetNotice'
import TaskDetail from './TaskDetail'
import {
  useFailedUploads,
  useUploadCounts,
} from './uploadQueue/UploadQueueProvider'
import styles from './FieldPage.module.css'

const pendingLabel = SHEET_STATUS_BADGES.PENDING.label

type Position = {
  pages: number
  scrollY: number
  completedOpen: boolean
  filterOpen: boolean
}

/** SHT-AC87、AC97：跨專案現場清單與單頁的共同外殼。 */
export default function FieldPage({ children }: { children?: ReactNode }) {
  const { user } = useCurrentUser()
  const location = useLocation()
  const [positions] = useState(() => new Map<string, Position>())
  const detail =
    matchPath(ROUTES.fieldTask.path, location.pathname) ??
    matchPath(ROUTES.fieldSheetPhotos.path, location.pathname) ??
    matchPath(ROUTES.fieldSheetDeficiencies.path, location.pathname)
  const list = matchPath(ROUTES.fieldTasks.path, location.pathname)
  return (
    <div className={styles.shell}>
      <AppHeader
        navItems={memberNavItems(user)}
        navLabel={user.is_admin ? '管理功能' : '我的功能'}
        user={user}
      />
      <main className={styles.page}>
        <SheetSaveNotice />
        <NextSheetNotice />
        {!canAccessRoute(user, ROUTES.fieldTasks) ? (
          <AccessDeniedPage />
        ) : children ? (
          children
        ) : detail ? (
          <TaskDetail key={detail.params.id} taskId={detail.params.id!} />
        ) : list ? (
          <SheetList key={user.id} positions={positions} />
        ) : (
          <RouteNotFound />
        )}
      </main>
    </div>
  )
}

function SheetList({ positions }: { positions: Map<string, Position> }) {
  const wide = useWideSheetLayout()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const pendingPath = navigation.location?.pathname
  const completedId = (
    location.state as { sheetCompleted?: { id: string } } | null
  )?.sheetCompleted?.id
  const cleanParams = new URLSearchParams(params)
  if (completedId)
    for (const name of ['q', 'floor', 'view']) cleanParams.delete(name)
  const key = completedId
    ? cleanParams.size
      ? `?${cleanParams}`
      : ''
    : location.search
  const navigationType = useNavigationType()
  const searchHost = useRef<HTMLLabelElement>(null)
  const urlSearch = completedId ? '' : (params.get('q') ?? '')
  const query = fieldQuery(new URLSearchParams(key))
  useLayoutEffect(() => {
    if (completedId && key !== location.search)
      setParams(new URLSearchParams(key), {
        replace: true,
        state: location.state,
      })
  }, [completedId, key, location.search, location.state, setParams])
  const restoreCandidate = useMemo(() => {
    const entryKey = location.key
    return { entryKey, position: positions.get(key) }
  }, [key, location.key, positions])
  const locationState = location.state as { restoreList?: boolean } | null
  const refreshToken = (location.state as { refresh?: number } | null)?.refresh
  const restore =
    navigationType === 'POP' || locationState?.restoreList
      ? restoreCandidate.entryKey === location.key
        ? restoreCandidate.position
        : undefined
      : undefined
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loadedPage, setPage] = useState<FieldSheetPage | null>(null)
  const [lastHeader, setLastHeader] = useState<
    FieldSheetPage['header'] | null
  >(null)
  const [pending, setLoading] = useState(true)
  const [loadError, setError] = useState<number | 'network' | null>(null)
  const [loadMoreState, setLoadMoreState] = useState<{
    entryKey: string
    error: number | 'network'
  } | null>(null)
  const [retry, setRetry] = useState(0)
  const pages = useRef(1)
  const request = useRef(0)
  const composing = useRef(false)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const route = useRef({
    pathname: location.pathname,
    pendingPath: undefined as string | undefined,
  })
  useLayoutEffect(() => {
    route.current = { pathname: location.pathname, pendingPath }
  }, [location.pathname, pendingPath])
  const [completedState, setCompletedState] = useState(() => ({
    entryKey: location.key,
    open: query.view === 'DONE' || restore?.completedOpen === true,
  }))
  const completedOpen =
    completedState.entryKey === location.key
      ? completedState.open
      : query.view === 'DONE' || restore?.completedOpen === true
  const setCompletedOpen = useCallback(
    (open: boolean) => setCompletedState({ entryKey: location.key, open }),
    [location.key],
  )
  const [filterState, setFilterState] = useState(() => ({
    entryKey: location.key,
    open: wide || restore?.filterOpen === true,
  }))
  const filterOpen =
    filterState.entryKey === location.key
      ? filterState.open
      : wide || restore?.filterOpen === true
  const setFilterOpen = useCallback(
    (open: boolean) => setFilterState({ entryKey: location.key, open }),
    [location.key],
  )
  const loadMoreError =
    loadMoreState?.entryKey === location.key ? loadMoreState.error : null
  const uploadCounts = useUploadCounts()
  const unuploadedCount =
    uploadCounts.pending + uploadCounts.uploading + uploadCounts.failed
  const page = loadedKey === key ? loadedPage : null
  const error = loadedKey === key ? loadError : null
  const loading = pending || loadedKey !== key
  const notice = (location.state as { notice?: unknown } | null)?.notice
  const defaultScopeChecked = useRef(false)

  // 網址導覽可能晚於下一個按鍵；保留原生輸入，避免回寫舊字串。
  // 外部導覽及瀏覽器返回仍以網址還原，自己的搜尋則是 REPLACE。
  useLayoutEffect(() => {
    const input = searchHost.current?.querySelector('input')
    if (input && navigationType !== 'REPLACE') {
      input.value = urlSearch
    }
  }, [urlSearch, navigationType])

  useEffect(() => {
    if (restore) positions.delete(key)
    const id = ++request.current
    let active = true
    async function load() {
      const currentQuery = fieldQuery(new URLSearchParams(key))
      try {
        let result = await fieldApi.list(currentQuery)
        if (!active) return
        let count = 1
        while (count < (restore?.pages ?? 1) && result.next_cursor) {
          const next = await fieldApi.list({
            ...currentQuery,
            cursor: result.next_cursor,
          })
          if (!active) return
          result = { ...next, items: [...result.items, ...next.items] }
          count += 1
        }
        if (!active) return
        pages.current = count
        setPage(result)
        setLastHeader(result.header)
        setError(null)
        if (restore) {
          requestAnimationFrame(() => {
            if (active) window.scrollTo(0, restore.scrollY)
          })
        }
      } catch (cause) {
        if (!active) return
        if (cause instanceof HttpError && cause.status === 401) {
          navigate(ROUTES.login.path, {
            state: { from: ROUTES.fieldTasks.path + key },
          })
        } else {
          setPage(null)
          setError(cause instanceof HttpError ? cause.status : 'network')
        }
      } finally {
        if (active && request.current === id) {
          setLoadedKey(key)
          setLoading(false)
        }
      }
    }
    void load()
    return () => {
      active = false
      request.current += 1
    }
  }, [key, location.key, navigate, positions, restore, retry, refreshToken])

  const update = useCallback(
    (name: string, value: string) => {
      if (name !== 'q' && searchTimer.current) {
        clearTimeout(searchTimer.current)
        searchTimer.current = null
      }
      const next = new URLSearchParams(params)
      if (name !== 'q') {
        const text = searchHost.current?.querySelector('input')?.value ?? ''
        if (text) next.set('q', text)
        else next.delete('q')
      }
      if (value) next.set(name, value)
      else next.delete(name)
      const nextSearch = next.toString()
      positions.delete(nextSearch ? `?${nextSearch}` : '')
      // 自動調整查詢範圍時也要保留前頁帶來的成功提示。
      setParams(next, {
        replace: name === 'q',
        state: location.state,
      })
    },
    [location.state, params, positions, setParams],
  )

  function clearFilters() {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = null
    const next = new URLSearchParams(params)
    for (const name of ['view', 'floor', 'q']) next.delete(name)
    positions.delete(key)
    positions.delete('')
    setParams(next, { replace: true, state: location.state })
  }

  function scheduleSearch(value: string) {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const originPath = location.pathname
    searchTimer.current = setTimeout(() => {
      searchTimer.current = null
      if (
        route.current.pathname !== originPath ||
        (route.current.pendingPath && route.current.pendingPath !== originPath)
      )
        return
      update('q', value)
    }, 250)
  }

  function remember() {
    positions.set(key, {
      pages: pages.current,
      scrollY: window.scrollY,
      completedOpen,
      filterOpen,
    })
  }

  async function loadMore() {
    if (loading || !page?.next_cursor) return
    const id = request.current
    setLoading(true)
    setLoadMoreState(null)
    try {
      const next = await fieldApi.list({
        ...query,
        cursor: page.next_cursor,
      })
      if (request.current !== id) return
      pages.current += 1
      setPage({ ...next, items: [...page.items, ...next.items] })
    } catch (cause) {
      if (request.current === id) {
        if (cause instanceof HttpError && cause.status === 401) {
          navigate(ROUTES.login.path, {
            state: { from: ROUTES.fieldTasks.path + key },
          })
        } else {
          setLoadMoreState({
            entryKey: location.key,
            error: cause instanceof HttpError ? cause.status : 'network',
          })
        }
      }
    } finally {
      if (request.current === id) setLoading(false)
    }
  }

  useLayoutEffect(() => {
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
      searchTimer.current = null
    }
  }, [key])

  useEffect(() => {
    if (!page || defaultScopeChecked.current) return
    if (
      params.has('scope') ||
      params.has('view') ||
      params.has('floor') ||
      urlSearch
    ) {
      defaultScopeChecked.current = true
      return
    }
    if (
      query.assigned_to_me &&
      page.header.counts.WAITING === 0 &&
      page.header.counts.INCOMPLETE === 0
    ) {
      defaultScopeChecked.current = true
      update('scope', 'all')
    }
  }, [page, params, query.assigned_to_me, update, urlSearch])

  const header = page?.header ?? (completedId ? null : lastHeader)
  const counts = header?.counts
  const active =
    page?.items.filter((item) => item.status !== 'COMPLETED') ?? []
  const done = page?.items.filter((item) => item.status === 'COMPLETED') ?? []
  const activeFilterSummary = [
    !query.assigned_to_me ? '全部人員' : '',
    query.view
      ? query.view === 'WAITING'
        ? pendingLabel
        : query.view === 'INCOMPLETE'
          ? SHEET_STATUS_BADGES.IN_PROGRESS.label
          : '已完成'
      : '',
    query.floor ? (query.floor === 'NONE' ? '未設定樓層' : query.floor) : '',
    urlSearch.trim() ? `關鍵字：${urlSearch.trim()}` : '',
  ].filter(Boolean)
  const projectNames = new Map(
    (page?.items ?? []).map((item) => [item.project_id, item.project_name]),
  )
  const showProjectInGroups = projectNames.size > 1
  const floors = header?.floors ?? []
  const total = floors.reduce((sum, floor) => sum + floor.count, 0)
  return (
    <>
      <div className={styles.listLead}>
        <div className={styles.titleRow}>
          <h1>
            {page
              ? query.assigned_to_me
                ? '我的查驗單'
                : '全部查驗單'
              : '查驗單'}
          </h1>
        </div>
        {counts && (
          <p className={`${styles.intro} meta-data`}>
            {!showProjectInGroups && projectNames.size === 1 && (
              <>
                <span>{projectNames.values().next().value}</span>
                {'｜'}
              </>
            )}
            <span>
              有 {counts.WAITING} 張{SHEET_STATUS_BADGES.PENDING.label}
              {counts.WAITING > 0 ? '，選一張開始填寫' : ''}
            </span>
          </p>
        )}
        {/* SHT-R88：摘要只有待補件數，尚無精確篩選；保留入口供查看已完成查驗單。 */}
        {Boolean(header?.needs_after_photos) && (
          <Button
            variant="text"
            className={styles.photoPrompt}
            onClick={() => {
              // R88：提示涵蓋所有樓層，入口也解除樓層限制。
              const next = new URLSearchParams(params)
              next.set('view', 'DONE')
              next.delete('floor')
              setParams(next)
            }}
          >
            補改善後照片 {header!.needs_after_photos} 件
          </Button>
        )}
      </div>
      {typeof notice === 'string' && !completedId && (
        <Notice>
          {notice.includes('已暫存') && unuploadedCount > 0
            ? `還有${unuploadedCount}張照片未上傳`
            : notice}
        </Notice>
      )}
      <FailedUploads />
      <div className={styles.filterSummaryRow}>
        <details
          className={styles.filterPanel}
          open={wide || filterOpen}
          onToggle={(event) => setFilterOpen(event.currentTarget.open)}
        >
          <summary>
            查驗單篩選與搜尋
            {activeFilterSummary.length > 0 &&
              `（${activeFilterSummary.join('、')}）`}
          </summary>
          <div className={styles.filters}>
            <SegmentedFilter
              label="查驗單範圍"
              value={query.assigned_to_me ? 'mine' : 'all'}
              options={[
                { value: 'mine', label: '我的' },
                { value: 'all', label: '全部人員' },
              ]}
              onChange={(value) => update('scope', value)}
            />
            <ChipFilter
              label="查驗單狀態"
              value={query.view ?? ''}
              options={[
                {
                  value: 'WAITING',
                  label: pendingLabel,
                  count: counts?.WAITING,
                },
                {
                  value: 'INCOMPLETE',
                  label: SHEET_STATUS_BADGES.IN_PROGRESS.label,
                  count: counts?.INCOMPLETE,
                },
                { value: 'DONE', label: '已完成', count: counts?.DONE },
              ]}
              onChange={(value) =>
                update('view', value === query.view ? '' : value)
              }
            />
          </div>
          <div className={styles.extraFilters}>
            <label className={styles.search} ref={searchHost}>
              <span className="visually-hidden">搜尋查驗單</span>
              <Input
                type="search"
                defaultValue={urlSearch}
                placeholder="搜尋分項名稱或位置"
                onCompositionStart={() => {
                  composing.current = true
                  if (searchTimer.current) clearTimeout(searchTimer.current)
                }}
                onCompositionEnd={(event) => {
                  composing.current = false
                  scheduleSearch(event.currentTarget.value)
                }}
                onChange={(event) => {
                  if (composing.current) return
                  scheduleSearch(event.target.value)
                }}
              />
            </label>
            <ChipFilter
              label="樓層"
              value={query.floor ?? ''}
              options={[
                { value: '', label: '全部樓層', count: total },
                ...floors
                  .toSorted((a, b) => orderFloors(a.floor, b.floor))
                  .map((item) => ({
                    value: item.floor ?? 'NONE',
                    label: item.floor ?? '未設定樓層',
                    count: item.count,
                  })),
              ]}
              onChange={(value) => update('floor', value)}
            />
          </div>
        </details>
        {(query.view || query.floor || urlSearch.trim()) && (
          <Button
            type="button"
            variant="text"
            aria-label="清除查驗單篩選"
            onClick={clearFilters}
          >
            清除
          </Button>
        )}
      </div>
      {loading && !page && (
        <Notice variant="info" autoReveal={false}>
          正在載入查驗單…
        </Notice>
      )}
      {error === 403 ? (
        <AccessDeniedPage />
      ) : error ? (
        <EmptyState
          kind="error"
          subject="查驗單"
          description="無法載入查驗單，請再試一次。"
          action={{
            label: '重新載入',
            onClick: () => {
              if (page) void loadMore()
              else {
                setError(null)
                setLoading(true)
                setRetry((value) => value + 1)
              }
            },
          }}
        />
      ) : null}
      {page && error !== 403 && (
        <>
          {active.length > 0 && (
            <GroupedSheets
              items={active}
              onLeave={remember}
              showAssignee={!query.assigned_to_me}
              showProjectName={showProjectInGroups}
            />
          )}
          {!page.items.length && (
            <EmptyState
              kind="empty"
              subject="查驗單"
              title={
                query.floor ? '這個樓層沒有符合的單' : '目前沒有要填的單。'
              }
              description="可以切換樓層、範圍或清除搜尋再看看。"
              action={
                query.floor
                  ? {
                      label: '看全部樓層',
                      onClick: () => update('floor', ''),
                    }
                  : undefined
              }
            />
          )}
          {(counts?.DONE ?? 0) > 0 && !query.view && (
            <details
              className={styles.completed}
              open={completedOpen}
              onToggle={(event) => setCompletedOpen(event.currentTarget.open)}
            >
              <summary>已完成（{counts?.DONE} 張）</summary>
              {completedOpen &&
                (done.length ? (
                  <GroupedSheets
                    items={done}
                    onLeave={remember}
                    showAssignee={!query.assigned_to_me}
                    showProjectName={showProjectInGroups}
                  />
                ) : (
                  <p>這頁尚無已完成的單。</p>
                ))}
            </details>
          )}
          {query.view === 'DONE' &&
            (done.length ? (
              <GroupedSheets
                items={done}
                onLeave={remember}
                showAssignee={!query.assigned_to_me}
                showProjectName={showProjectInGroups}
              />
            ) : (
              <p>這頁尚無已完成的單。</p>
            ))}
          {page.next_cursor && (
            <div>
              <Button loading={loading} onClick={() => void loadMore()}>
                載入更多
              </Button>
              {loadMoreError && (
                <Notice variant="error">
                  載入更多失敗，請再試一次。{' '}
                  <Button onClick={() => void loadMore()}>重新載入</Button>
                </Notice>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
}

function GroupedSheets({
  items,
  onLeave,
  showAssignee,
  showProjectName,
}: {
  showAssignee: boolean
  showProjectName: boolean
  items: FieldSheet[]
  onLeave: () => void
}) {
  const location = useLocation()
  const groups = new Map<string, FieldSheet[]>()
  for (const item of items) {
    const key = `${item.project_id}:${item.zone?.floor ?? 'NONE'}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return (
    <div className={styles.groups}>
      {[...groups]
        .sort(
          ([, a], [, b]) =>
            a[0].project_name.localeCompare(b[0].project_name, 'zh-Hant') ||
            orderFloors(a[0].zone?.floor ?? null, b[0].zone?.floor ?? null),
        )
        .map(([key, sheets]) => (
          <section key={key} className={styles.group}>
            <h2 className="group-heading">
              <span>{sheets[0].zone?.floor ?? '未設定樓層'}</span>
              <span className="group-heading-count">· {sheets.length} 張</span>
              {showProjectName && (
                <span className="group-heading-count">
                  {sheets[0].project_name}
                </span>
              )}
            </h2>
            <div className={styles.cards}>
              {sheets.map((sheet) => (
                <Card key={sheet.id} className={styles.card}>
                  <Link
                    to={sheetPath(sheet.id, location.search)}
                    className={`${styles.cardBody} meta-data`}
                    onClick={onLeave}
                  >
                    <h3 className="card-name">
                      {sheet.name || '未命名查驗單'}
                    </h3>
                    <div className={styles.badges}>
                      <SheetBadges sheet={sheet} />
                    </div>
                    <p>
                      {[
                        SHEET_TYPES[sheet.inspection_type],
                        sheet.system.name,
                        sheet.zone?.name,
                        sheet.location_text,
                      ]
                        .filter(Boolean)
                        .join('｜')}
                    </p>
                    <div className={styles.progress}>
                      <strong>
                        已填 {sheet.progress.complete_count}/
                        {sheet.progress.point_count} 項
                      </strong>
                      {sheet.due_date && <span>預定 {sheet.due_date}</span>}
                    </div>
                    {showAssignee && sheet.assignee && (
                      // ADM-R90：資料層加入 is_active 後，在此人員列顯示停用提醒。
                      <p>派給 {sheet.assignee.name_zh}</p>
                    )}
                  </Link>
                  <div className={styles.cardAction}>
                    <StartAction task={sheet} onLeave={onLeave} />
                  </div>
                </Card>
              ))}
            </div>
          </section>
        ))}
    </div>
  )
}

function FailedUploads() {
  const failed = useFailedUploads()
  const [confirming, setConfirming] = useState<string | null>(null)
  if (!failed.total) return null
  return (
    <details className={styles.failed}>
      <summary>有 {failed.total} 張照片傳不上去</summary>
      {failed.groups.map((group) => (
        <div key={group.taskId}>
          <h2>{group.taskLabel || '查驗單照片'}</h2>
          {group.entries.map((entry) => (
            <div className={styles.upload} key={entry.localId}>
              <img
                src={entry.previewUrl}
                alt={entry.targetText || '待處理照片'}
              />
              <div>
                <strong>
                  {!entry.target?.itemId ? (
                    <Link
                      to={routePath(ROUTES.fieldSheetDeficiencies, {
                        id: entry.taskId,
                      })}
                    >
                      {entry.itemTitle}（查看缺失與處置）
                    </Link>
                  ) : (
                    entry.itemTitle
                  )}
                </strong>
                {entry.targetText && <p>{entry.targetText}</p>}
                <p>{entry.message}</p>
                <div className={styles.uploadActions}>
                  {entry.status === 'failed' && (
                    <Button onClick={() => failed.resend(entry.localId)}>
                      再試一次
                    </Button>
                  )}
                  <Button onClick={() => setConfirming(entry.localId)}>
                    捨棄
                  </Button>
                  {confirming === entry.localId && (
                    <ConfirmBox
                      title="捨棄這張照片？"
                      cancelLabel="取消"
                      confirmLabel="捨棄變更"
                      variant="danger"
                      onCancel={() => setConfirming(null)}
                      onConfirm={() => {
                        failed.abandon(entry.localId)
                        setConfirming(null)
                      }}
                    >
                      <p>
                        這張照片還沒有上傳。捨棄後無法找回，需要時請重新拍攝。
                      </p>
                    </ConfirmBox>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </details>
  )
}
