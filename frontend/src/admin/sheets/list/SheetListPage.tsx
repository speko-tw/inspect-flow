import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router'

import {
  Badge,
  BadgeRow,
  BottomBar,
  Button,
  ChipFilter,
  DataTable,
  EmptyState,
  RowActions,
  StatusLine,
  type DataColumn,
  NoBreak,
  keepTogether,
} from '../../../components'
import {
  batchesApi,
  sheetsApi,
  systemsApi,
  zonesApi,
  type BatchItem,
  type Sheet,
  type SheetListQuery,
  type SheetStats,
  type SystemOption,
  type ZoneItem,
} from '../../../sheets'
import { PageHeader } from '../../../components/PageHeader'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import { listProjectMembers, type ProjectMember } from '../../projects/api'
import {
  locationLabel,
  nextStep,
  selectableKind,
  TYPE_LABELS,
  sheetStatusLabel,
  sheetStatusVariant,
} from '../sheetFacts'
import { sheetError, sheetsReady } from '../resources'
import '../sheets.css'
import { listMemory, clearSheetListMemory, type ListData } from '../listMemory'
export { clearSheetListMemory } from '../listMemory'

const VIEWS = [
  ['ALL', '全部'],
  ['DRAFT', '草稿'],
  ['PENDING', '待填'],
  ['IN_PROGRESS', '進行中'],
  ['DEFICIENCY_OPEN', '已查完缺失待處理'],
  ['OVERDUE', '逾期'],
  ['COMPLETED_CLEAN', '已完成'],
] as const
const FILTERS = [
  ['inspection_type', '類型'],
  ['system_name', '系統'],
  ['assignee_id', '負責人'],
  ['view', '狀態'],
  ['q', '搜尋'],
  ['dispatched_by_me', '只看我派的'],
  ['in_report', '報告'],
  ['batch_id', '批次'],
  ['zone_id', '位置'],
  ['name_exact', '分項名稱'],
] as const

/** 網址只轉成查詢參數，篩選與排序均交給資料層（SHT-R80）。 */
export function listQuery(params: URLSearchParams): SheetListQuery {
  const query: Record<string, string | boolean | number> = {
    sort: 'BY_SYSTEM',
    limit: 50,
  }
  const aliases: Record<string, string> = {
    type: 'inspection_type',
    system: 'system_name',
    assignee: 'assignee_id',
    batch: 'batch_id',
    zone: 'zone_id',
  }
  for (const [key, value] of params) {
    const name = aliases[key] ?? key
    if (FILTERS.some(([field]) => field === name) && value) {
      query[name] = name === 'dispatched_by_me' ? value === 'true' : value
    }
  }
  // 已作廢一律在按需讀取的收合區，不混入主要清單。
  if (query.view === 'VOIDED') query.view = 'ALL'
  return query as SheetListQuery
}

