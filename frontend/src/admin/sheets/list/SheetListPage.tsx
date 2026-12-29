import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router'

import {
  BadgeRow,
  OverdueBadge,
  SheetStatusBadge,
  BottomBar,
  Button,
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
  SheetsApiError,
  zonesApi,
  type BatchItem,
  type Sheet,
  type SheetListQuery,
  type SystemOption,
  type ZoneItem,
} from '../../../sheets'
import SheetListFilters from './SheetListFilters'
import SheetListDialog from './SheetListDialog'
import SheetSelection from './SheetSelection'
import { FILTERS, listQuery } from './listFilters'
import { useWideSheetLayout } from '../../../ui/useWideSheetLayout'
import { PageHeader } from '../../../components/PageHeader'
import { Notice } from '../../../ui/Notice'
import { listProjectMembers, type ProjectMember } from '../../projects/api'
import {
  locationLabel,
  nextStep,
  selectableKind,
  TYPE_LABELS,
  sheetBadgeStatus,
  PENDING_LABEL,
  VOIDED_LABEL,
} from '../sheetFacts'
import {
  isUncertainWrite,
  readError,
  sheetError,
  sheetsReady,
} from '../resources'
import '../sheets.css'
import { listMemory, clearSheetListMemory, type ListData } from '../listMemory'

/** cursor 的重疊列只保留一份，並以較新的回應更新該列。 */
function uniqueSheets(rows: Sheet[]): Sheet[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}

/** 已載入的最新事實取代勾選時快照；不同篩選的隱藏列繼續保留。 */
function reconcileSelection(old: Map<string, Sheet>, rows: Sheet[]) {
  const next = new Map(old)
  for (const row of rows) {
    if (!next.has(row.id)) continue
    if (selectableKind(row)) next.set(row.id, row)
    else next.delete(row.id)
  }
  return next
}

