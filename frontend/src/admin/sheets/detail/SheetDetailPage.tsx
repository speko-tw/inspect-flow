import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import { BUTTON_COPY } from '../../../terms'

import {
  Badge,
  BadgeRow,
  OverdueBadge,
  SheetStatusBadge,
  BottomBar,
  Button,
  DangerAction,
  DangerZone,
  EmptyState,
  InfoRow,
  PageTabs,
  RowActions,
  StatusSentences,
  keepTogether,
} from '../../../components'
import {
  sheetsApi,
  zonesApi,
  systemsApi,
  batchesApi,
  type SystemOption,
  type BatchItem,
  type Phase,
  SheetsApiError,
  type CorrectionChanges,
  type Sheet,
  type SheetAction,
  type SheetDetail,
  type ZoneItem,
} from '../../../sheets'
import { PageHeader } from '../../../components/PageHeader'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { BackLink } from '../../../layout/BackLink'
import { listProjectMembers, type ProjectMember } from '../../projects/api'
import {
  nextStep,
  STATUS_LABELS,
  TYPE_LABELS,
  sheetBadgeStatus,
  VOIDED_LABEL,
} from '../sheetFacts'
import {
  isUncertainWrite,
  readError,
  sheetError,
  sheetsReady,
} from '../resources'
import '../sheets.css'
import { useWideSheetLayout } from '../../../ui/useWideSheetLayout'
import SheetActionDialog from './SheetActionDialog'
import ScrollHint from './ScrollHint'
import { DONE, type Action } from './sheetActions'
import SheetPanel from './SheetPanel'
import { useProjectBreadcrumbLabel } from '../../projectHome/ProjectSectionShell'
import { formatSheetDate } from './sheetDate'
import { clearSheetListMemory, listMemory } from '../listMemory'
import * as projectState from '../../projectHome/ProjectSectionShell'

const TABS = [
  { id: '', label: '檢查項目', panelId: 'sheet-panel' },
  { id: 'photos', label: '照片', panelId: 'sheet-panel' },
  { id: 'deficiencies', label: '缺失與處置', panelId: 'sheet-panel' },
  { id: 'log', label: '紀錄', panelId: 'sheet-panel' },
]

/** 已完成更正只送出真的變動，空白欄位用 null 清除（SHT-R46）。 */
function basics(sheet: SheetDetail): Record<string, string> {
  return {
    name: sheet.name,
    zone_id: sheet.zone?.id ?? '',
    location_text: sheet.location_text ?? '',
    arrival_date: sheet.intake?.arrival_date ?? '',
    delivery_no: sheet.intake?.delivery_no ?? '',
    received_qty: sheet.intake?.received_qty ?? '',
    received_qty_unit: sheet.intake?.received_qty_unit ?? '',
    inspection_date: sheet.inspection_date ?? '',
  }
}

/** R54：未完成單可改的欄位與已完成更正分開，避免放寬歷史單。 */
function editableBasics(sheet: SheetDetail): Record<string, string> {
  return {
    ...basics(sheet),
    system: sheet.system.name,
    phase: sheet.phase ?? '',
    due_date: sheet.due_date ?? '',
    batch_id: sheet.batch?.id ?? '',
    storage_location: sheet.intake?.storage_location ?? '',
    medium: sheet.test?.medium ?? '',
    test_pressure: sheet.test?.test_pressure ?? '',
  }
}

/** 已收進報告的單：更正基本資料不會動到已核發的報告。 */
const REPORT_NOTE =
  '已收進報告的單，更正不會改到已核發的報告；要改報告，請專案經理按「更正這份報告」。'

