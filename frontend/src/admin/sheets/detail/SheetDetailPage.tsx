import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import {
  Badge,
  BadgeRow,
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
  FormField,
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
  type SheetAction,
  type SheetDetail,
  type ZoneItem,
} from '../../../sheets'
import { PageHeader } from '../../../components/PageHeader'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import { listProjectMembers, type ProjectMember } from '../../projects/api'
import {
  nextStep,
  STATUS_LABELS,
  TYPE_LABELS,
  sheetStatusLabel,
  sheetStatusVariant,
} from '../sheetFacts'
import { sheetError, sheetsReady } from '../resources'
import '../sheets.css'
import SheetPanel from './SheetPanel'
import { clearSheetListMemory } from '../listMemory'
import * as projectState from '../../projectHome/ProjectSectionShell'

type Action =
  | 'dispatch'
  | 'assign'
  | 'cancel'
  | 'delete'
  | 'restore'
  | 'correct_basics'
  | 'edit'
const TITLES: Record<Action, string> = {
  dispatch: '派給誰？',
  assign: '改派',
  cancel: '作廢這張查驗單？',
  delete: '刪除這張查驗單？',
  restore: '恢復這張查驗單？',
  correct_basics: '更正基本資料',
  edit: '修改內容',
}
const CONFIRM: Record<Action, string> = {
  dispatch: '確認派出',
  assign: '確認改派',
  cancel: '確認作廢',
  delete: '確認刪除',
  restore: '確認恢復',
  correct_basics: '確認更正',
  edit: '儲存修改',
}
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