/** 內業清單：伺服器統計晶片、系統分組及跨篩選保留的批次選取。 */
export default function SheetListPage({
  canCreate = false,
  cacheOwner = '',
}: {
  canCreate?: boolean
  cacheOwner?: string
}) {
  const { projectId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const queryKey = JSON.stringify(listQuery(params))
  const location = useLocation()
  const currentQuery = useRef(queryKey)
  useLayoutEffect(() => {
    currentQuery.current = queryKey
  }, [queryKey])
  const memoryKey = `${cacheOwner}:${projectId}:${queryKey}`
  const returning = Boolean(
    (
      location.state as {
        restoreSheetList?: boolean
      } | null
    )?.restoreSheetList,
  )
  const [restored, setRestored] = useState(() => {
    const entry = listMemory.get(memoryKey)
    return entry && (returning || entry.locationKey === location.key)
      ? entry
      : undefined
  })
  const restorationActive = Boolean(
    restored &&
    restored.data.key === queryKey &&
    (returning || restored.locationKey === location.key),
  )
  const [reload, setReload] = useState(0)
  const [data, setData] = useState<ListData | null>(restored?.data ?? null)
  const [error, setError] = useState('')
  const [errorRequest, setErrorRequest] = useState(0)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(new Map<string, Sheet>())
  const [voided, setVoided] = useState<Sheet[]>([])
  const [voidCursor, setVoidCursor] = useState<string | null>(null)
  const [voidOpen, setVoidOpen] = useState(false)
  const [voidKey, setVoidKey] = useState('')
  const voidLoaded = voidKey === queryKey
  const [dialog, setDialog] = useState<
    'dispatch' | 'delete' | 'restore' | null
  >(null)
  const [target, setTarget] = useState<Sheet | null>(null)
  const [assignee, setAssignee] = useState('')
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [options, setOptions] = useState<{
    systems: SystemOption[]
    zones: ZoneItem[]
    batches: BatchItem[]
  }>({ systems: [], zones: [], batches: [] })
  const rows = data?.key === queryKey ? data.rows : []
  const stats = data?.key === queryKey ? data.stats : null
  const base = `/projects/${projectId}/sheets`
  const chosen = [...selected.values()]
  const dispatchable = chosen.filter((s) => selectableKind(s) === 'dispatch')
  const reportable = chosen.filter((s) => selectableKind(s) === 'report')
  const hidden = chosen.filter((s) => !rows.some((r) => r.id === s.id)).length
  const activeFilters = FILTERS.filter(([key]) => {
    const value = listQuery(params)[key]
    return Boolean(value) && value !== 'ALL'
  })

  const nextInstruction =
    data?.key !== queryKey
      ? error
        ? '按「重新載入」再試一次'
        : '載入中，請稍候'
      : rows.length
        ? '點名稱'
        : activeFilters.length
          ? '清除篩選'
          : canCreate
            ? '按「＋ 開查驗單」'
            : '請找專案經理確認'

  useEffect(() => {
    listMemory.delete(memoryKey)
  }, [restored, memoryKey])

  useLayoutEffect(() => {
    if (restored && restorationActive) window.scrollTo(0, restored.scrollY)
  }, [restored, restorationActive, queryKey])

  useEffect(() => {
    if (restorationActive && reload === 0 && restored) return
    let active = true
    const query = JSON.parse(queryKey) as SheetListQuery
    const filters = { ...query }
    delete filters.view
    delete filters.sort
    delete filters.limit
    void sheetsReady
      .then(() =>
        Promise.allSettled([
          sheetsApi.list(projectId, query),
          sheetsApi.stats(projectId, filters),
        ]),
      )
      .then(([page, counts]) => {
        if (active) {
          if (page.status === 'rejected') {
            setError(sheetError(page.reason))
            return
          }
          setData({
            key: queryKey,
            rows: page.value.items,
            stats: counts.status === 'fulfilled' ? counts.value : null,
            cursor: page.value.next_cursor,
          })
          setError(
            counts.status === 'rejected'
              ? '暫時無法讀取張數，查驗單仍可查看。請重新載入。'
              : '',
          )
        }
      })
      .catch((e: unknown) => {
        if (active) setError(sheetError(e))
      })
    return () => {
      active = false
    }
  }, [projectId, queryKey, reload, restorationActive, restored])

  useEffect(() => {
    let active = true
    void sheetsReady
      .then(() =>
        Promise.all([
          systemsApi.list(projectId),
          zonesApi.list(projectId),
          batchesApi.list(projectId),
        ]),
      )
      .then(([systems, zones, batches]) => {
        if (active)
          setOptions({
            systems: systems.items,
            zones: zones.items,
            batches: batches.items,
          })
      })
      .catch((e: unknown) => {
        if (active) setError(sheetError(e))
      })
    return () => {
      active = false
    }
  }, [projectId])

  function filter(key: string, value: string) {
    setRestored(undefined)
    setErrorRequest(0)
    setReload(0)
    const next = new URLSearchParams(params)
    const aliases: Record<string, string> = {
      inspection_type: 'type',
      system_name: 'system',
      assignee_id: 'assignee',
      batch_id: 'batch',
      zone_id: 'zone',
    }
    if (aliases[key]) next.delete(aliases[key])
    if (value && value !== 'ALL') next.set(key, value)
    else next.delete(key)
    next.delete('cursor')
    setParams(next)
  }

  function clearFilters() {
    setRestored(undefined)
    setReload(0)
    setErrorRequest(0)
    setParams({})
  }

  function conditionLabel(key: string): string {
    const value = String(listQuery(params)[key as keyof SheetListQuery] ?? '')
    if (key === 'inspection_type')
      return TYPE_LABELS[value as keyof typeof TYPE_LABELS] ?? '指定類型'
    if (key === 'view' && value === 'COMPLETED')
      return '已完成（含缺失待處理）'
    if (key === 'view')
      return VIEWS.find(([id]) => id === value)?.[1] ?? '全部'
    if (key === 'in_report')
      return value === 'NONE' ? '尚未收錄' : '已收進報告'
    if (key === 'dispatched_by_me') return '已套用'
    if (key === 'assignee_id')
      return value === 'NONE'
        ? '未指派'
        : (stats?.by_assignee.find((p) => p.id === value)?.name_zh ??
            '指定負責人')
    if (key === 'batch_id')
      return options.batches.find((b) => b.id === value)?.name ?? '指定批次'
    if (key === 'zone_id')
      return options.zones.find((z) => z.id === value)?.name ?? '指定位置'
    return value
  }

  async function loadMore(isVoided = false) {
    setErrorRequest((n) => n + 1)
    setBusy(true)
    try {
      const page = await sheetsApi.list(projectId, {
        ...listQuery(params),
        ...(isVoided ? { view: 'VOIDED' } : {}),
        cursor: isVoided ? voidCursor : data?.cursor,
      })
      if (currentQuery.current !== queryKey) return
      if (isVoided) {
        setVoided((old) => [...old, ...page.items])
        setVoidCursor(page.next_cursor)
      } else
        setData((old) =>
          old?.key === queryKey
            ? {
                ...old,
                rows: [...old.rows, ...page.items],
                cursor: page.next_cursor,
              }
            : old,
        )
    } catch (e) {
      setError(sheetError(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!voidOpen) return
    let active = true
    void sheetsReady
      .then(() =>
        sheetsApi.list(projectId, {
          ...(JSON.parse(queryKey) as SheetListQuery),
          view: 'VOIDED',
        }),
      )
      .then((page) => {
        if (active) {
          setVoided(page.items)
          setVoidCursor(page.next_cursor)
          setVoidKey(queryKey)
        }
      })
      .catch((e: unknown) => {
        if (active) setError(sheetError(e))
      })
    return () => {
      active = false
    }
  }, [voidOpen, projectId, queryKey, reload])

  async function askDispatch(sheet?: Sheet) {
    setError('')
    setErrorRequest((n) => n + 1)
    setTarget(sheet ?? null)
    setAssignee(sheet?.assignee?.id ?? '')
    setDialog('dispatch')
    try {
      setMembers(await listProjectMembers(projectId))
    } catch (e) {
      setError(sheetError(e))
    }
  }

  function toggle(sheet: Sheet) {
    setSelected((old) => {
      const next = new Map(old)
      if (next.has(sheet.id)) next.delete(sheet.id)
      else next.set(sheet.id, sheet)
      return next
    })
  }

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      if (dialog === 'delete' && target) {
        await sheetsApi.remove(target.id)
        setSelected((old) => {
          const next = new Map(old)
          next.delete(target.id)
          return next
        })
        setNotice('已刪除查驗單。')
      } else if (dialog === 'restore' && target) {
        await sheetsApi.restore(target.id)
        setNotice('已恢復查驗單。')
      } else {
        const ids = target ? [target.id] : dispatchable.map((s) => s.id)
        await sheetsApi.dispatchBatch(projectId, {
          task_ids: ids,
          assignee_id: assignee,
        })
        setSelected(
          (old) => new Map([...old].filter(([id]) => !ids.includes(id))),
        )
        setNotice(`已派出 ${ids.length} 張查驗單。`)
      }
      clearSheetListMemory()
      setRestored(undefined)
      setDialog(null)
      setReload((n) => n + 1)
    } catch (e) {
      setError(sheetError(e))
    } finally {
      setBusy(false)
    }
  }

  const columns: DataColumn<Sheet>[] = [
    {
      key: 'name',
      label: '分項名稱',
      card: 'title',
      render: (s) => (
        <>
          <div
            className={
              s.name.length > 26
                ? 'sheet-row-title sheet-long-title'
                : 'sheet-row-title'
            }
          >
            {selectableKind(s) && (
              <label className="sheet-select-control">
                <input
                  type="checkbox"
                  aria-label={`選取 ${s.name}｜${locationLabel(s)}`}
                  checked={selected.has(s.id)}
                  onChange={() => toggle(s)}
                />
              </label>
            )}
            <Link
              className="sheet-row-link"
              to={`${base}/${s.id}`}
              state={{ returnTo: base + '?' + params }}
              onClick={(event) => {
                if (
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.altKey ||
                  event.shiftKey
                )
                  return
                if (data)
                  listMemory.set(memoryKey, {
                    data,
                    scrollY: window.scrollY,
                    locationKey: location.key,
                  })
              }}
            >
              {s.name}
            </Link>
          </div>
          <div className="sheet-row-meta">
            <small className="sheet-subline">
              {s.checklist.title}｜{locationLabel(s)}
              {s.intake?.delivery_no && (
                <>
                  ｜<NoBreak>{s.intake.delivery_no}</NoBreak>
                </>
              )}
              {s.cancelled?.reason && `｜原因：${s.cancelled.reason}`}
            </small>
          </div>
        </>
      ),
    },
    {
      key: 'type',
      label: '類型',
      card: 'tags',
      fit: true,
      render: (s) => <Badge>{TYPE_LABELS[s.inspection_type]}</Badge>,
    },
    {
      key: 'system',
      label: '系統',
      card: 'tags',
      className: 'sheet-mobile-tag',
      render: (s) => <Badge>{s.system.name}</Badge>,
    },
    {
      key: 'assignee',
      label: '負責人',
      card: 'tags',
      fit: true,
      render: (s) => <Badge>{s.assignee?.name_zh ?? '未指派'}</Badge>,
    },
    {
      key: 'status',
      label: '狀態',
      card: 'status',
      fit: true,
      render: (s) => (
        <BadgeRow>
          <Badge variant={sheetStatusVariant(s)}>{sheetStatusLabel(s)}</Badge>
          {s.overdue.is_overdue && (
            <Badge variant="danger">逾期 {s.overdue.days} 天</Badge>
          )}
        </BadgeRow>
      ),
    },
    {
      key: 'next',
      label: '下一步',
      card: 'action',
      render: (s) => (
        <>
          <span>{keepTogether(nextStep(s))}</span>
          {s.allowed_actions.includes('restore') && (
            <RowActions>
              <Button
                onClick={() => {
                  setTarget(s)
                  setDialog('restore')
                }}
              >
                恢復
              </Button>
            </RowActions>
          )}
          {s.status === 'DRAFT' && (
            <RowActions>
              {s.allowed_actions.includes('dispatch') && (
                <Button onClick={() => void askDispatch(s)}>派出</Button>
              )}
              {s.allowed_actions.includes('delete') && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setTarget(s)
                    setDialog('delete')
                  }}
                >
                  刪除草稿
                </Button>
              )}
            </RowActions>
          )}
        </>
      ),
    },
  ]

  return (
    <section className="sheets-page sheet-list">
      <PageHeader
        title="查驗單"
        action={
          canCreate && (
            <Link
              className={
                selected.size || (data?.key === queryKey && !rows.length)
                  ? 'btn'
                  : 'btn btn-primary'
              }
              to={`${base}/new`}
            >
              ＋ 開查驗單
            </Link>
          )
        }
      />
      <p className="sheet-intro">
        查驗單＝這一次要查的一張單；檢查表＝事先印好的表。
      </p>
      <StatusLine
        now={stats && `共 ${stats.total} 張，${stats.by_view.PENDING} 張待填`}
        next={nextInstruction}
      />
      {notice && <Notice variant="success">{notice}</Notice>}
      {error && !dialog && (
        <Notice
          variant="error"
          autoReveal={errorRequest > 0}
          requestKey={errorRequest}
        >
          {error}{' '}
          <Button
            onClick={() => {
              setRestored(undefined)
              setErrorRequest((n) => n + 1)
              setReload((n) => n + 1)
            }}
          >
            重新載入
          </Button>
        </Notice>
      )}
      <details
        className="sheet-filters"
        open={window.innerWidth >= 640 || undefined}
      >
        <summary>篩選（{activeFilters.length}）</summary>
        <div className="sheet-filter-layout">
          <ChipFilter
            label="狀態"
            value={params.get('view') ?? 'ALL'}
            onChange={(v) => filter('view', v)}
            options={VIEWS.filter(
              ([v]) => v !== 'DRAFT' || stats?.by_view.DRAFT != null,
            ).map(([value, label]) => ({
              value,
              label,
              count:
                value === 'ALL'
                  ? stats?.total
                  : (stats?.by_view[value] ?? undefined),
            }))}
          />
          <ChipFilter
            label="類型"
            value={String(listQuery(params).inspection_type ?? '')}
            onChange={(v) => filter('inspection_type', v)}
            options={[
              { value: '', label: '全部類型' },
              ...Object.entries(TYPE_LABELS).map(([value, label]) => ({
                value,
                label,
                count: stats?.by_type[value as keyof SheetStats['by_type']],
              })),
            ]}
          />
          <div className="sheet-filter-fields">
            <label>
              系統
              <select
                value={String(listQuery(params).system_name ?? '')}
                onChange={(e) => filter('system_name', e.target.value)}
              >
                <option value="">全部系統</option>
                {options.systems.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
              </select>
            </label>
            <label>
              負責人
              <select
                value={String(listQuery(params).assignee_id ?? '')}
                onChange={(e) => filter('assignee_id', e.target.value)}
              >
                <option value="">全部負責人</option>
                <option value="NONE">未指派</option>
                {stats?.by_assignee
                  .filter((p) => p.id)
                  .map((p) => (
                    <option key={p.id} value={p.id ?? ''}>
                      {p.name_zh}
                    </option>
                  ))}
              </select>
            </label>
            <label className="sheet-search">
              搜尋
              <input
                type="search"
                value={params.get('q') ?? ''}
                placeholder="分項名稱、檢查表、位置、送貨單號"
                onChange={(e) => filter('q', e.target.value)}
              />
            </label>
            <label className="sheet-check">
              <input
                type="checkbox"
                checked={params.get('dispatched_by_me') === 'true'}
                onChange={(e) =>
                  filter('dispatched_by_me', e.target.checked ? 'true' : '')
                }
              />
              只看我派的
            </label>
          </div>
          <details className="sheet-more-filters">
            <summary>
              更多篩選
              {activeFilters.some(([key]) =>
                ['batch_id', 'zone_id', 'in_report'].includes(key),
              ) &&
                `（${
                  activeFilters.filter(([key]) =>
                    ['batch_id', 'zone_id', 'in_report'].includes(key),
                  ).length
                }）`}
            </summary>
            <div className="sheet-extra-fields">
              <label>
                批次
                <select
                  value={String(listQuery(params).batch_id ?? '')}
                  onChange={(e) => filter('batch_id', e.target.value)}
                >
                  <option value="">全部批次</option>
                  {options.batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                位置
                <select
                  value={String(listQuery(params).zone_id ?? '')}
                  onChange={(e) => filter('zone_id', e.target.value)}
                >
                  <option value="">全部位置</option>
                  {options.zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                報告
                <select
                  value={params.get('in_report') ?? ''}
                  onChange={(e) => filter('in_report', e.target.value)}
                >
                  <option value="">不限</option>
                  <option value="NONE">尚未收錄</option>
                  <option value="ANY">已收進報告</option>
                </select>
              </label>
            </div>
          </details>
        </div>
      </details>
      {activeFilters.length > 0 && (
        <div className="sheet-condition-row" aria-label="已套用條件">
          {activeFilters.map(([key, label]) => (
            <Button key={key} onClick={() => filter(key, '')}>
              移除{label}：{conditionLabel(key)} ×
            </Button>
          ))}
          <Button variant="text" onClick={clearFilters}>
            清除篩選
          </Button>
        </div>
      )}
      {!data && !error && <EmptyState kind="loading" subject="查驗單" />}
      {data?.key === queryKey && rows.length === 0 && (
        <EmptyState
          kind={activeFilters.length ? 'filtered' : 'empty'}
          subject="查驗單"
          title={
            activeFilters.length ? '這個範圍沒有查驗單。' : '還沒有查驗單。'
          }
          action={
            activeFilters.length
              ? { label: '清除篩選', onClick: clearFilters }
              : canCreate
                ? {
                    label: '＋ 開第一張查驗單',
                    onClick: () => navigate(`${base}/new`),
                  }
                : undefined
          }
        />
      )}
      <div className="sheet-results">
        {rows.some((s) => selectableKind(s)) && (
          <p className="sheet-selection-help">
            可以勾選多張一起處理：草稿一起派出（
            {rows.filter((s) => selectableKind(s) === 'dispatch').length}
            張可勾）；已完成、還沒收進報告的一起做成報告（
            {rows.filter((s) => selectableKind(s) === 'report').length}
            張可勾）。
          </p>
        )}
        {[...new Set(rows.map((s) => s.system.name))].map((system) => {
          const count = stats?.by_system.find((s) => s.name === system)
          return (
            <section className="sheet-system" key={system}>
              <h2>
                {system}{' '}
                <small>
                  {count
                    ? `${count.done}/${count.total} 完成`
                    : '張數暫時無法取得'}
                </small>
                {!!count?.draft && (
                  <small>另有 {count.draft} 張草稿，還沒派出</small>
                )}
              </h2>
              <DataTable
                label={`${system}查驗單`}
                columns={columns}
                rows={rows.filter((s) => s.system.name === system)}
                rowKey={(s) => s.id}
              />
            </section>
          )
        })}
      </div>
      {data?.cursor && (
        <Button loading={busy} onClick={() => void loadMore()}>
          載入更多
        </Button>
      )}
      {rows.some((s) => selectableKind(s)) && (
        <RowActions>
          <Button
            onClick={() =>
              setSelected(
                (old) =>
                  new Map([
                    ...old,
                    ...rows
                      .filter((s) => selectableKind(s))
                      .map((s) => [s.id, s] as const),
                  ]),
              )
            }
          >
            全選這 {rows.filter((s) => selectableKind(s)).length} 張
          </Button>
          {selected.size > 0 && (
            <Button onClick={() => setSelected(new Map())}>取消全選</Button>
          )}
        </RowActions>
      )}
      {selected.size === 0 && canCreate && (
        <div className="sheet-mobile-create">
          <BottomBar>
            <Link className="btn btn-primary" to={`${base}/new`}>
              ＋ 開查驗單
            </Link>
          </BottomBar>
        </div>
      )}
      {selected.size > 0 && (
        <BottomBar
          note={
            <>
              <span>
                已選 {selected.size} 張
                {hidden > 0 && `（其中 ${hidden} 張被篩選隱藏）`}
              </span>{' '}
              <span>
                草稿 {dispatchable.length} 張・可出報告 {reportable.length} 張
              </span>
            </>
          }
        >
          {reportable.length > 0 && (
            <Button
              variant={dispatchable.length ? 'secondary' : 'primary'}
              onClick={() =>
                navigate(
                  `/projects/${projectId}/reports/new?` +
                    new URLSearchParams({
                      sheets: reportable.map((s) => s.id).join(','),
                      return: base + '?' + params,
                    }),
                )
              }
            >
              做成報告
            </Button>
          )}
          {dispatchable.length > 0 && (
            <Button variant="primary" onClick={() => void askDispatch()}>
              一起派出
            </Button>
          )}
        </BottomBar>
      )}
      <details
        open={voidOpen}
        className="sheet-voided"
        onToggle={(e) => {
          if (e.currentTarget.open !== voidOpen)
            setVoidOpen(e.currentTarget.open)
        }}
      >
        <summary>已作廢（{stats?.voided_count ?? 0}）</summary>
        {voidOpen && (
          <>
            {busy && <EmptyState kind="loading" subject="已作廢查驗單" />}
            {voidLoaded && !voided.length && <p>沒有已作廢的查驗單。</p>}
            {voidLoaded && voided.length > 0 && (
              <DataTable
                label="已作廢查驗單"
                rows={voided}
                columns={columns}
                rowKey={(s) => s.id}
              />
            )}
            {voidLoaded && voidCursor && (
              <Button loading={busy} onClick={() => void loadMore(true)}>
                載入更多已作廢單
              </Button>
            )}
          </>
        )}
      </details>
      {dialog && (
        <ConfirmBox
          role="dialog"
          modal
          asForm
          title={
            dialog === 'dispatch'
              ? '派給誰？'
              : dialog === 'restore'
                ? '恢復這張查驗單？'
                : '刪除這張查驗單？'
          }
          variant={dialog === 'delete' ? 'danger' : 'neutral'}
          confirmLabel={
            dialog === 'dispatch'
              ? '確認派出'
              : dialog === 'restore'
                ? '確認恢復'
                : '確認刪除'
          }
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={confirm}
        >
          {dialog === 'dispatch' ? (
            <label>
              派給（必填）
              <select
                required
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              >
                <option value="">請選擇</option>
                {members
                  .filter(
                    (m) => m.is_effectively_active && m.role_id !== 'viewer',
                  )
                  .map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.name_zh ?? m.username}
                    </option>
                  ))}
              </select>
            </label>
          ) : dialog === 'restore' ? (
            <p>恢復後回到作廢前的狀態，重新計入進度。</p>
          ) : (
            <p>紀錄：這張單沒有任何紀錄。刪除後無法復原，操作紀錄會保留。</p>
          )}
          {error && <Notice variant="error">{error}</Notice>}
        </ConfirmBox>
      )}
    </section>
  )
}
