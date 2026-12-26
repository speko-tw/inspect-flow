import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Link,
  matchPath,
  useLocation,
  useNavigate,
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
import { canAccessRoute, ROUTES } from '../routes'
import RouteNotFound from '../RouteNotFound'
import {
  fieldApi,
  installSheetsMockFromEnv,
  type FieldSheet,
  type FieldSheetPage,
} from '../sheets'
import { Notice } from '../ui/Notice'
import {
  fieldQuery,
  orderFloors,
  SHEET_TYPES,
  SheetBadges,
  sheetPath,
} from './FieldPage.shared'
import StartAction from './StartAction'
import TaskDetail from './TaskDetail'
import { useFailedUploads } from './uploadQueue/UploadQueueProvider'
import styles from './FieldPage.module.css'

// 只初始化一次，換頁不重設假資料；正式環境不載入 mock。
const ready = installSheetsMockFromEnv()
type Position = { pages: number; scrollY: number; completedOpen: boolean }

/** SHT-AC87、AC97：跨專案現場清單與單頁的共同外殼。 */
export default function FieldPage() {
  const { user } = useCurrentUser()
  const location = useLocation()
  const [initialized, setInitialized] = useState(false)
  const [positions] = useState(() => new Map<string, Position>())
  const [initializationError, setInitializationError] = useState(false)
  useEffect(() => {
    let active = true
    ready.then(
      () => active && setInitialized(true),
      () => active && setInitializationError(true),
    )
    return () => {
      active = false
    }
  }, [])
  const detail = matchPath(ROUTES.fieldTask.path, location.pathname)
  const list = matchPath(ROUTES.fieldTasks.path, location.pathname)
  return (
    <div className={styles.shell}>
      <AppHeader
        navItems={memberNavItems(user)}
        navLabel={user.is_admin ? '管理功能' : '我的功能'}
        user={user}
      />
      <main className={styles.page}>
        {!canAccessRoute(user, ROUTES.fieldTasks) ? (
          <AccessDeniedPage />
        ) : initializationError ? (
          <Notice variant="error">無法載入查驗單，請重新整理。</Notice>
        ) : !initialized ? (
          <p role="status">正在載入查驗單…</p>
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
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const key = location.search
  const navigationType = useNavigationType()
  const searchHost = useRef<HTMLLabelElement>(null)
  const urlSearch = params.get('q') ?? ''
  const query = fieldQuery(params)
  const restore = positions.get(key)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loadedPage, setPage] = useState<FieldSheetPage | null>(null)
  const [pending, setLoading] = useState(true)
  const [loadError, setError] = useState<number | 'network' | null>(null)
  const [retry, setRetry] = useState(0)
  const pages = useRef(1)
  const request = useRef(0)
  const [completedOpen, setCompletedOpen] = useState(
    query.view === 'DONE' || restore?.completedOpen === true,
  )
  const page = loadedKey === key ? loadedPage : null
  const error = loadedKey === key ? loadError : null
  const loading = pending || loadedKey !== key
  const notice = (location.state as { notice?: unknown } | null)?.notice

  // 網址導覽可能晚於下一個按鍵；保留原生輸入，避免回寫舊字串。
  // 外部導覽及瀏覽器返回仍以網址還原，自己的搜尋則是 REPLACE。
  useLayoutEffect(() => {
    const input = searchHost.current?.querySelector('input')
    if (input && navigationType !== 'REPLACE') {
      input.value = urlSearch
    }
  }, [urlSearch, navigationType])

  useEffect(() => {
    const id = ++request.current
    let active = true
    async function load() {
      const currentQuery = fieldQuery(new URLSearchParams(key))
      try {
        let result = await fieldApi.list(currentQuery)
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
  }, [key, navigate, restore, retry])

  function update(name: string, value: string) {
    const next = new URLSearchParams(params)
    if (name !== 'q') {
      const text = searchHost.current?.querySelector('input')?.value ?? ''
      if (text) next.set('q', text)
      else next.delete('q')
    }
    if (value) next.set(name, value)
    else next.delete(name)
    positions.delete(`?${next.toString()}`)
    setParams(next, { replace: name === 'q' })
  }

  function remember() {
    positions.set(key, {
      pages: pages.current,
      scrollY: window.scrollY,
      completedOpen,
    })
  }

  async function loadMore() {
    if (loading || !page?.next_cursor) return
    const id = request.current
    setLoading(true)
    setError(null)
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
          setError(cause instanceof HttpError ? cause.status : 'network')
        }
      }
    } finally {
      if (request.current === id) setLoading(false)
    }
  }

  const counts = page?.header.counts
  const active =
    page?.items.filter((item) => item.status !== 'COMPLETED') ?? []
  const done = page?.items.filter((item) => item.status === 'COMPLETED') ?? []
  const floors = page?.header.floors ?? []
  const total = floors.reduce((sum, floor) => sum + floor.count, 0)
  return (
    <>
      <div className={styles.titleRow}>
        <h1>我的查驗單</h1>
        {Boolean(page?.header.needs_after_photos) && (
          <p className={styles.photoHint} role="status">
            補改善後照片 {page!.header.needs_after_photos} 件
          </p>
        )}
      </div>
      {counts && (
        <p className={styles.intro}>
          有 {counts.WAITING} 張待填。點第一張開始填寫；沒待辦就休息
          {!query.assigned_to_me && (
            <span className={styles.scopeHelp}>
              全部含其他人的單；填別人的會先問一次。
            </span>
          )}
        </p>
      )}
      {typeof notice === 'string' && <Notice>{notice}</Notice>}
      <FailedUploads />
      <div className={styles.filters}>
        <SegmentedFilter
          label="查驗單範圍"
          value={query.assigned_to_me ? 'mine' : 'all'}
          options={[
            { value: 'mine', label: '我的' },
            { value: 'all', label: '全部' },
          ]}
          onChange={(value) => update('scope', value)}
        />
        <ChipFilter
          label="查驗單狀態"
          value={query.view ?? ''}
          options={[
            { value: 'WAITING', label: '待填', count: counts?.WAITING },
            {
              value: 'INCOMPLETE',
              label: '未完整',
              count: counts?.INCOMPLETE,
            },
            { value: 'DONE', label: '已完成', count: counts?.DONE },
          ]}
          onChange={(value) =>
            update('view', value === query.view ? '' : value)
          }
        />
      </div>
      <label className={styles.search} ref={searchHost}>
        <span className="visually-hidden">搜尋查驗單</span>
        <Input
          type="search"
          defaultValue={urlSearch}
          placeholder="搜尋分項名稱或位置"
          onChange={(event) => update('q', event.target.value)}
        />
      </label>
      <ChipFilter
        label="樓層"
        value={query.floor ?? ''}
        options={[
          { value: '', label: '全部', count: total },
          ...floors
            .toSorted((a, b) => orderFloors(a.floor, b.floor))
            .map((item) => ({
              value: item.floor ?? 'NONE',
              label: item.floor ?? '其他',
              count: item.count,
            })),
        ]}
        onChange={(value) => update('floor', value)}
      />
      {loading && !page && <p role="status">正在載入查驗單…</p>}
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
            <GroupedSheets items={active} onLeave={remember} />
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
              {completedOpen && (
                <GroupedSheets items={done} onLeave={remember} />
              )}
            </details>
          )}
          {query.view === 'DONE' && (
            <GroupedSheets items={done} onLeave={remember} />
          )}
          {page.next_cursor && (
            <Button loading={loading} onClick={() => void loadMore()}>
              載入更多
            </Button>
          )}
        </>
      )}
    </>
  )
}

function GroupedSheets({
  items,
  onLeave,
}: {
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
            <h2 title={sheets[0].project_name}>
              <span>
                <span>{sheets[0].project_name}</span>
              </span>
              <span>／{sheets[0].zone?.floor ?? '其他'}</span>
            </h2>
            <div className={styles.cards}>
              {sheets.map((sheet) => (
                <Card key={sheet.id} className={styles.card}>
                  <Link
                    to={sheetPath(sheet.id, location.search)}
                    className={styles.cardBody}
                    onClick={onLeave}
                  >
                    <h3>{sheet.name}</h3>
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
                    {sheet.assignee && <p>派給 {sheet.assignee.name_zh}</p>}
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
                <strong>{entry.itemTitle}</strong>
                <p>{entry.message}</p>
                <div className={styles.uploadActions}>
                  {entry.status === 'failed' && (
                    <Button onClick={() => failed.resend(entry.localId)}>
                      重試
                    </Button>
                  )}
                  <Button onClick={() => failed.abandon(entry.localId)}>
                    捨棄
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </details>
  )
}