/** 內業單頁：網址分頁、伺服器動作提示與有原因的更正流程。 */
export default function SheetDetailPage({
  canCreate = false,
}: {
  canCreate?: boolean
}) {
  const { projectId = '', sheetId = '' } = useParams()
  const navigate = useNavigate()
  const lifecycle = projectState.useProjectLifecycleState()
  const readOnly = lifecycle !== 'ACTIVE'
  const location = useLocation()
  const base = `/projects/${projectId}/sheets`
  const detailPath = `${base}/${sheetId}`
  const suffix = location.pathname.slice(detailPath.length).replace(/^\//, '')
  const tab = TABS.some((t) => t.id === suffix) ? suffix : ''
  const [sheet, setSheet] = useState<SheetDetail | null>(null)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const [reason, setReason] = useState('')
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

  useEffect(() => {
    let active = true
    void sheetsReady
      .then(() => sheetsApi.get(sheetId))
      .then((value) => {
        if (active) {
          if (value.project_id !== projectId) {
            setError('找不到這張查驗單。')
            setSheet(null)
          } else {
            setSheet(value)
            setError('')
          }
        }
      })
      .catch((e: unknown) => {
        if (active) setError(sheetError(e))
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
    setBlockedReport(null)
    try {
      if (action === 'delete') {
        await sheetsApi.remove(sheet.id)
        clearSheetListMemory()
        navigate(base, { state: { notice: '已刪除查驗單。' } })
        return
      }
      if (action === 'dispatch')
        await sheetsApi.dispatch(sheet.id, { assignee_id: assignee })
      if (action === 'assign')
        await sheetsApi.assign(sheet.id, { assignee_id: assignee || null })
      if (action === 'cancel')
        await sheetsApi.cancel(sheet.id, { reason: reason.trim() })
      if (action === 'restore') await sheetsApi.restore(sheet.id)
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
          await sheetsApi.correctBasics(sheet.id, {
            expected_row_version: sheet.row_version,
            reason: reason.trim(),
            changes: changes as CorrectionChanges,
          })
        else {
          const { system, phase, ...fields } = changes
          await sheetsApi.update(sheet.id, {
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
      setNotice(`${CONFIRM[action].replace(/^確認/, '已')}。`)
      setAction(null)
      if (action === 'cancel' && reopen) {
        navigate(`${base}/new?from=${sheet.id}`)
        return
      }
      setReload((n) => n + 1)
    } catch (e) {
      setError(sheetError(e))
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
        <Link to={base}>返回查驗單清單</Link>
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
  const wrong =
    sheet.status === 'DRAFT'
      ? '這張單還沒派出。'
      : sheet.status === 'PENDING'
        ? '這張單已派出，但現場還沒有人開始填。'
        : sheet.status === 'CANCELLED'
          ? `這張單已作廢（${
              STATUS_LABELS[sheet.cancelled?.from_status ?? 'PENDING']
            }；原因：${
              sheet.cancelled?.reason ?? '未記錄'
            }）。不算進度、不進報告，紀錄還在。`
          : sheet.status === 'COMPLETED'
            ? '這張單已完成，不能刪除。整張弄錯可以作廢；資料寫錯可以更正基本資料，舊值會保留。'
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
  const primary = can('dispatch') ? (
    <Button variant="primary" onClick={() => void openAction('dispatch')}>
      派出
    </Button>
  ) : sheet.status === 'COMPLETED' && sheet.deficiency.open > 0 ? (
    <Button
      variant="primary"
      onClick={() =>
        navigate(`${detailPath}/deficiencies`, { state: location.state })
      }
    >
      處理缺失
    </Button>
  ) : can('make_report') && !sheet.report_refs.length ? (
    <Link className="btn btn-primary" to={toReport}>
      做成報告
    </Link>
  ) : null

  const infoFields = [
    ['檢查表', sheet.checklist.title],
    ['位置', sheet.zone?.name],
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
    ['預定完成日', sheet.due_date],
    ['派給', sheet.assignee?.name_zh],
    ['開始填寫', sheet.started_by_user?.name_zh],
    ['完成查驗', sheet.completed_by_user?.name_zh],
    ['檢查人員', sheet.actual_inspector],
    ['檢查日期', sheet.inspection_date],
    ...(sheet.intake
      ? [
          ['進場日', sheet.intake.arrival_date],
          ['送貨單號', sheet.intake.delivery_no],
          ['存放位置', sheet.intake.storage_location],
          [
            '進貨數量',
            [sheet.intake.received_qty, sheet.intake.received_qty_unit]
              .filter(Boolean)
              .join(' '),
          ],
        ]
      : []),
    ...(sheet.test
      ? [
          ['介質', sheet.test.medium],
          ['測試壓力', sheet.test.test_pressure],
        ]
      : []),
  ]

  return (
    <article
      className={
        sheet.name.length > 26
          ? 'sheets-page sheet-detail sheet-long-name'
          : 'sheets-page sheet-detail'
      }
    >
      <Link to={back} state={{ restoreSheetList: true }} className="back-link">
        返回查驗單清單
      </Link>
      <PageHeader
        title={sheet.name}
        action={
          <BadgeRow>
            <Badge variant={sheetStatusVariant(sheet)}>
              {sheetStatusLabel(sheet)}
            </Badge>
            {sheet.overdue.is_overdue && (
              <Badge variant="danger">逾期 {sheet.overdue.days} 天</Badge>
            )}
            <Badge>{TYPE_LABELS[sheet.inspection_type]}</Badge>
            <Badge>{sheet.system.name}</Badge>
          </BadgeRow>
        }
      />
      <details
        className="sheet-info"
        open={window.innerWidth >= 640 || undefined}
      >
        <summary>詳細資料</summary>
        <div className="sheet-info-grid">
          {infoFields
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <InfoRow
                key={label}
                label={label}
                value={keepTogether(value || '')}
              />
            ))}
        </div>
        {infoFields.some(([, value]) => !value) && (
          <p className="sheet-missing">
            未填：
            {infoFields
              .filter(([, value]) => !value)
              .map(([label]) => label)
              .join('、')}
          </p>
        )}
      </details>
      <StatusSentences
        is={`${TYPE_LABELS[sheet.inspection_type]}查驗單`}
        now={`已填齊 ${sheet.progress.complete_count}/${
          sheet.progress.point_count
        } 項，${sheet.progress.fail_count} 項不符合`}
        next={nextStep(sheet)}
      />
      {notice && <Notice variant="success">{notice}</Notice>}
      {error && !action && (
        <Notice variant="error">
          {error}{' '}
          <Button onClick={() => setReload((n) => n + 1)}>重新載入</Button>
        </Notice>
      )}
      <RowActions>
        <span className="sheet-desktop-primary">{primary}</span>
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
      <PageTabs
        tabs={TABS.map((item) => ({
          ...item,
          label:
            item.id === ''
              ? `${item.label}（${sheet.progress.point_count}）`
              : item.id === 'deficiencies'
                ? `${item.label}（${sheet.deficiency.total}）`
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
      <section
        role="tabpanel"
        id="sheet-panel"
        aria-label={TABS.find((t) => t.id === tab)?.label}
      >
        <SheetPanel
          key={`${sheet.id}:${tab}:${reload}`}
          sheet={sheet}
          tab={tab}
        />
      </section>
      {readOnly && (
        <p>專案已{lifecycle === 'CLOSED' ? '結案' : '封存'}，查驗資料唯讀。</p>
      )}
      {sheet.report_refs.length > 0 && (
        <p>
          已收進報告的單，更正基本資料不會改到已核發的報告；
          要改報告，請專案經理按「更正這份報告」。
        </p>
      )}
      <DangerZone
        description={wrong
          .split('。')
          .filter(Boolean)
          .map((text) => (
            <span className="sheet-sentence" key={text}>
              {text}。
            </span>
          ))}
      >
        {can('edit') && (
          <DangerAction
            description="資料填錯可以修改內容。"
            action={
              <Button onClick={() => void openAction('edit')}>修改內容</Button>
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
              <Button onClick={() => void openAction('restore')}>恢復</Button>
            }
          />
        )}
        {!readOnly &&
          !can('delete') &&
          !sheet.has_record &&
          sheet.status !== 'COMPLETED' && (
            <li className="sheet-guidance">
              要刪除這張單，請找{sheet.started_at ? '專案經理' : '專案工程師'}
              。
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
      {primary && !action && (
        <div className="sheet-mobile-primary">
          <BottomBar>{primary}</BottomBar>
        </div>
      )}
      {action && (
        <ConfirmBox
          role="dialog"
          modal
          asForm
          initialFocus="heading"
          title={TITLES[action]}
          variant={
            action === 'delete' || action === 'cancel' ? 'danger' : 'neutral'
          }
          confirmLabel={CONFIRM[action]}
          busy={busy}
          onCancel={() => setAction(null)}
          onConfirm={confirm}
        >
          {action === 'cancel' && (
            <p>紀錄保留。不算進度、不進報告，可以恢復。</p>
          )}
          {action === 'delete' && (
            <p>紀錄：這張單沒有任何紀錄。刪除後無法復原，操作紀錄會保留。</p>
          )}
          {action === 'restore' && (
            <p>恢復後回到作廢前的狀態，重新計入進度。</p>
          )}
          {(action === 'assign' || action === 'dispatch') && (
            <label>
              派給
              <select
                value={assignee}
                required={sheet.status !== 'DRAFT' || action === 'dispatch'}
                onChange={(e) => setAssignee(e.target.value)}
              >
                <option value="">
                  {action === 'assign' && sheet.status === 'DRAFT'
                    ? '稍後再指派'
                    : '請選擇'}
                </option>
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
          )}
          {(action === 'correct_basics' || action === 'edit') && (
            <>
              <p>舊的值會保留在紀錄裡。</p>
              <div className="sheet-form-grid">
                <label>
                  分項名稱（必填）
                  <input
                    id="sheet-field-name"
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={
                      fieldErrors.name ? 'sheet-error-name' : undefined
                    }
                    required
                    value={form.name ?? ''}
                    onChange={(e) =>
                      setForm({ ...form, name: e.target.value })
                    }
                  />
                  {fieldErrors.name && (
                    <span className="field-error" id="sheet-error-name">
                      {fieldErrors.name}
                    </span>
                  )}
                </label>
                <label>
                  位置（選填）
                  <select
                    id="sheet-field-zone_id"
                    aria-invalid={Boolean(fieldErrors.zone_id)}
                    aria-describedby={
                      fieldErrors.zone_id ? 'sheet-error-zone_id' : undefined
                    }
                    value={form.zone_id ?? ''}
                    onChange={(e) =>
                      setForm({ ...form, zone_id: e.target.value })
                    }
                  >
                    <option value="">未選擇</option>
                    {zones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.zone_id && (
                    <span className="field-error" id="sheet-error-zone_id">
                      {fieldErrors.zone_id}
                    </span>
                  )}
                </label>
                {action === 'edit' && (
                  <>
                    <FormField
                      label="系統（必填）"
                      id="sheet-field-system"
                      error={fieldErrors.system}
                    >
                      {(control) => (
                        <>
                          <input
                            {...control}
                            required
                            list="sheet-system-options"
                            value={form.system ?? ''}
                            onChange={(e) =>
                              setForm({ ...form, system: e.target.value })
                            }
                          />
                          <datalist id="sheet-system-options">
                            {systems.map((s) => (
                              <option key={s.name} value={s.name} />
                            ))}
                          </datalist>
                        </>
                      )}
                    </FormField>
                    {sheet.inspection_type === 'BUILD' && (
                      <FormField
                        label="時機（選填）"
                        id="sheet-field-phase"
                        error={fieldErrors.phase}
                      >
                        {(control) => (
                          <select
                            {...control}
                            value={form.phase ?? ''}
                            onChange={(e) =>
                              setForm({ ...form, phase: e.target.value })
                            }
                          >
                            <option value="">未選擇</option>
                            <option value="BEFORE">施工前</option>
                            <option value="DURING">施工中</option>
                            <option value="AFTER">施工後</option>
                          </select>
                        )}
                      </FormField>
                    )}
                    <FormField
                      label="預定完成日（選填）"
                      id="sheet-field-due_date"
                      error={fieldErrors.due_date}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="date"
                          value={form.due_date ?? ''}
                          onChange={(e) =>
                            setForm({ ...form, due_date: e.target.value })
                          }
                        />
                      )}
                    </FormField>
                    <FormField
                      label="批次（選填）"
                      id="sheet-field-batch_id"
                      error={fieldErrors.batch_id}
                    >
                      {(control) => (
                        <select
                          {...control}
                          value={form.batch_id ?? ''}
                          onChange={(e) =>
                            setForm({ ...form, batch_id: e.target.value })
                          }
                        >
                          <option value="">未選擇</option>
                          {batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </FormField>
                  </>
                )}
                {[
                  ['location_text', '位置補充（選填）', 'text'],
                  ...(sheet.intake
                    ? [
                        ['arrival_date', '進場日（選填）', 'date'],
                        ['delivery_no', '送貨單號（選填）', 'text'],
                        ...(action === 'edit'
                          ? [['storage_location', '存放位置（選填）', 'text']]
                          : []),
                      ]
                    : []),
                  ...(action === 'edit' && sheet.test
                    ? [
                        ['medium', '介質（選填）', 'text'],
                        ['test_pressure', '測試壓力（選填）', 'text'],
                      ]
                    : []),
                ].map(([key, label, type]) => (
                  <label key={key}>
                    {label}
                    <input
                      type={type}
                      id={`sheet-field-${key}`}
                      aria-invalid={Boolean(fieldErrors[key])}
                      aria-describedby={
                        fieldErrors[key] ? `sheet-error-${key}` : undefined
                      }
                      value={form[key] ?? ''}
                      onChange={(e) =>
                        setForm({ ...form, [key]: e.target.value })
                      }
                    />
                    {fieldErrors[key] && (
                      <span className="field-error" id={`sheet-error-${key}`}>
                        {fieldErrors[key]}
                      </span>
                    )}
                  </label>
                ))}
                {sheet.intake && (
                  <div className="sheet-quantity-row">
                    {[
                      ['received_qty', '進貨數量（選填）'],
                      ['received_qty_unit', '單位（選填）'],
                    ].map(([key, label]) => (
                      <FormField
                        key={key}
                        label={label}
                        id={`sheet-field-${key}`}
                        error={fieldErrors[key]}
                      >
                        {(control) => (
                          <input
                            {...control}
                            value={form[key] ?? ''}
                            onChange={(e) =>
                              setForm({ ...form, [key]: e.target.value })
                            }
                          />
                        )}
                      </FormField>
                    ))}
                  </div>
                )}
                {action === 'correct_basics' && (
                  <FormField
                    label="實際檢查日（選填）"
                    id="sheet-field-inspection_date"
                    error={fieldErrors.inspection_date}
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="date"
                        value={form.inspection_date ?? ''}
                        onChange={(e) =>
                          setForm({ ...form, inspection_date: e.target.value })
                        }
                      />
                    )}
                  </FormField>
                )}
              </div>
            </>
          )}
          {(action === 'cancel' || action === 'correct_basics') && (
            <label>
              原因（必填）
              <textarea
                id="sheet-field-reason"
                aria-invalid={Boolean(fieldErrors.reason)}
                aria-describedby={
                  fieldErrors.reason ? 'sheet-error-reason' : undefined
                }
                required
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              {fieldErrors.reason && (
                <span className="field-error" id="sheet-error-reason">
                  {fieldErrors.reason}
                </span>
              )}
            </label>
          )}
          {action === 'cancel' && (
            <label className="sheet-check">
              <input
                type="checkbox"
                checked={reopen}
                onChange={(e) => setReopen(e.target.checked)}
              />
              作廢後照這張再開
            </label>
          )}
          {error && <Notice variant="error">{error}</Notice>}
          {blockedReport && (
            <>
              <p>
                不能作廢：這張單已收進已核發的報告 {blockedReport.number}。
                請專案經理到報告頁按「更正這份報告」。
              </p>
              <Link to={`/projects/${projectId}/reports/${blockedReport.id}`}>
                前往報告 {blockedReport.number}
              </Link>
            </>
          )}
        </ConfirmBox>
      )}
    </article>
  )
}