/** 內業單頁：網址分頁、伺服器動作提示與有原因的更正流程。 */
export default function SheetDetailPage({
  canCreate = false,
  canReadHistory = false,
  permissions = [],
  showMistakes = true,
  userId = '',
}: {
  canCreate?: boolean
  canReadHistory?: boolean
  /** 這個專案的有效權限碼，照片分頁用。 */
  permissions?: readonly string[]
  /** 是否顯示頁底「弄錯了？」；只有查閱權的人看不到。 */
  showMistakes?: boolean
  /** 處置草稿與上傳依登入者分開保存；路由層從目前使用者帶入。 */
  userId?: string
}) {
  const wide = useWideSheetLayout()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const entries = [...listMemory]
      // 直接返回時清單先消耗快取；開發期 effect 重播不算真的離開。
      queueMicrotask(() => {
        if (mounted.current) return
        for (const [key, entry] of entries) {
          if (listMemory.get(key) === entry) listMemory.delete(key)
        }
      })
    }
  }, [])
  const { projectId = '', sheetId = '' } = useParams()
  const navigate = useNavigate()
  const lifecycle = projectState.useProjectLifecycleState()
  const readOnly = lifecycle !== 'ACTIVE'
  const location = useLocation()
  const base = `/projects/${projectId}/sheets`
  const detailPath = `${base}/${sheetId}`
  const suffix = location.pathname.slice(detailPath.length).replace(/^\//, '')
  const tabs = TABS.filter((t) => t.id !== 'log' || canReadHistory)
  const tab = tabs.some((t) => t.id === suffix) ? suffix : ''
  useEffect(() => {
    const validReturn =
      (location.state as { returnTo?: string } | null)?.returnTo?.split(
        '?',
      )[0] === base
    if (!validReturn) listMemory.clear()
  }, [base, location.state])
  const [sheet, setSheet] = useState<SheetDetail | null>(null)
  // 麵包屑最後一層是這張單的名稱，不是「查驗單」。
  useProjectBreadcrumbLabel(sheet?.name ?? null)
  const [reload, setReload] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  // 寫入逾時：不知道有沒有成功，對話框改提示「重新載入核對」。
  const [uncertain, setUncertain] = useState(false)
  // 已有畫面資料，但接著的重新讀取失敗：資料可能過期，就地提示。
  const [stale, setStale] = useState(false)
  const loaded = useRef(false)
  const refreshWaiters = useRef<
    {
      resolve: () => void
      reject: () => void
    }[]
  >([])
  useEffect(
    () => () => {
      refreshWaiters.current.splice(0).forEach((w) => w.reject())
    },
    [sheetId, projectId],
  )
  function refreshAfterChange(): Promise<void> {
    const result = new Promise<void>((resolve, reject) => {
      refreshWaiters.current.push({ resolve, reject })
      setReload((n) => n + 1)
    })
    // 其他既有寫入入口不等待回讀；仍由頁面本身顯示失敗。
    void result.catch(() => {})
    return result
  }
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
  const [photoDirty, setPhotoDirty] = useState(false)
  const [reopen, setReopen] = useState(false)
  const [assignee, setAssignee] = useState('')
  const [form, setForm] = useState<Record<string, string>>({})
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [zones, setZones] = useState<ZoneItem[]>([])
  const [systems, setSystems] = useState<SystemOption[]>([])
  const [batches, setBatches] = useState<BatchItem[]>([])
  const [blockedReport, setBlockedReport] = useState<{
    id: string
    number: string
  } | null>(null)
  // 動作框裡打了原因或改了欄位卻還沒送出：離開頁面前提醒（原則 12）。
  const baseline =
    sheet && action === 'edit'
      ? editableBasics(sheet)
      : sheet && action === 'correct_basics'
        ? basics(sheet)
        : null
  const leaveGuard = useUnsavedNavigationGuard(
    photoDirty ||
      Boolean(
        action &&
        (reason.trim() ||
          (baseline &&
            Object.entries(form).some(
              ([key, value]) => baseline[key] !== value,
            ))),
      ),
    photoDirty ? '放棄這次編修，已存內業版不受影響。要離開嗎？' : undefined,
  )

  useEffect(() => {
    let active = true
    if (loaded.current) setRefreshing(true)
    void sheetsReady
      .then(() => sheetsApi.get(sheetId))
      .then((value) => {
        if (active) {
          if (value.project_id !== projectId) {
            refreshWaiters.current.splice(0).forEach((w) => w.reject())
            setError('找不到這張查驗單。')
            setSheet(null)
          } else {
            loaded.current = true
            setSheet(value)
            setError('')
            setStale(false)
            refreshWaiters.current.splice(0).forEach((w) => w.resolve())
          }
        }
      })
      .catch((e: unknown) => {
        if (!active) return
        // 已有資料時，讀取失敗只表示「最新內容沒讀到」，保留已更新的畫面。
        refreshWaiters.current.splice(0).forEach((w) => w.reject())
        setStale(loaded.current)
        setError(
          loaded.current ? '最新內容沒讀到，按重新載入。' : readError(e),
        )
      })
      .finally(() => {
        if (active) setRefreshing(false)
      })
    return () => {
      active = false
    }
  }, [sheetId, projectId, reload])

  useEffect(() => {
    const field = Object.keys(fieldErrors)[0]
    if (field) document.getElementById(`sheet-field-${field}`)?.focus()
  }, [fieldErrors])

  async function openAction(next: Action) {
    if (!sheet?.allowed_actions.includes(next)) return
    setFieldErrors({})
    setUncertain(false)
    setAction(next)
    setReason('')
    setReopen(false)
    setError('')
    setBlockedReport(null)
    setAssignee(sheet.assignee?.id ?? '')
    setForm(next === 'edit' ? editableBasics(sheet) : basics(sheet))
    try {
      if (next === 'assign' || next === 'dispatch')
        setMembers(await listProjectMembers(projectId))
      if (next === 'correct_basics' || next === 'edit')
        setZones((await zonesApi.list(projectId)).items)
      if (next === 'edit') {
        const [systemOptions, batchOptions] = await Promise.all([
          systemsApi.list(projectId),
          batchesApi.list(projectId),
        ])
        setSystems(systemOptions.items)
        setBatches(batchOptions.items)
      }
    } catch (e) {
      setError(sheetError(e))
    }
  }

  async function confirm() {
    if (!sheet || !action || !sheet.allowed_actions.includes(action)) return
    setFieldErrors({})
    if (
      (action === 'cancel' || action === 'correct_basics') &&
      !reason.trim()
    ) {
      setFieldErrors({ reason: '請填寫原因。' })
      return
    }
    setBusy(true)
    setError('')
    setUncertain(false)
    setBlockedReport(null)
    try {
      let written: Sheet | undefined
      if (action === 'delete') {
        await sheetsApi.remove(sheet.id)
        clearSheetListMemory()
        leaveGuard.allowNavigation(() =>
          navigate(base, { state: { notice: '已刪除查驗單。' } }),
        )
        return
      }
      if (action === 'dispatch')
        written = await sheetsApi.dispatch(sheet.id, {
          assignee_id: assignee,
        })
      if (action === 'assign')
        written = await sheetsApi.assign(sheet.id, {
          assignee_id: assignee || null,
        })
      if (action === 'cancel')
        written = await sheetsApi.cancel(sheet.id, {
          reason: reason.trim(),
        })
      if (action === 'restore') written = await sheetsApi.restore(sheet.id)
      if (action === 'correct_basics' || action === 'edit') {
        const old = action === 'edit' ? editableBasics(sheet) : basics(sheet)
        const changes: Record<string, string | null> = {}
        for (const [key, value] of Object.entries(form)) {
          if (old[key] !== value) changes[key] = value.trim() || null
        }
        if (!Object.keys(changes).length) {
          setError('沒有變動，請修改欄位後再確認。')
          return
        }
        if (action === 'correct_basics')
          written = await sheetsApi.correctBasics(sheet.id, {
            expected_row_version: sheet.row_version,
            reason: reason.trim(),
            changes: changes as CorrectionChanges,
          })
        else {
          const { system, phase, ...fields } = changes
          written = await sheetsApi.update(sheet.id, {
            ...fields,
            expected_row_version: sheet.row_version,
            ...(system !== undefined
              ? { system: { name: system ?? '' } }
              : {}),
            ...(phase !== undefined
              ? { phase: (phase || null) as Phase | null }
              : {}),
          })
        }
      }
      clearSheetListMemory()
      // 先用寫入回傳的最新單據更新畫面（狀態、值、版本、可做動作），
      // 再重讀；重讀失敗時畫面不會倒退到舊資料。
      if (written) {
        const latest = written
        setSheet((old) =>
          old && old.id === latest.id ? { ...old, ...latest } : old,
        )
      }
      setNotice(
        action === 'cancel' && sheet.report_refs.length > 0
          ? '已作廢，並從未核發報告移出；相關預覽需重新產生。'
          : DONE[action],
      )
      setAction(null)
      if (action === 'cancel' && reopen) {
        leaveGuard.allowNavigation(() =>
          navigate(`${base}/new?from=${sheet.id}`),
        )
        return
      }
      setReload((n) => n + 1)
    } catch (e) {
      if (e instanceof SheetsApiError && e.status === 409) {
        const current = e.current as SheetDetail | undefined
        if (current?.id === sheet.id && current.project_id === projectId) {
          const latest = { ...sheet, ...current }
          const previous =
            action === 'edit' ? editableBasics(sheet) : basics(sheet)
          const updated =
            action === 'edit' ? editableBasics(latest) : basics(latest)
          setForm((old) =>
            Object.fromEntries(
              Object.entries(old).map(([key, value]) => [
                key,
                value === previous[key] ? updated[key] : value,
              ]),
            ),
          )
          setSheet(latest)
        }
      }
      setError(sheetError(e))
      setUncertain(isUncertainWrite(e))
      if (e instanceof SheetsApiError && e.fields?.length) {
        setFieldErrors(
          Object.fromEntries(
            e.fields.map((field) => [
              field.path.split('/').filter(Boolean)[
                field.path.startsWith('/changes/') ? 1 : 0
              ] ?? '',
              '這個欄位不完整或格式不正確。',
            ]),
          ),
        )
      }
      if (
        e instanceof SheetsApiError &&
        e.code === 'inspection_task.in_issued_report'
      ) {
        const details = e.details as
          | {
              report_id?: string
              report_number?: string
            }
          | undefined
        if (details?.report_id && details.report_number)
          setBlockedReport({
            id: details.report_id,
            number: details.report_number,
          })
      }
    } finally {
      setBusy(false)
    }
  }

  if (!sheet)
    return (
      <section className="sheets-page">
        <BackLink to={base}>返回查驗單清單</BackLink>
        {error ? (
          <EmptyState
            kind="error"
            subject="查驗單"
            description={error}
            action={{
              label: '重新載入',
              onClick: () => setReload((n) => n + 1),
            }}
          />
        ) : (
          <EmptyState kind="loading" subject="查驗單" />
        )}
      </section>
    )
  const can = (value: SheetAction) => sheet.allowed_actions.includes(value)
  const canHandleDeficiency =
    !readOnly && permissions.includes('inspection_task.inspect')
  const wrong =
    sheet.status === 'DRAFT'
      ? '這張單還沒派出。'
      : sheet.status === 'PENDING'
        ? '這張單已派出，但現場還沒有人開始填。'
        : sheet.status === 'CANCELLED'
          ? `這張單${VOIDED_LABEL}（${
              STATUS_LABELS[sheet.cancelled?.from_status ?? 'PENDING']
            }；原因：${
              sheet.cancelled?.reason ?? '未記錄'
            }）。不算進度、不進報告，紀錄還在。`
          : sheet.status === 'COMPLETED'
            ? '這張單已完成，不能刪除。整張弄錯，可以作廢（紀錄保留，不算進度、不進報告）；資料寫錯，可以更正基本資料（舊值會保留）。'
            : sheet.has_record
              ? `這張單已有紀錄，現在已判定 ${sheet.progress.judged_count} 項，不能刪除。` +
                '進行中填錯某一項，直接改那一項；整張弄錯，可以作廢。'
              : '現場已按「開始」，但還沒有任何結果、照片或登記。'
  const returnTo = (location.state as { returnTo?: string } | null)?.returnTo
  // 返回路徑只接受本專案清單，不接受外站或任意 state 導向。
  const back = returnTo?.split('?')[0] === base ? returnTo : base
  const toReport =
    `/projects/${projectId}/reports/new?` +
    new URLSearchParams({ sheets: sheet.id, return: detailPath })
  const primary = refreshing ? (
    <Button variant="primary" disabled>
      更新中…
    </Button>
  ) : can('dispatch') ? (
    <Button variant="primary" onClick={() => void openAction('dispatch')}>
      派出
    </Button>
  ) : sheet.status === 'COMPLETED' && sheet.deficiency.open > 0 ? (
    <Button
      variant={canHandleDeficiency ? 'primary' : 'secondary'}
      onClick={() =>
        navigate(`${detailPath}/deficiencies`, {
          state: {
            ...(location.state as object | null),
            revealFirstOpen: true,
          },
        })
      }
    >
      {canHandleDeficiency
        ? BUTTON_COPY.handleDeficiency
        : BUTTON_COPY.viewDeficiency}
    </Button>
  ) : can('make_report') && !sheet.report_refs.length ? (
    <Link className="btn btn-primary" to={toReport}>
      做成報告
    </Link>
  ) : null

  // 現場與內業必看的資料手機也直接顯示（一行一筆，左標籤右值）；
  // 其餘細節收進「更多資料」。沒資料的欄位不顯示，也不列「未填」。
  const keyFields: Array<[string, string | null | undefined]> = [
    ['檢查表', sheet.checklist.title],
    ['位置', sheet.zone?.name],
    ['派給', sheet.assignee?.name_zh],
    ['進場日', formatSheetDate(sheet.intake?.arrival_date)],
    ['送貨單號', sheet.intake?.delivery_no],
    ['檢查人員', sheet.actual_inspector],
    ['檢查日期', formatSheetDate(sheet.inspection_date)],
  ]
  const detailFields: Array<[string, string | null | undefined]> = [
    ['位置補充', sheet.location_text],
    ['系統', sheet.system.name],
    [
      '時機',
      sheet.phase === 'BEFORE'
        ? '施工前'
        : sheet.phase === 'DURING'
          ? '施工中'
          : sheet.phase === 'AFTER'
            ? '施工後'
            : null,
    ],
    ['批次', sheet.batch?.name],
    ['預定完成日', formatSheetDate(sheet.due_date)],
    ['開始填寫的人', sheet.started_by_user?.name_zh],
    ['完成的人', sheet.completed_by_user?.name_zh],
    ['存放位置', sheet.intake?.storage_location],
    [
      '進貨數量',
      sheet.intake
        ? [sheet.intake.received_qty, sheet.intake.received_qty_unit]
            .filter(Boolean)
            .join(' ')
        : null,
    ],
    ['介質', sheet.test?.medium],
    ['測試壓力', sheet.test?.test_pressure],
  ]
  const infoFields = [...keyFields, ...detailFields]
  const infoRows = (fields: typeof infoFields) =>
    fields
      .filter(([, value]) => value)
      .map(([label, value]) => (
        <InfoRow key={label} label={label} value={keepTogether(value || '')} />
      ))

  return (
    <article
      className={
        sheet.name.length > 26
          ? 'sheets-page sheet-detail sheet-long-name'
          : 'sheets-page sheet-detail'
      }
    >
      <BackLink
        to={back}
        state={{ restoreSheetList: Boolean(returnTo?.split('?')[0] === base) }}
      >
        返回查驗單清單
      </BackLink>
      {refreshing && <Notice variant="info">正在更新查驗單狀態…</Notice>}
      <PageHeader
        title={sheet.name}
        action={
          <BadgeRow>
            <SheetStatusBadge status={sheetBadgeStatus(sheet)} />
            {sheet.overdue.is_overdue && (
              <OverdueBadge days={sheet.overdue.days} />
            )}
            <Badge>{TYPE_LABELS[sheet.inspection_type]}</Badge>
            <Badge>{sheet.system.name}</Badge>
          </BadgeRow>
        }
      />
      <div className="sheet-info">
        {wide ? (
          <div className="sheet-info-grid">{infoRows(infoFields)}</div>
        ) : (
          <>
            <div className="sheet-info-grid">{infoRows(keyFields)}</div>
            {detailFields.some(([, value]) => value) && (
              <details>
                <summary>更多資料</summary>
                <div className="sheet-info-grid">{infoRows(detailFields)}</div>
              </details>
            )}
          </>
        )}
      </div>
      <StatusSentences
        is={`${TYPE_LABELS[sheet.inspection_type]}查驗單`}
        now={`已填齊 ${sheet.progress.complete_count}/${
          sheet.progress.point_count
        } 項，${sheet.progress.fail_count} 項不符合`}
        next={nextStep(sheet)}
      />
      {notice && <Notice variant="success">{notice}</Notice>}
      {error && !action && (
        <Notice variant={stale ? 'warning' : 'error'}>
          {error}{' '}
          <Button onClick={() => setReload((n) => n + 1)}>重新載入</Button>
        </Notice>
      )}
      <RowActions>
        {wide && primary}
        {can('assign') && (
          <Button onClick={() => void openAction('assign')}>改派</Button>
        )}
        {canCreate && (can('fill') || can('start')) && (
          <Link className="btn" to={`/sheets/${sheet.id}?proxy=1`}>
            代填
          </Link>
        )}
        {canCreate && (
          <Link className="btn" to={`${base}/new?from=${sheet.id}`}>
            照這張再開
          </Link>
        )}
        {can('correct_basics') && (
          <Button onClick={() => void openAction('correct_basics')}>
            更正基本資料
          </Button>
        )}
        {sheet.report_refs.map((r) => (
          <Link key={r.id} to={`/projects/${projectId}/reports/${r.id}`}>
            已收進報告 {r.number}
          </Link>
        ))}
      </RowActions>
      <ScrollHint>
        <PageTabs
          tabs={tabs.map((item) => ({
            ...item,
            label:
              item.id === ''
                ? `${item.label}（${sheet.progress.point_count}）`
                : item.id === 'deficiencies'
                  ? `${item.label}（${sheet.deficiency.total}）`
                  : item.id === 'photos'
                    ? // 單頁回應的 photo_count 是去重後的總數（含總覽照、不含已刪除與失效）。
                      `${item.label}（${sheet.photo_count}）`
                    : item.label,
          }))}
          value={tab}
          label="查驗單內容"
          onChange={(id) =>
            navigate(`${detailPath}${id ? '/' + id : ''}`, {
              state: { returnTo: back },
            })
          }
        />
      </ScrollHint>
      <section
        role="tabpanel"
        id="sheet-panel"
        aria-label={tabs.find((t) => t.id === tab)?.label}
      >
        <SheetPanel
          // 缺失分頁登記後只更新上方的狀態與張數，不重建分頁（保留「已登記」提示）。
          key={
            tab === 'deficiencies'
              ? `${sheet.id}:${tab}`
              : `${sheet.id}:${tab}:${reload}`
          }
          sheet={sheet}
          tab={tab}
          lifecycle={lifecycle}
          userId={userId}
          permissions={permissions}
          navigationGuard={leaveGuard}
          onPhotoDirtyChange={setPhotoDirty}
          revealFirstOpen={Boolean(
            (location.state as { revealFirstOpen?: boolean } | null)
              ?.revealFirstOpen,
          )}
          onChanged={refreshAfterChange}
        />
      </section>
      {readOnly && (
        <p>專案已{lifecycle === 'CLOSED' ? '結案' : '封存'}，查驗資料唯讀。</p>
      )}
      {/* 查閱人員什麼都不能做，紅框「弄錯了？」只會嚇到人；查核以上照舊。 */}
      {showMistakes && (
        <DangerZone
          description={
            <>
              <span className="sheet-sentence">{wrong}</span>
              {sheet.report_refs.length > 0 && (
                <span className="sheet-sentence">{REPORT_NOTE}</span>
              )}
            </>
          }
        >
          {can('edit') && (
            <DangerAction
              description="資料填錯可以修改內容。"
              action={
                <Button onClick={() => void openAction('edit')}>
                  修改內容
                </Button>
              }
            />
          )}
          {can('delete') && (
            <DangerAction
              description="刪除後無法復原。"
              action={
                <Button
                  variant="danger"
                  onClick={() => void openAction('delete')}
                >
                  刪除這張單
                </Button>
              }
            />
          )}
          {can('cancel') && (
            <DangerAction
              description="紀錄保留，不算進度、不進報告。"
              action={
                <Button
                  variant="danger"
                  onClick={() => void openAction('cancel')}
                >
                  作廢這張單
                </Button>
              }
            />
          )}
          {can('restore') && (
            <DangerAction
              description="回到作廢前的狀態，重新計入進度。"
              action={
                <Button onClick={() => void openAction('restore')}>
                  恢復
                </Button>
              }
            />
          )}
          {!readOnly &&
            !can('delete') &&
            !sheet.has_record &&
            sheet.status !== 'COMPLETED' && (
              <li className="sheet-guidance">
                要刪除這張單，請找
                {sheet.started_at ? '專案經理' : '專案工程師'}。
              </li>
            )}
          {!readOnly &&
            !can('cancel') &&
            ['PENDING', 'IN_PROGRESS', 'COMPLETED'].includes(sheet.status) && (
              <li className="sheet-guidance">
                要作廢這張單，請找
                {sheet.status === 'COMPLETED' ? '專案經理' : '專案工程師'}。
              </li>
            )}
          {!readOnly && !can('restore') && sheet.status === 'CANCELLED' && (
            <li className="sheet-guidance">
              要恢復這張單，請找
              {sheet.cancelled?.from_status === 'COMPLETED'
                ? '專案經理'
                : '專案工程師'}
              。
            </li>
          )}
        </DangerZone>
      )}
      {!wide && primary && !action && <BottomBar>{primary}</BottomBar>}
      {!photoDirty && <UnsavedLeaveBox guard={leaveGuard} />}
      {action && (
        <SheetActionDialog
          action={action}
          sheet={sheet}
          busy={busy}
          error={error}
          uncertain={uncertain}
          onReload={() => {
            setAction(null)
            setError('')
            setUncertain(false)
            setReload((n) => n + 1)
          }}
          projectId={projectId}
          assignee={assignee}
          setAssignee={setAssignee}
          reason={reason}
          setReason={setReason}
          reopen={reopen}
          setReopen={setReopen}
          form={form}
          setForm={setForm}
          fieldErrors={fieldErrors}
          members={members}
          zones={zones}
          systems={systems}
          batches={batches}
          blockedReport={blockedReport}
          onCancel={() => setAction(null)}
          onConfirm={confirm}
        />
      )}
    </article>
  )
}
