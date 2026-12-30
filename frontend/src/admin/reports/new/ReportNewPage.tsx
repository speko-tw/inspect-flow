import { OptionalDateInput } from '../../../ui/OptionalDateInput'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'

import {
  BottomBar,
  Button,
  DataTable,
  EmptyState,
  Field,
} from '../../../components'
import type { DataColumn } from '../../../components'
import { useCurrentUser } from '../../../auth/useCurrentUser'
import { HttpError, httpErrorMessage } from '../../../http'
import { BackLink } from '../../../layout/BackLink'
import { Badge } from '../../../ui/Badge'
import { defectSummary } from '../format'
import { Notice } from '../../../ui/Notice'
import { regenerateReport } from '../api'
import { ReportSteps } from '../ReportSteps'
import { ReportTemplateChoice } from '../ReportTemplateChoice'
import { useReportTemplateChoice } from '../useReportTemplateChoice'
import { GroupPreviewDialog } from './GroupPreviewDialog'
import { createErrorMessage, parsePreset, safeReturn } from './helpers'
import {
  activeFilterCount,
  checkSelection,
  expectedTitle,
  filterOptions,
  ineligibleText,
  isSelectable,
  mixedTypesText,
  nonconformingCount,
  reportNumbers,
  SHEET_TYPE_LABELS,
  sublineParts,
} from './pickerModel'
import {
  createAttemptLedger,
  createReportBatch,
  CreateUncertainError,
  DEFAULT_TEMPLATE_FALLBACK,
  getReportSheets,
  previewBatch,
  type BatchResult,
  type PendingAttempt,
  type ReportSheetRow,
  type SheetType,
} from './sourceApi'
import './ReportNewPage.css'

type Show = 'open' | 'all'