/** 內業清單：伺服器統計晶片、系統分組及跨篩選保留的批次選取。 */
export default function SheetListPage({
  canCreate = false,
  cacheOwner = '',
}: {
  canCreate?: boolean
  cacheOwner?: string
}) {
  const wide = useWideSheetLayout()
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
  const [dialogError, setDialogError] = useState('')
  // 寫入逾時、結果未知：對話框改提示「重新載入核對」。
  const [dialogUncertain, setDialogUncertain] = useState(false)
  const [errorRequest, setErrorRequest] = useState(0)
  const [notice, setNoticeText] = useState('')
  const [noticeVariant, setNoticeVariant] = useState<
    'success' | 'info' | 'warning'
  >('success')
  function setNotice(
    text: string,
    variant: 'success' | 'info' | 'warning' = 'success',
  ) {
    setNoticeText(text)
    setNoticeVariant(variant)
  }
  // 寫入成功後，等清單讀回再宣告完成，避免成功提示旁仍是舊狀態。
  const pendingNotice = useRef('')
  const [busy, setBusy] = useState(false)
  // 追加載入自己的忙碌狀態與請求序號：換條件後舊回應的成功、失敗與結束
  // 都不得影響新條件，也不與確認框的送出狀態互相覆蓋。
  // 以「屬於哪個查詢」記錄，換條件時自然視為不忙，不必在 effect 裡重設。
  const [moreFor, setMoreFor] = useState<string | null>(null)
  const moreBusy = moreFor === queryKey
  const moreRequest = useRef(0)
  // 世代：專案、條件或重新載入任一改變，舊的追加請求就全部失效；
  // 只比對條件字串會讓 A→B→A 往返後的舊 A 回應被當成現在的 A。
  const generation = `${projectId}\n${reload}\n${queryKey}`
  const [seenGeneration, setSeenGeneration] = useState(generation)
  if (seenGeneration !== generation) {
    setSeenGeneration(generation)
    setMoreFor(null)
  }
  useEffect(() => {
    moreRequest.current += 1
  }, [generation])
  // 單列動作遇到 409 時，在該列附近說明，不轉成批次動作。
  const [rowNoteState, setRowNote] = useState<{
    id: string
    text: string
    key: string
  } | null>(null)
  const rowNote = rowNoteState?.key === queryKey ? rowNoteState : null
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
  // 名冊重試：按「重新載入」或名冊旁的提示時加一。
  const [rosterReload, setRosterReload] = useState(0)
  const [rosterFailed, setRosterFailed] = useState(false)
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
      : dispatchable.length > 50
        ? '派出一次最多 50 張；目前選取 ' +
          `${dispatchable.length} 張草稿，` +
          '請取消部分勾選後再按「一起派出」'
        : rows.length
          ? dispatchable.length
            ? `按「一起派出」派出 ${dispatchable.length} 張草稿`
            : reportable.length
              ? `按「做成報告」收錄 ${reportable.length} 張已完成查驗單`
              : rows.some((row) => selectableKind(row) === 'dispatch')
                ? '勾選草稿後派出，讓現場開始填寫'
                : rows.some((row) => selectableKind(row) === 'report')
                  ? '勾選已完成查驗單後做成報告'
                  : '點名稱查看進度與可做的動作'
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
    // 統計的類型、系統、負責人張數要套用目前的狀態（view 也是一個維度），
    // 所以 view 一併帶上；清單的排序與分頁不用。
    const filters = { ...query }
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
            setError(readError(page.reason))
            if (pendingNotice.current)
              setNotice(
                '派出已登記，但最新清單尚未讀到，請重新載入。',
                'warning',
              )
            return
          }
          if (pendingNotice.current) {
            setNotice(pendingNotice.current)
            pendingNotice.current = ''
          }
          setSelected((old) => reconcileSelection(old, page.value.items))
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
        if (active) setError(readError(e))
      })
    return () => {
      active = false
    }
  }, [projectId, queryKey, reload, restorationActive, restored])

  // 篩選名冊（系統、位置、批次）各自保留成功的結果、各自重試；
  // 「重新載入」只補還沒載到的，不重抓已經成功的。
  const rosterLoaded = useRef({
    project: '',
    systems: false,
    zones: false,
    batches: false,
  })
  useEffect(() => {
    if (rosterLoaded.current.project !== projectId)
      rosterLoaded.current = {
        project: projectId,
        systems: false,
        zones: false,
        batches: false,
      }
    let active = true
    const loaded = rosterLoaded.current
    void sheetsReady
      .then(() =>
        Promise.allSettled([
          loaded.systems ? null : systemsApi.list(projectId),
          loaded.zones ? null : zonesApi.list(projectId),
          loaded.batches ? null : batchesApi.list(projectId),
        ]),
      )
      .then(([systems, zones, batches]) => {
        if (!active) return
        const next: Partial<typeof options> = {}
        if (systems.status === 'fulfilled' && systems.value) {
          next.systems = systems.value.items
          loaded.systems = true
        }
        if (zones.status === 'fulfilled' && zones.value) {
          next.zones = zones.value.items
          loaded.zones = true
        }
        if (batches.status === 'fulfilled' && batches.value) {
          next.batches = batches.value.items
          loaded.batches = true
        }
        setOptions((old) => ({ ...old, ...next }))
        setRosterFailed(!(loaded.systems && loaded.zones && loaded.batches))
      })
    return () => {
      active = false
    }
  }, [projectId, rosterReload])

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
    setParams(next, { replace: key === 'q' })
  }

  function clearFilters() {
    setRestored(undefined)
    setReload(0)
    setErrorRequest(0)
    setParams({})
  }

  async function loadMore(isVoided = false) {
    const request = ++moreRequest.current
    const stale = () =>
      request !== moreRequest.current || currentQuery.current !== queryKey
    setErrorRequest((n) => n + 1)
    setMoreFor(queryKey)
    try {
      const page = await sheetsApi.list(projectId, {
        ...listQuery(params),
        ...(isVoided ? { view: 'VOIDED' } : {}),
        cursor: isVoided ? voidCursor : data?.cursor,
      })
      if (stale()) return
      if (isVoided) {
        setVoided((old) => uniqueSheets([...old, ...page.items]))
        setVoidCursor(page.next_cursor)
      } else
        setData((old) =>
          old?.key === queryKey
            ? {
                ...old,
                rows: uniqueSheets([...old.rows, ...page.items]),
                cursor: page.next_cursor,
              }
            : old,
        )
    } catch (e) {
      if (!stale()) setError(sheetError(e))
    } finally {
      if (request === moreRequest.current) setMoreFor(null)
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
        if (active) setError(readError(e))
      })
    return () => {
      active = false
    }
  }, [voidOpen, projectId, queryKey, reload])

  async function askDispatch(sheet?: Sheet) {
    if (!sheet && dispatchable.length > 50) return
    setDialogError('')
    setRowNote(null)
    setErrorRequest((n) => n + 1)
    setTarget(sheet ?? null)
    setAssignee(sheet?.assignee?.id ?? '')
    setDialog('dispatch')
    try {
      setMembers(await listProjectMembers(projectId))
    } catch (e) {
      setDialogError(sheetError(e))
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
    if (
      dialog === 'dispatch' &&
      !target &&
      (!dispatchable.length || dispatchable.length > 50)
    )
      return
    // 刪除與恢復一定要有單列目標，不可落入批次派出。
    if (dialog !== 'dispatch' && !target) return
    setBusy(true)
    setDialogError('')
    setDialogUncertain(false)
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
        setNotice('已恢復查驗單。已重新計入進度。')
      } else {
        const ids = target ? [target.id] : dispatchable.map((s) => s.id)
        await sheetsApi.dispatchBatch(projectId, {
          task_ids: ids,
          assignee_id: assignee,
        })
        setSelected(
          (old) => new Map([...old].filter(([id]) => !ids.includes(id))),
        )
        pendingNotice.current = `已派出 ${ids.length} 張查驗單。現場人員會在「我的查驗單」看到。`
        setNotice('派出已登記，正在更新清單…', 'info')
      }
      clearSheetListMemory()
      setRestored(undefined)
      setDialog(null)
      setReload((n) => n + 1)
    } catch (e) {
      if (target && e instanceof SheetsApiError && e.status === 409) {
        // 單列動作的目標已失效：關閉確認框、在該列說明，由使用者重新選，
        // 不得把原框轉成批次去處理其他已勾選的單。
        const failed = target
        const action = dialog
        setSelected((old) => {
          const next = new Map(old)
          if (action === 'dispatch') next.delete(failed.id)
          return next
        })
        setRowNote({
          key: queryKey,
          id: failed.id,
          text:
            action === 'dispatch'
              ? '這張剛被別人派出，已重新載入，請重新選擇。'
              : '這張的狀態剛被別人改過，已重新載入，請確認後再操作。',
        })
        setDialog(null)
        setTarget(null)
        clearSheetListMemory()
        setRestored(undefined)
        setReload((n) => n + 1)
        return
      }
      let removed = 0
      if (
        dialog === 'dispatch' &&
        e instanceof SheetsApiError &&
        e.status === 409
      ) {
        const ids = (e.details as { task_ids?: unknown } | undefined)?.task_ids
        if (Array.isArray(ids)) {
          removed = chosen.filter((sheet) => ids.includes(sheet.id)).length
          setSelected(
            (old) => new Map([...old].filter(([id]) => !ids.includes(id))),
          )
        }
        clearSheetListMemory()
        setRestored(undefined)
        setReload((n) => n + 1)
      }
      setDialogError(
        removed
          ? `已移除 ${removed} 張狀態已變更的查驗單。請確認剩餘勾選後再派出。`
          : sheetError(e),
      )
      setDialogUncertain(isUncertainWrite(e))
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
              className="item-name"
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
            <span className="sheet-subline meta-data">
              {s.checklist.title}｜{locationLabel(s)}
              {s.intake?.delivery_no && (
                <>
                  ｜<NoBreak>{s.intake.delivery_no}</NoBreak>
                </>
              )}
              {s.cancelled?.reason && `｜原因：${s.cancelled.reason}`}
            </span>
          </div>
        </>
      ),
    },
    {
      key: 'type',
      label: '類型',
      card: 'tags',
      fit: true,
      render: (s) => <span>{TYPE_LABELS[s.inspection_type]}</span>,
    },
    {
      key: 'system',
      label: '系統',
      card: 'tags',
      className: 'sheet-mobile-tag',
      render: (s) => <span>{s.system.name}</span>,
    },
    {
      key: 'assignee',
      label: '負責人',
      card: 'tags',
      fit: true,
      render: (s) => <span>{s.assignee?.name_zh ?? '未指派'}</span>,
    },
    {
      key: 'status',
      label: '狀態',
      card: 'status',
      fit: true,
      render: (s) => (
        <BadgeRow>
          <SheetStatusBadge status={sheetBadgeStatus(s)} />
          {s.overdue.is_overdue && <OverdueBadge days={s.overdue.days} />}
        </BadgeRow>
      ),
    },
    {
      key: 'next',
      label: '下一步',
      card: 'action',
      render: (s) => (
        <div className="sheet-row-next">
          <span>{keepTogether(nextStep(s))}</span>
          {rowNote?.id === s.id && (
            <Notice variant="warning" className="sheet-row-note">
              {rowNote.text}
            </Notice>
          )}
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
        </div>
      ),
    },
  ]

  return (
    <section className="sheets-page sheet-list">
      <PageHeader
        title="查驗單"
        description="查驗單＝這次要查的單；檢查表＝先印好的表。"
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
      <StatusLine
        now={
          stats &&
          `共 ${stats.total} 張` +
            (stats.by_view.DRAFT
              ? `（含 ${stats.by_view.DRAFT} 張草稿）`
              : '') +
            `，${stats.by_view.PENDING} 張${PENDING_LABEL}`
        }
        next={nextInstruction}
      />
      {notice && <Notice variant={noticeVariant}>{notice}</Notice>}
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
              setRosterReload((n) => n + 1)
              setReload((n) => n + 1)
            }}
          >
            重新載入
          </Button>
        </Notice>
      )}
      <div className="sheet-toolbar">
        <SheetListFilters
          params={params}
          stats={stats}
          options={options}
          activeFilters={activeFilters}
          wide={wide}
          filter={filter}
          clearFilters={clearFilters}
          rosterFailed={rosterFailed}
          onRetryRoster={() => setRosterReload((n) => n + 1)}
        />
        {!wide && (
          <SheetSelection
            compact
            rows={rows}
            stats={stats}
            selected={selected}
            setSelected={setSelected}
          />
        )}
      </div>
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
        {wide && (
          <SheetSelection
            rows={rows}
            stats={stats}
            selected={selected}
            setSelected={setSelected}
          />
        )}
        {[...new Set(rows.map((s) => s.system.name))].map((system) => {
          const count = stats?.by_system.find((s) => s.name === system)
          return (
            <section className="sheet-system" key={system}>
              <h2 className="group-heading">
                {system}
                <span className="group-heading-count">
                  ·{' '}
                  {count
                    ? count.total > 0
                      ? `${count.done}/${count.total} 完成`
                      : '尚未派出'
                    : '張數暫時無法取得'}
                </span>
                {!!count?.draft && (
                  <span className="group-heading-count">
                    · 另有 {count.draft} 張草稿，還沒派出
                  </span>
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
        <Button loading={moreBusy} onClick={() => void loadMore()}>
          載入更多
        </Button>
      )}
      {selected.size > 0 && (
        <BottomBar
          note={
            <>
              {dispatchable.length > 50 && (
                <span>一次最多派出 50 張，請取消部分勾選後再派出。</span>
              )}
              <span>
                已選 {selected.size} 張
                {hidden > 0 && `（其中 ${hidden} 張被篩選隱藏）`}
              </span>{' '}
              <span>
                {dispatchable.length > 0 && (
                  <span>派出只處理草稿 {dispatchable.length} 張。</span>
                )}
                {reportable.length > 0 && (
                  <span>報告只收錄 {reportable.length} 張已完成查驗單。</span>
                )}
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
            <Button
              variant="primary"
              disabled={dispatchable.length > 50}
              onClick={() => void askDispatch()}
            >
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
        <summary>
          {VOIDED_LABEL}（{stats?.voided_count ?? 0}）
        </summary>
        {voidOpen && (
          <>
            {moreBusy && (
              <EmptyState kind="loading" subject={`${VOIDED_LABEL}查驗單`} />
            )}
            {voidLoaded && !voided.length && (
              <p>沒有{VOIDED_LABEL}的查驗單。</p>
            )}
            {voidLoaded && voided.length > 0 && (
              <DataTable
                label={`${VOIDED_LABEL}查驗單`}
                rows={voided}
                columns={columns}
                rowKey={(s) => s.id}
              />
            )}
            {voidLoaded && voidCursor && (
              <Button loading={moreBusy} onClick={() => void loadMore(true)}>
                載入更多{VOIDED_LABEL}單
              </Button>
            )}
          </>
        )}
      </details>
      {dialog && (
        <SheetListDialog
          dialog={dialog}
          busy={busy}
          target={target}
          dispatchable={dispatchable}
          assignee={assignee}
          setAssignee={setAssignee}
          members={members}
          error={dialogError}
          uncertain={dialogUncertain}
          onReload={() => {
            setDialogError('')
            setDialogUncertain(false)
            setDialog(null)
            clearSheetListMemory()
            setRestored(undefined)
            setReload((n) => n + 1)
          }}
          onCancel={() => {
            setDialogError('')
            setDialog(null)
          }}
          onConfirm={confirm}
        />
      )}
    </section>
  )
}
