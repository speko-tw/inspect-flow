import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import {
  BottomBar,
  Button,
  Card,
  ChipFilter,
  Field,
  Input,
  SegmentedFilter,
} from '../../../components'
import { BackLink } from '../../../layout/BackLink'
import { BUTTON_COPY } from '../../../terms'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { useProjectLifecycleState } from '../../projectHome/ProjectSectionShell'
import { canOpenSheet } from '../../projectHome/permissions'
import { PickTemplate } from '../open/InlineChoices'
import { SelectField } from '../open/OpenFields'
import { OpenResult } from '../open/OpenResult'
import {
  DiscardConfirm,
  UnknownActions,
  UnknownResultNotice,
} from '../open/OpenSubmissionParts'
import { SystemField, TypeField } from '../open/OpenSharedFields'
import {
  emptyForm,
  selectChecklist,
  selectType,
  type OpenForm,
} from '../open/openForm'
import { useOpenSheet } from '../open/useOpenSheet'
import { useOpenSubmission } from '../open/useOpenSubmission'
import { sheetsApi, batchesApi, type DuplicateMatch } from '../../../sheets'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { ManyPaste } from './ManyPaste'
import { ManyRows } from './ManyRows'
import {
  blankRow,
  effectiveZones,
  zoneList as zoneListOf,
  isFilled,
  NO_ZONE,
  rowForm,
  sheetsOf,
  toOpenRows,
  sharedZoneIds,
  validateMany,
  withTrailingBlank,
  type ManyRow,
  type RowErrors,
} from './manyForm'
import styles from './openMany.module.css'

/** 暫存用的快照：共用設定加所有列。 */
type Snapshot = { shared: OpenForm; rows: ManyRow[] }

/** SHT-R34～R36、AC20、AC21：一次開多張。 */
export default function OpenManyPage({
  viewerPermissions,
  canApplyTemplates = false,
  userId = '',
}: {
  viewerPermissions: string[]
  canApplyTemplates?: boolean
  userId?: string
}) {
  const { projectId = '' } = useParams()
  const lifecycle = useProjectLifecycleState()
  if (!canOpenSheet(viewerPermissions, lifecycle)) {
    return (
      <Notice variant="info">
        目前無法開單：需要開單權限，且專案須進行中。
      </Notice>
    )
  }
  return (
    <OpenManyForm
      key={projectId}
      projectId={projectId}
      canApplyTemplates={canApplyTemplates}
      userId={userId}
    />
  )
}

function initialRows(): ManyRow[] {
  const phone =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(max-width: 40rem)').matches
  return Array.from({ length: phone ? 1 : 3 }, blankRow)
}