/** 報告步驟 ①：挑查驗單（一張單一列），可直接產生或先確認資料。 */
function ReportNewContent({
  canGenerate = false,
  reselect,
}: {
  canGenerate?: boolean
  /**
   * 重挑已建立報告的收錄範圍（取代舊挑選器）：預設勾選這份報告已收的單，
   * 底列改成［取消］［儲存收錄範圍］。錯誤與衝突由呼叫端處理。
   */
  reselect?: {
    reportId: string
    busy: boolean
    onSave: (taskIds: string[]) => void
    onCancel: () => void
  }
}) {
  const { projectId = '' } = useParams()
  const { user } = useCurrentUser()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const preset = useMemo(() => parsePreset(params.get('sheets')), [params])
  const returnTo = safeReturn(params.get('return'))
  const reportsPath = `/projects/${projectId}/reports`

  const [rows, setRows] = useState<ReportSheetRow[]>([])
  const [reload, setReload] = useState(0)
  // 讀取結果跟著「哪個專案、第幾次載入」走；換專案時畫面自動回到載入中。
  const loadKey = `${projectId}|${reload}`
  const [loaded, setLoaded] = useState<{ key: string; error: string } | null>(
    null,
  )
  const loading = loaded?.key !== loadKey
  const loadError = loaded?.key === loadKey ? loaded.error : ''
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [skipped, setSkipped] = useState(0)
  const [show, setShow] = useState<Show>('open')
  const [type, setType] = useState('all')
  const [system, setSystem] = useState('')
  const [zone, setZone] = useState('')
  const [batch, setBatch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  // 建立時才能選樣板（建立後不能換）；沒改就用專案預設，由後端決定。
  const template = useReportTemplateChoice(projectId, canGenerate && !reselect)
  const [busy, setBusy] = useState<'generate' | 'form' | null>(null)
  const [error, setError] = useState<{
    message: string
    reload: boolean
  } | null>(null)
  const [split, setSplit] = useState<{ key: string; count: number } | null>(
    null,
  )
  const [grouping, setGrouping] = useState(false)
  // 冪等鍵登記簿：結果不明的存在瀏覽器，重新整理、改選又改回都用原本那把。
  const [ledger] = useState(() => createAttemptLedger(user.id, projectId))
  const [pendingAttempts, setPendingAttempts] = useState<PendingAttempt[]>(
    () => ledger.pending(),
  )
  // 重新載入後被移出選取的單（已作廢或狀態改變）。
  const [dropped, setDropped] = useState<string[]>([])
  // 連點只送一次：state 要等下次 render 才擋得住第二下。
  const inflight = useRef(false)
  const names = useRef(new Map<string, string>())
  const selectedRef = useRef(selected)
  useEffect(() => {
    selectedRef.current = selected
  }, [selected])
  // 這次開啟期間每把鍵是怎麼送的；重新整理後不知道，就走「確認資料」較保險。
  const modes = useRef(new Map<string, 'generate' | 'form'>())
  const alive = useRef(true)
  const presetApplied = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 讀完整清單；篩選在畫面上做，所以篩選條件不會讓選取消失。
  useEffect(() => {
    if (!canGenerate) return
    const controller = new AbortController()
    getReportSheets(projectId, {}, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        const loadedIds = new Map(result.items.map((row) => [row.id, row]))
        for (const row of result.items) names.current.set(row.id, row.name)
        setRows(result.items)
        // 已經在選的單，重新載入後不能做報告了（作廢、改變）就移出並說明。
        if (presetApplied.current) {
          const gone = [...selectedRef.current].filter((id) => {
            const row = loadedIds.get(id)
            return row === undefined || !isSelectable(row)
          })
          if (gone.length > 0)
            setSelected(
              new Set(
                [...selectedRef.current].filter((id) => !gone.includes(id)),
              ),
            )
          setDropped(gone.map((id) => names.current.get(id) ?? id))
        }
        if (!presetApplied.current && reselect) {
          presetApplied.current = true
          setShow('all')
          setSelected(
            new Set(
              result.items
                .filter(
                  (row) =>
                    isSelectable(row) &&
                    row.report_refs.some(
                      (ref) => ref.id === reselect.reportId,
                    ),
                )
                .map((row) => row.id),
            ),
          )
        } else if (!presetApplied.current) {
          presetApplied.current = true
          const byId = new Map(result.items.map((row) => [row.id, row]))
          const kept = preset.filter((id) => {
            const row = byId.get(id)
            return row !== undefined && isSelectable(row)
          })
          setSkipped(preset.length - kept.length)
          setSelected(new Set(kept))
          // 帶入的單若已在別份報告，預設的「還沒收進報告」看不到它們。
          if (kept.some((id) => byId.get(id)!.report_refs.length > 0))
            setShow('all')
        }
        setLoaded({ key: loadKey, error: '' })
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return
        setRows([])
        setLoaded({ key: loadKey, error: httpErrorMessage(caught) })
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, preset, loadKey, canGenerate])

  const options = useMemo(() => filterOptions(rows), [rows])
  const typeOptions = useMemo(
    () => [
      { value: 'all', label: '全部' },
      ...(Object.keys(SHEET_TYPE_LABELS) as SheetType[]).map((value) => ({
        value,
        label: SHEET_TYPE_LABELS[value],
      })),
    ],
    [],
  )
  const visible = useMemo(() => {
    const list = rows.filter((row) => {
      if (show === 'open' && (!row.eligible || row.report_refs.length > 0))
        return false
      if (type !== 'all' && row.inspection_type !== type) return false
      if (system && row.system.name !== system) return false
      if (zone && row.location.zone_id !== zone) return false
      if (batch && row.batch?.id !== batch) return false
      const day = row.inspection_date?.slice(0, 10) ?? ''
      if (from && (!day || day < from)) return false
      if (to && (!day || day > to)) return false
      return true
    })
    // 能選的排前面，不能選的留在後面並說明原因。
    return [...list].sort(
      (a, b) => Number(isSelectable(b)) - Number(isSelectable(a)),
    )
  }, [rows, show, type, system, zone, batch, from, to])
  const selectableVisible = visible.filter(isSelectable)
  const chosen = useMemo(
    () => rows.filter((row) => selected.has(row.id)),
    [rows, selected],
  )
  const check = useMemo(() => checkSelection(chosen), [chosen])
  const reversedRange = Boolean(from && to && from > to)
  const moreCount = activeFilterCount({
    zone_id: zone,
    batch_id: batch,
    inspection_date_from: from,
    inspection_date_to: to,
  })
  const filterCount = activeFilterCount({
    inspection_type: type === 'all' ? undefined : type,
    system_name: system,
    zone_id: zone,
    batch_id: batch,
    inspection_date_from: from,
    inspection_date_to: to,
  })
  const taskIds = chosen.map((row) => row.task_id)
  const splitCount =
    split?.key === taskIds.join(',') && check.groupCount > 1
      ? split.count
      : null
  const none = chosen.length === 0
  const blocked = none || check.levelConflict || reversedRange
  const disabledReason = none
    ? '先勾選至少一張查驗單'
    : check.levelConflict
      ? '一份報告不能同時有自主檢查和抽查（驗），請改選'
      : reversedRange
        ? '日期範圍的起日不能晚於迄日'
        : undefined

  // 選了多種系統或類型時，先問後端會分成幾份，讓使用者看到數字再決定。
  useEffect(() => {
    if (check.groupCount < 2 || check.levelConflict) return
    const controller = new AbortController()
    const key = taskIds.join(',')
    previewBatch(projectId, taskIds, ['system', 'type'], controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setSplit({ key, count: result.groups.length })
      })
      .catch(() => undefined)
    return () => controller.abort()
    // taskIds 由 chosen 決定；用字串避免每次 render 重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, taskIds.join(','), check.groupCount, check.levelConflict])

  function toggle(row: ReportSheetRow) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(row.id)) next.delete(row.id)
      else if (isSelectable(row)) next.add(row.id)
      return next
    })
    setError(null)
  }

  async function create(mode: 'generate' | 'form') {
    if (blocked || busy || inflight.current) return
    inflight.current = true
    setBusy(mode)
    setError(null)
    // 送出的一律是畫面上顯示的那一版；沒載入到樣板清單時不帶，由後端用
    // 專案預設（失效時退回內建並回提示）。
    const content = {
      taskIds,
      groupBy: [] as ('system' | 'type')[],
      templateVersionId: template.selected?.active_version_id,
    }
    try {
      await sendAttempt(content, mode)
    } finally {
      inflight.current = false
    }
  }

  function keyFor(
    content: {
      taskIds: string[]
      groupBy: ('system' | 'type')[]
      templateVersionId?: string
    },
    mode: 'generate' | 'form',
  ) {
    const key = ledger.begin(content)
    modes.current.set(key, mode)
    return key
  }

  /** 用登記簿的鍵送出一次建立；結果不明時鍵與內容留在瀏覽器。 */
  async function sendAttempt(
    content: {
      taskIds: string[]
      groupBy: ('system' | 'type')[]
      templateVersionId?: string
    },
    mode: 'generate' | 'form',
  ) {
    let result: BatchResult
    try {
      result = await createReportBatch(
        projectId,
        content,
        keyFor(content, mode),
      )
    } catch (caught) {
      if (!alive.current) return
      setBusy(null)
      if (caught instanceof CreateUncertainError) {
        // 鍵與內容已在登記簿裡；上面的提醒會請使用者用原鍵確認。
        setPendingAttempts(ledger.pending())
      } else {
        // 伺服器明確回應（被拒）就是確定的結果，這一把鍵可以丟了。
        if (caught instanceof HttpError) ledger.resolve(content)
        setPendingAttempts(ledger.pending())
        setError(createErrorMessage(caught))
      }
      return
    }
    ledger.resolve(content)
    setPendingAttempts(ledger.pending())
    const reportId = result.groups[0]?.report_id
    if (!reportId) {
      if (alive.current) {
        setBusy(null)
        setError(createErrorMessage(new Error('empty')))
      }
      return
    }
    const fallback = result.warnings.some(
      (warning) => warning.code === DEFAULT_TEMPLATE_FALLBACK,
    )
    if (mode === 'generate') {
      // 失敗也進詳情頁：草稿已建立，那裡有原因與「重新產生」。
      await regenerateReport(projectId, reportId).catch(() => undefined)
    }
    if (!alive.current) return
    if (result.groups.length > 1) {
      navigate(reportsPath, {
        state: { createdDrafts: result.groups.length },
      })
      return
    }
    navigate(
      mode === 'form'
        ? `${reportsPath}/${reportId}?mode=form`
        : `${reportsPath}/${reportId}`,
      { state: { templateFallback: fallback } },
    )
  }

  /** 上次結果不明的建立：用原來的鍵與內容再問一次，伺服器回同一份結果。 */
  async function confirmPending(entry: PendingAttempt) {
    if (inflight.current) return
    inflight.current = true
    setBusy('generate')
    setError(null)
    try {
      await sendAttempt(
        {
          taskIds: entry.taskIds,
          groupBy: entry.groupBy,
          templateVersionId: entry.templateVersionId,
        },
        modes.current.get(entry.key) ?? 'form',
      )
    } finally {
      inflight.current = false
    }
  }

  if (!canGenerate)
    return (
      <Notice variant="info" autoReveal={false}>
        你沒有做報告的權限；需要專案工程師以上。
      </Notice>
    )

  const columns: DataColumn<ReportSheetRow>[] = [
    {
      key: 'name',
      label: '查驗單',
      card: 'title',
      render: (row) => {
        const failing = nonconformingCount(row)
        return (
          // 勾選框在名稱左邊；整個格子（手機是整張卡）都是勾選區。
          <label className="report-new-row">
            <input
              type="checkbox"
              aria-label={row.name}
              checked={selected.has(row.id)}
              disabled={!isSelectable(row)}
              aria-describedby={
                isSelectable(row) ? undefined : `why-${row.id}`
              }
              onChange={() => toggle(row)}
            />
            <span className="report-new-row-text">
              <strong>{row.name}</strong>
              <span className="report-new-sub text-note">
                {sublineParts(row).join('・')}
                {failing > 0 && (
                  <>
                    {' '}
                    <Badge variant="danger">不符合 {failing}</Badge>
                  </>
                )}
                {failing > 0 && (
                  <span className="report-new-sub text-note">
                    {defectSummary(failing, row.open_defects)}
                  </span>
                )}
              </span>
              {reportNumbers(row).length > 0 && (
                <span className="report-new-sub">
                  <Badge variant="warning">
                    已在報告 {reportNumbers(row).join('、')}
                  </Badge>
                </span>
              )}
              {!isSelectable(row) && (
                <span
                  className="report-new-sub text-note"
                  id={`why-${row.id}`}
                >
                  {ineligibleText(row)}
                </span>
              )}
            </span>
          </label>
        )
      },
    },
    // 手機卡片：系統與類型併在同一行（都放進「標籤」區），卡片少一行。
    {
      key: 'system',
      label: '系統',
      card: 'tags',
      render: (row) => row.system.name,
    },
    {
      key: 'type',
      label: '類型',
      card: 'tags',
      fit: true,
      render: (row) => (
        <Badge variant="outline">
          {SHEET_TYPE_LABELS[row.inspection_type]}
        </Badge>
      ),
    },
  ]

  const mixed = mixedTypesText(check.types)
  const splitHint =
    check.groupCount > 1
      ? `選了 ${check.groupCount} 種系統或類型：「產生報告」會合成 1 份；` +
        `要分開請按「依系統與類型各做一份」` +
        (splitCount ? `（會做成 ${splitCount} 份）。` : '。')
      : null

  return (
    <section className="report-new" aria-label="新報告">
      {reselect ? (
        <Button variant="text" onClick={reselect.onCancel}>
          ← 返回這份報告
        </Button>
      ) : (
        <BackLink to={returnTo ?? reportsPath}>
          {returnTo ? '返回查驗單' : '返回報告清單'}
        </BackLink>
      )}
      <div className="project-page-heading">
        <h2>{reselect ? '調整收錄的查驗單' : '新報告'}</h2>
      </div>
      {!reselect && <ReportSteps step={1} />}
      <p className="text-note" id="report-new-status">
        {none
          ? '先勾選要做成報告的查驗單。'
          : `已選 ${chosen.length} 張；按「產生報告」，或先「確認資料」`}
      </p>
      {skipped > 0 && (
        <Notice variant="info" autoReveal={false}>
          有 {skipped} 張不能做報告，已略過。
        </Notice>
      )}
      {dropped.length > 0 && (
        <Notice variant="warning" autoReveal={false}>
          {dropped.length} 張已作廢或改變，已從選取移出：{dropped.join('、')}。
        </Notice>
      )}
      {!reselect &&
        pendingAttempts.map((entry) => (
          <Notice key={entry.key} variant="warning">
            <p>
              {`${entry.taskIds.length} 張單的報告，連線逾時或中斷，` +
                '不確定報告有沒有建立。再試一次不會重複建立；' +
                '也可以到報告清單核對。'}
            </p>
            <Button
              disabled={busy !== null}
              onClick={() => void confirmPending(entry)}
            >
              再試一次
            </Button>{' '}
            <Button onClick={() => navigate(reportsPath)}>
              到報告清單核對
            </Button>{' '}
            <Button
              variant="text"
              disabled={busy !== null}
              onClick={() => {
                ledger.discard(entry.key)
                setPendingAttempts(ledger.pending())
              }}
            >
              放棄這次
            </Button>
          </Notice>
        ))}
      {loading ? (
        <EmptyState kind="loading" subject="查驗單" />
      ) : loadError ? (
        <EmptyState
          kind="error"
          subject="查驗單"
          description={loadError}
          action={{
            label: '重新載入',
            onClick: () => setReload((value) => value + 1),
          }}
        />
      ) : (
        <>
          <div className="report-new-filters">
            <Button
              className="report-new-filter-toggle"
              aria-expanded={filtersOpen}
              aria-controls="report-new-filter-panel"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              篩選（{filterCount}）
            </Button>
            <div
              id="report-new-filter-panel"
              className="report-new-filter-panel"
              data-open={filtersOpen || undefined}
            >
              <div className="report-new-filter-row">
                <label>
                  類型
                  <select
                    value={type}
                    onChange={(event) => setType(event.target.value)}
                  >
                    {typeOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  系統
                  <select
                    value={system}
                    onChange={(event) => setSystem(event.target.value)}
                  >
                    <option value="">全部系統</option>
                    {options.systems.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  顯示
                  <select
                    value={show}
                    onChange={(event) => setShow(event.target.value as Show)}
                  >
                    <option value="open">還沒收進報告的</option>
                    <option value="all">全部</option>
                  </select>
                </label>
                <Button
                  aria-expanded={moreOpen}
                  aria-controls="report-new-more-filters"
                  onClick={() => setMoreOpen((open) => !open)}
                >
                  更多篩選（{moreCount}）
                </Button>
              </div>
              <div
                id="report-new-more-filters"
                className="report-new-filter-row"
                hidden={!moreOpen}
              >
                <label>
                  位置
                  <select
                    value={zone}
                    onChange={(event) => setZone(event.target.value)}
                  >
                    <option value="">全部位置</option>
                    {options.zones.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  批次
                  <select
                    value={batch}
                    onChange={(event) => setBatch(event.target.value)}
                  >
                    <option value="">全部批次</option>
                    {options.batches.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Field id="report-filter-date-from" label="日期從">
                  <OptionalDateInput
                    emptyLabel="不限"
                    type="date"
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </Field>
                <Field id="report-filter-date-to" label="到">
                  <OptionalDateInput
                    emptyLabel="不限"
                    type="date"
                    value={to}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </Field>
                {reversedRange && (
                  <Notice variant="error" autoReveal={false}>
                    起日不能晚於迄日；目前的選取沒有變。
                  </Notice>
                )}
              </div>
            </div>
          </div>
          <div className="report-new-bulk">
            <Button
              disabled={selectableVisible.length === 0}
              onClick={() =>
                setSelected(
                  (current) =>
                    new Set([
                      ...current,
                      ...selectableVisible.map((row) => row.id),
                    ]),
                )
              }
            >
              全選這 {selectableVisible.length} 張
            </Button>
            <Button
              variant="text"
              disabled={chosen.length === 0}
              onClick={() => setSelected(new Set())}
            >
              取消全選
            </Button>
          </div>
          <DataTable
            label="可挑的查驗單"
            rows={visible}
            columns={columns}
            rowKey={(row) => row.id}
            rowClassName={(row) =>
              `report-new-card${selected.has(row.id) ? ' checklists-row-selected' : ''}`
            }
            emptyState={
              <EmptyState
                kind="empty"
                subject="查驗單"
                description={
                  show === 'open'
                    ? '沒有可選的查驗單（已完成、還沒收進報告的）。'
                    : '沒有符合條件的查驗單。'
                }
                action={
                  show === 'open'
                    ? { label: '改看全部', onClick: () => setShow('all') }
                    : undefined
                }
              />
            }
          />
          <div className="report-new-checks">
            {check.levelConflict && (
              <Notice variant="error" autoReveal={false}>
                一份報告不能同時有自主檢查和抽查（驗），請改選。
              </Notice>
            )}
            {mixed && (
              <Notice variant="info" autoReveal={false}>
                {mixed}。
              </Notice>
            )}
            {check.openDefects > 0 && (
              <Notice variant="info" autoReveal={false}>
                還有 {check.openDefects}{' '}
                筆缺失尚未改善完成，仍可做報告，報告會印出目前狀態。
              </Notice>
            )}
          </div>
          {chosen.length > 0 && (
            <p className="text-note">
              報告標題：{expectedTitle(chosen, new Date())}
              ｜編號會在建立時自動配
            </p>
          )}
          {!reselect && (
            <details className="report-new-options">
              <summary>其他選項</summary>
              <ReportTemplateChoice choice={template} />
            </details>
          )}
          {error && (
            <Notice variant="error">
              <p>{error.message}</p>
              {error.reload && (
                <Button
                  onClick={() => {
                    setError(null)
                    setReload((value) => value + 1)
                  }}
                >
                  重新載入清單
                </Button>
              )}
            </Notice>
          )}
          {reselect ? (
            <BottomBar
              aria-label="調整收錄"
              aria-busy={reselect.busy || undefined}
              desktopSticky
              note={
                <>
                  已選 {chosen.length} 張
                  {disabledReason && (
                    <span className="report-new-note-text">
                      ｜{disabledReason}
                    </span>
                  )}
                </>
              }
            >
              <Button onClick={reselect.onCancel}>取消</Button>
              <Button
                variant="primary"
                disabled={blocked || reselect.busy}
                onClick={() => reselect.onSave(taskIds)}
              >
                {reselect.busy ? '正在儲存…' : '儲存收錄範圍'}
              </Button>
            </BottomBar>
          ) : (
            <BottomBar
              aria-label="做成報告"
              aria-busy={busy !== null || undefined}
              desktopSticky
              note={
                <>
                  <span className="report-new-note-text">
                    已選 {chosen.length} 張
                  </span>
                  <Button
                    variant="text"
                    disabled={blocked || busy !== null}
                    onClick={() => setGrouping(true)}
                  >
                    依系統與類型各做一份
                  </Button>
                  {disabledReason && <> ｜{disabledReason}</>}
                  {splitHint && (
                    <span className="report-new-split-hint">{splitHint}</span>
                  )}
                </>
              }
            >
              <Button
                disabled={blocked || busy !== null}
                aria-describedby={blocked ? 'report-new-status' : undefined}
                onClick={() => void create('form')}
              >
                確認資料 ▸
              </Button>
              <Button
                variant="primary"
                disabled={blocked || busy !== null}
                aria-describedby={blocked ? 'report-new-status' : undefined}
                onClick={() => void create('generate')}
              >
                {busy === 'generate' ? '正在產生…' : '產生報告'}
              </Button>
            </BottomBar>
          )}
        </>
      )}
      {grouping && (
        <GroupPreviewDialog
          projectId={projectId}
          taskIds={taskIds}
          ledger={ledger}
          templateVersionId={template.selected?.active_version_id}
          onCancel={() => setGrouping(false)}
          onCreated={(count) => {
            setGrouping(false)
            navigate(reportsPath, { state: { createdDrafts: count } })
          }}
        />
      )}
    </section>
  )
}

/** 換專案時整頁重來，不殘留上一個專案的清單與選取。 */
export default function ReportNewPage(
  props: Parameters<typeof ReportNewContent>[0],
) {
  const { projectId } = useParams()
  return <ReportNewContent key={projectId} {...props} />
}