function OpenManyForm({
  projectId,
  canApplyTemplates,
  userId,
}: {
  projectId: string
  canApplyTemplates: boolean
  userId: string
}) {
  const navigate = useNavigate()
  const data = useOpenSheet(projectId, null)
  const { form: shared, setForm: setShared } = data
  const [rows, setRows] = useState<ManyRow[]>(initialRows)
  const submission = useOpenSubmission<Snapshot>({ projectId, userId })
  const { saved, unknown, busy, result, failure, discarding } = submission
  const [local, setLocal] = useState<{
    shared: RowErrors
    rows: Record<string, RowErrors>
  }>({ shared: {}, rows: {} })
  const [localMessage, setLocalMessage] = useState('')
  const [enterOtherSystem, setEnterOtherSystem] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const [undone, setUndone] = useState(false)
  const [dialog, setDialog] = useState<'template' | null>(null)
  const [sharedZonesOpen, setSharedZonesOpen] = useState(false)
  const location = useLocation()
  const [pasteUndo, setPasteUndo] = useState<{
    rows: ManyRow[]
    count: number
  } | null>(null)
  const [duplicates, setDuplicates] = useState<{
    key: string
    byRow: Record<string, DuplicateMatch[]>
    error: boolean
  }>({ key: '', byRow: {}, error: false })
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const [creatingBatches, setCreatingBatches] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [confirmSwitch, setConfirmSwitch] = useState(false)
  const carried = useRef(false)

  const back = `/projects/${projectId}/sheets`
  const filled = useMemo(() => rows.filter(isFilled), [rows])
  const total = filled.reduce((sum, row) => sum + sheetsOf(shared, row), 0)
  // 「種」＝不同的分項名稱（忽略大小寫與空白）。
  const kinds = new Set(
    filled.map((row) => row.name.trim().toLowerCase().replace(/\s+/g, '')),
  ).size
  const dirty = data.dirty || filled.length > 0
  const guard = useUnsavedNavigationGuard(
    dirty && !result && !data.loading && !switching,
  )

  // 重新整理後接續未確認的送出：把當時的共用設定與各列放回（唯讀）。
  useEffect(() => {
    if (!saved || restored.current || data.loading) return
    restored.current = true
    setShared(saved.form.shared)
    setRows(withTrailingBlank(saved.form.rows))
  }, [saved, data.loading, setShared])

  // 伺服器回的錯誤依「第幾列」對回表格列（只算有填的列，與送出順序一致）。
  const serverRows: Record<string, RowErrors> = {}
  if (failure) {
    filled.forEach((row, index) => {
      if (failure.rowFields[index])
        serverRows[row.id] = failure.rowFields[index]
    })
  }
  const rowErrors = failure ? serverRows : local.rows
  const sharedErrors: RowErrors = failure
    ? {
        ...(Object.values(serverRows).some((item) => item.system)
          ? { system: '請檢查系統後再試一次。' }
          : {}),
      }
    : local.shared
  const badRows = Object.keys(rowErrors).length
  const unplaced = failure?.unplaced ?? []

  useEffect(() => {
    if (!submission.focusRequest) return
    root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [submission.focusRequest])

  function changeShared(next: Partial<OpenForm>) {
    const match = next.system
      ? data.systems.find((system) => system.name === next.system?.name)
      : undefined
    setShared((previous) => ({
      ...previous,
      ...next,
      ...(match && next.system
        ? { system: { name: match.name, code: match.code } }
        : {}),
    }))
  }

  const changeRows = useCallback(
    (update: (previous: ManyRow[]) => ManyRow[]) =>
      setRows((previous) => withTrailingBlank(update(previous))),
    [],
  )
  const lists = useMemo(
    () => ({
      zones: data.zones,
      batches: data.batches,
      assignees: data.assignees,
      checklists: data.checklists,
    }),
    [data.zones, data.batches, data.assignees, data.checklists],
  )
  const pasteCtx = useMemo(
    () => ({
      type: shared.inspection_type,
      zones: data.zones,
      batches: data.batches,
      sharedZoneCount: sharedZoneIds(shared).length,
      existingSheets: total,
    }),
    [shared, data.zones, data.batches, total],
  )

  // 從單張頁切過來：把單張填的內容放進共用設定與第 1 列。
  useEffect(() => {
    const carry = (location.state as { carry?: OpenForm } | null)?.carry
    if (!carry || carried.current || data.loading || saved) return
    carried.current = true
    const intake = carry.inspection_type === 'INTAKE'
    const row = blankRow()
    row.name = carry.name
    row.zone_ids = carry.locations
      .map((item) => item.zone_id)
      .filter((id): id is string => Boolean(id))
    row.tag = intake ? (carry.delivery_no ?? '') : (carry.batch_id ?? '')
    row.received_qty_unit = carry.received_qty_unit ?? ''
    row.location_text = carry.location_text ?? ''
    carry.locations.forEach((item) => {
      if (item.received_qty)
        row.qty[item.zone_id ?? NO_ZONE] = item.received_qty
    })
    setShared({
      ...carry,
      name: '',
      locations: [],
      delivery_no: null,
      batch_id: null,
      received_qty_unit: null,
      location_text: undefined,
      from_task_id: undefined,
    })
    setRows(withTrailingBlank([row]))
  }, [location.state, data.loading, saved, setShared])

  // 逐列重複提醒（只提醒，不擋送出）：名稱加有效位置，停手 0.6 秒後問伺服器。
  const probeKey = JSON.stringify(
    filled.map((row) => [
      row.id,
      row.name.trim(),
      effectiveZones(shared, row),
    ]),
  )
  useEffect(() => {
    let active = true
    const probes: { rowId: string; name: string; zone_id: string | null }[] =
      []
    for (const row of filled) {
      if (!row.name.trim()) continue
      for (const zoneId of zoneListOf(shared, row))
        probes.push({ rowId: row.id, name: row.name.trim(), zone_id: zoneId })
    }
    if (!probes.length || probes.length > 50 || result) return
    const timer = setTimeout(() => {
      sheetsApi
        .checkDuplicates(projectId, {
          items: probes.map(({ name, zone_id }) => ({ name, zone_id })),
        })
        .then((response) => {
          if (!active) return
          const byRow: Record<string, DuplicateMatch[]> = {}
          response.items.forEach((item) => {
            const rowId = probes[item.index]?.rowId
            if (!rowId) return
            const seen = byRow[rowId] ?? []
            for (const match of item.matches)
              if (!seen.some((other) => other.id === match.id))
                seen.push(match)
            if (seen.length) byRow[rowId] = seen
          })
          setDuplicates({ key: probeKey, byRow, error: false })
        })
        .catch(() => {
          if (active) setDuplicates({ key: probeKey, byRow: {}, error: true })
        })
    }, 600)
    return () => {
      active = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probeKey, projectId, result])
  const visibleDuplicates = useMemo(() => {
    if (duplicates.key !== probeKey) return {}
    return Object.fromEntries(
      Object.entries(duplicates.byRow).filter(([id]) => !dismissed.has(id)),
    )
  }, [duplicates, probeKey, dismissed])
  const dismissDuplicate = useCallback(
    (id: string) => setDismissed((previous) => new Set(previous).add(id)),
    [],
  )

  function switchToOne() {
    setSwitching(true)
  }
  useEffect(() => {
    if (!switching) return
    const first = rows.find(isFilled)
    navigate(`/projects/${projectId}/sheets/new`, {
      state: { carry: first ? rowForm(shared, first) : shared },
    })
    // 只在按下切換的那一刻執行。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switching])

  async function submit(mode: 'DRAFT' | 'DISPATCH') {
    const problems = validateMany(shared, rows, mode === 'DISPATCH')
    setLocal(problems)
    submission.setFailure(null)
    if (problems.total) {
      setLocalMessage(
        Object.keys(problems.rows).length
          ? `有 ${Object.keys(problems.rows).length} 列要補。`
          : '請補齊標示的欄位。',
      )
      // 把第一個有問題的列展開（位置錯誤時要看得到）。
      const bad = Object.keys(problems.rows)
      if (bad.length)
        setRows((previous) =>
          previous.map((row) =>
            bad.includes(row.id) && problems.rows[row.id].locations
              ? { ...row, open: true }
              : row,
          ),
        )
      submission.requestFocus()
      return
    }
    setLocalMessage('')
    // 貼上帶來的新批次名稱：先建立，再用 id 開單；開單失敗時批次保留（只是標籤）。
    let sendRows = rows
    const names = [
      ...new Set(
        rows
          .filter(isFilled)
          .map((row) => row.new_batch.trim())
          .filter(Boolean),
      ),
    ]
    if (names.length) {
      setCreatingBatches(true)
      try {
        const created: Record<string, string> = {}
        for (const name of names) {
          const batch = await batchesApi.create(projectId, { name })
          created[name] = batch.id
          data.setBatches((previous) => [...previous, batch])
        }
        sendRows = rows.map((row) =>
          row.new_batch && created[row.new_batch.trim()]
            ? { ...row, tag: created[row.new_batch.trim()], new_batch: '' }
            : row,
        )
        setRows(sendRows)
      } catch {
        setLocalMessage('新增批次失敗，請再試一次。')
        submission.requestFocus()
        return
      } finally {
        setCreatingBatches(false)
      }
    }
    await submission.submit(
      { mode, rows: toOpenRows(shared, sendRows) },
      { shared, rows: sendRows },
    )
  }

  const message =
    localMessage ||
    (failure
      ? badRows
        ? `有 ${badRows} 列要補。`
        : '請依下方說明處理後再試一次。'
      : '')

  if (data.loading)
    return (
      <Notice variant="info" autoReveal={false}>
        載入開單資料中…
      </Notice>
    )
  if (data.loadError)
    return (
      <Notice variant="error">
        {data.loadError}
        <Button onClick={data.reload}>重新載入</Button>
      </Notice>
    )
  if (result)
    return (
      <OpenResult
        result={result}
        projectId={projectId}
        onRepeat={(id) =>
          navigate(`/projects/${projectId}/sheets/new?from=${id}`)
        }
        onUndone={() => {
          submission.resetKey()
          submission.setResult(null)
          setShared(emptyForm())
          data.resetBaseline(JSON.stringify(emptyForm()))
          setRows(initialRows())
          setUndone(true)
        }}
      />
    )

  const lockable = (title: string) => (unknown ? `${title}（已鎖住）` : title)
  return (
    <div className={styles.page} ref={root}>
      <div className={styles.header}>
        <BackLink to={back}>{BUTTON_COPY.backTo('查驗單清單')}</BackLink>
        <h2 className={styles.title}>開查驗單</h2>
        <SegmentedFilter
          label="開單方式"
          value="many"
          options={[
            { value: 'one', label: '一張' },
            { value: 'many', label: '一次多張' },
          ]}
          onChange={(value) => {
            if (value !== 'one') return
            // 一張只能帶一張：填了多列要先說明，不默默丟掉。
            if (filled.length > 1) setConfirmSwitch(true)
            else switchToOne()
          }}
        />
      </div>
      <div className={styles.intro}>
        <p className="meta-data">
          {unknown
            ? '已送出，下一步：按「再確認一次」'
            : `將建立 ${total} 張（${kinds} 種）。填列或貼上；沒問題按「全部建立並派出」`}
        </p>
      </div>
      {undone && <Notice>已復原這批，沒有留下查驗單。</Notice>}
      {unknown && (
        <UnknownResultNotice
          busy={busy}
          onDiscard={() => submission.setDiscarding(true)}
        />
      )}
      {message && (
        <Notice variant="error" autoReveal={false}>
          {`沒有建立任何一張單：${message}你填的內容還在`}
        </Notice>
      )}
      <fieldset disabled={busy || creatingBatches} className={styles.form}>
        <legend className="visually-hidden">開單資料</legend>
        <fieldset className={styles.contents} disabled={unknown}>
          <Card className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className="section-title">
                {lockable('共用設定（每列都可另選）')}
              </h2>
              <div className={styles.headerActions}>
                {canApplyTemplates && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setDialog('template')}
                  >
                    從檢查表範本挑一份
                  </Button>
                )}
                <Link
                  className="btn btn-secondary"
                  to={`/projects/${projectId}/checklists/new`}
                >
                  自己建立新的檢查表
                </Link>
                <label className={styles.compactCheck}>
                  <input
                    type="checkbox"
                    checked={shared.later}
                    onChange={(e) => changeShared({ later: e.target.checked })}
                  />
                  <span>稍後再指派（存成草稿）</span>
                </label>
              </div>
            </div>
            <TypeField
              showHint={false}
              value={shared.inspection_type}
              onChange={(type) => {
                setEnterOtherSystem(false)
                setShared(selectType(shared, type, data.checklists))
                // 換類型：各列另選的檢查表與批次可能不屬於新類型，回到沿用。
                setRows((previous) =>
                  previous.map((row) => ({
                    ...row,
                    checklist_id: null,
                    tag: '',
                  })),
                )
              }}
            />
            <div className={styles.settings}>
              <SystemField
                form={shared}
                systems={data.systems}
                error={sharedErrors.system}
                enterOther={enterOtherSystem}
                onEnterOther={setEnterOtherSystem}
                change={changeShared}
                hint="預設跟著檢查表"
              />
              <SelectField
                name="checklist_id"
                label="檢查表"
                required
                value={shared.checklist_id}
                error={sharedErrors.checklist_id}
                onChange={(id) => {
                  setEnterOtherSystem(false)
                  setShared(
                    selectChecklist(
                      shared,
                      data.checklists.find((item) => item.id === id),
                    ),
                  )
                }}
              >
                <option value="">選檢查表</option>
                {data.checklists
                  .filter(
                    (item) =>
                      item.inspection_type === shared.inspection_type ||
                      item.inspection_type === null,
                  )
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
              </SelectField>
              <div className={styles.cell}>
                <span className={styles.settingLabel}>
                  位置
                  {shared.inspection_type === 'BUILD'
                    ? '（必填）'
                    : '（共用，選填）'}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  aria-expanded={sharedZonesOpen}
                  aria-controls="many-shared-zones"
                  className={styles.zoneButton}
                  onClick={() => setSharedZonesOpen((value) => !value)}
                >
                  {sharedZoneIds(shared)
                    .map(
                      (id) => data.zones.find((zone) => zone.id === id)?.name,
                    )
                    .filter(Boolean)
                    .join('、') || '選位置'}
                </Button>
                <span className="field-hint">列內可另選</span>
              </div>
              {shared.inspection_type === 'INTAKE' && (
                <Field id="many-arrival_date" label="進場日（選填）">
                  <Input
                    type="date"
                    value={shared.arrival_date ?? ''}
                    onChange={(event) =>
                      changeShared({
                        arrival_date: event.target.value || null,
                      })
                    }
                  />
                </Field>
              )}
              <Field id="many-due_date" label="預定完成日（選填）">
                <Input
                  type="date"
                  value={shared.due_date ?? ''}
                  onChange={(event) =>
                    changeShared({ due_date: event.target.value || null })
                  }
                />
              </Field>
              <SelectField
                name="assignee_id"
                label="派給"
                value={shared.assignee_id ?? ''}
                disabled={shared.later}
                error={sharedErrors.assignee_id}
                onChange={(assignee_id) => changeShared({ assignee_id })}
              >
                <option value="">選誰去查</option>
                {data.assignees.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name_zh ?? person.username}
                  </option>
                ))}
              </SelectField>
            </div>
            {sharedZonesOpen && (
              <div id="many-shared-zones" className={styles.expand}>
                <ChipFilter
                  label="共用位置"
                  mode="multi"
                  wrap
                  options={[...data.zones]
                    .sort(
                      (a, b) =>
                        (a.floor ?? '').localeCompare(
                          b.floor ?? '',
                          'zh-Hant',
                          {
                            numeric: true,
                          },
                        ) || a.name.localeCompare(b.name, 'zh-Hant'),
                    )
                    .map((zone) => ({ value: zone.id, label: zone.name }))}
                  values={sharedZoneIds(shared)}
                  onChange={(ids) =>
                    changeShared({
                      locations: ids.map((zone_id) => ({ zone_id })),
                    })
                  }
                />
                <p className="field-hint">
                  列內沒另選位置的，就用這裡的位置。
                </p>
              </div>
            )}
          </Card>
          <Card className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className="section-title">{lockable('要開的單')}</h2>
              <ManyPaste
                ctx={pasteCtx}
                onApply={(pasted) => {
                  setPasteUndo({ rows, count: pasted.length })
                  changeRows((previous) => [
                    ...previous.filter(isFilled),
                    ...pasted,
                  ])
                }}
              />
            </div>
            {pasteUndo && (
              <Notice variant="info" autoReveal={false}>
                已帶入 {pasteUndo.count} 列。貼錯了可以整批復原。
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setRows(withTrailingBlank(pasteUndo.rows))
                    setPasteUndo(null)
                  }}
                >
                  復原貼上
                </Button>
              </Notice>
            )}
            {duplicates.key === probeKey && duplicates.error && (
              <Notice variant="warning" autoReveal={false}>
                沒辦法確認有沒有重複，請先到清單看看有沒有同名的單。仍可繼續建立。
              </Notice>
            )}
            <ManyRows
              rows={rows}
              shared={shared}
              lists={lists}
              projectId={projectId}
              errors={rowErrors}
              duplicates={visibleDuplicates}
              onDismissDuplicate={dismissDuplicate}
              listError={sharedErrors.rows}
              onChange={changeRows}
            />
          </Card>
        </fieldset>
      </fieldset>
      <BottomBar
        aria-label="送出操作"
        desktopSticky
        note={
          unplaced.length
            ? unplaced.join(' ')
            : `將建立 ${total} 張查驗單（${kinds} 種）`
        }
      >
        {unknown ? (
          <UnknownActions
            back={back}
            busy={busy}
            onRecheck={() => void submission.recheck()}
          />
        ) : (
          <>
            <Button
              type="button"
              loading={busy}
              onClick={() => void submit('DRAFT')}
            >
              先存草稿
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={busy}
              disabled={shared.later}
              onClick={() => void submit('DISPATCH')}
            >
              全部建立並派出
            </Button>
          </>
        )}
      </BottomBar>
      {discarding && (
        <DiscardConfirm
          onCancel={() => submission.setDiscarding(false)}
          onConfirm={() => {
            submission.discard()
            const fresh = selectType(
              emptyForm(),
              shared.inspection_type,
              data.checklists,
            )
            setShared(fresh)
            data.resetBaseline(JSON.stringify(fresh))
            setRows(initialRows())
          }}
        />
      )}
      {confirmSwitch && (
        <ConfirmBox
          title="一張只能帶第 1 張"
          role="dialog"
          confirmLabel="只帶第 1 張過去"
          onCancel={() => setConfirmSwitch(false)}
          onConfirm={() => {
            setConfirmSwitch(false)
            switchToOne()
          }}
        >
          <p>
            你填了 {filled.length} 列，切到「一張」只會帶第 1
            張過去，其餘不會保留。
          </p>
          <p>要全部留著，請按取消，繼續在這頁開。</p>
        </ConfirmBox>
      )}
      <UnsavedLeaveBox guard={guard} />
      {dialog === 'template' && (
        <PickTemplate
          key={shared.inspection_type}
          projectId={projectId}
          type={shared.inspection_type}
          onCancel={() => setDialog(null)}
          onAdded={(items, id) => {
            data.setChecklists(items)
            setEnterOtherSystem(false)
            setShared((previous) =>
              selectChecklist(
                previous,
                items.find((item) => item.id === id),
              ),
            )
            setDialog(null)
          }}
        />
      )}
    </div>
  )
}
