import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { BackLink } from '../../../layout/BackLink'
import { BUTTON_COPY } from '../../../terms'
import {
  Button,
  Field,
  Input,
  SegmentedFilter,
  WizardLayout,
  WizardPreview,
  WizardSection,
} from '../../../components'
import {
  sheetsApi,
  type OpenBatchResponse,
  type OpenMode,
} from '../../../sheets'
import { Notice } from '../../../ui/Notice'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../../ui/navigation'
import { useProjectLifecycleState } from '../../projectHome/ProjectSectionShell'
import { canOpenSheet } from '../../projectHome/permissions'
import { NewZone, PickTemplate } from './InlineChoices'
import { BasicFields, SelectField } from './OpenFields'
import { OpenResult } from './OpenResult'
import {
  emptyForm,
  openRow,
  selectChecklist,
  selectType,
  validate,
  type OpenForm,
} from './openForm'
import { classifyOpenFailure } from './openErrors'
import { useOpenSheet } from './useOpenSheet'
import { ChecklistLocationFields } from './SelectionFields'
import styles from './open.module.css'

const TYPES = [
  { value: 'INTAKE', label: '進料' },
  { value: 'BUILD', label: '施工' },
  { value: 'TEST', label: '測試' },
] as const

/** SHT-AC94：路由參數變更重建表單，避免跨專案或來源沿用輸入。 */
export default function OpenSheetPage({
  viewerPermissions,
  canApplyTemplates = false,
}: {
  viewerPermissions: string[]
  canApplyTemplates?: boolean
}) {
  const { projectId = '' } = useParams()
  const [search] = useSearchParams()
  const lifecycle = useProjectLifecycleState()
  if (!canOpenSheet(viewerPermissions, lifecycle)) {
    return (
      <Notice variant="info">
        目前無法開單：需要開單權限，且專案須進行中。
      </Notice>
    )
  }
  const from = search.get('from')
  return (
    <OpenSheetForm
      key={`${projectId}:${from ?? ''}`}
      projectId={projectId}
      from={from}
      canApplyTemplates={canApplyTemplates}
    />
  )
}

function OpenSheetForm({
  projectId,
  from,
  canApplyTemplates,
}: {
  projectId: string
  from: string | null
  canApplyTemplates: boolean
}) {
  const data = useOpenSheet(projectId, from)
  const { form, setForm } = data
  const [, setSearch] = useSearchParams()
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  // 連線中斷或伺服器錯誤時，不確定單有沒有建立。
  const [uncertain, setUncertain] = useState(false)
  // 對不到欄位的錯誤，列在送出鈕上方；來源單已刪除另外處理。
  const [unplaced, setUnplaced] = useState<string[]>([])
  const [sourceGone, setSourceGone] = useState<number | null>(null)
  const [result, setResult] = useState<OpenBatchResponse | null>(null)
  // 就地新增位置的輸入不在主表單裡，併入同一個離頁保護。
  const [zoneDirty, setZoneDirty] = useState(false)
  const guard = useUnsavedNavigationGuard(
    (data.dirty || zoneDirty) && !result && !data.loading,
  )
  const [dialog, setDialog] = useState<'zone' | 'template' | null>(null)
  const [enterOtherSystem, setEnterOtherSystem] = useState(false)
  const [busy, setBusy] = useState(false)
  const [undone, setUndone] = useState(false)
  const [duplicateResult, setDuplicateResult] = useState({
    key: '',
    count: 0,
    error: false,
  })
  const duplicateKey = JSON.stringify([form.name, form.locations])
  const duplicates =
    duplicateResult.key === duplicateKey ? duplicateResult.count : 0
  const duplicateError =
    duplicateResult.key === duplicateKey && duplicateResult.error
  const request = useRef({ fingerprint: '', key: '' })
  const pending = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const [focusRequest, setFocusRequest] = useState(0)

  function change(next: Partial<OpenForm>) {
    const matchingSystem = next.system
      ? data.systems.find((system) => system.name === next.system?.name)
      : undefined
    if (matchingSystem && next.system) {
      next = {
        ...next,
        system: { name: matchingSystem.name, code: matchingSystem.code },
      }
    }
    setForm((previous) => ({ ...previous, ...next }))
  }

  useEffect(() => {
    if (!focusRequest) return
    root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [focusRequest])

  useEffect(() => {
    let active = true
    if (!form.name.trim() || result) return
    const timer = setTimeout(() => {
      sheetsApi
        .checkDuplicates(projectId, {
          items: (form.locations.length
            ? form.locations
            : [{ zone_id: null }]
          ).map((location) => ({
            name: form.name.trim(),
            zone_id: location.zone_id,
          })),
        })
        .then((response) => {
          if (active)
            setDuplicateResult({
              key: duplicateKey,
              count: response.items.reduce(
                (total, item) => total + item.matches.length,
                0,
              ),
              error: false,
            })
        })
        .catch(() => {
          if (active)
            setDuplicateResult({ key: duplicateKey, count: 0, error: true })
        })
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [form.name, form.locations, projectId, result, duplicateKey])

  async function submit(mode: OpenMode) {
    if (pending.current) return
    const problems = validate(form, mode === 'DISPATCH')
    setErrors(problems)
    setMessage('')
    setUncertain(false)
    setUnplaced([])
    setSourceGone(null)
    if (Object.keys(problems).length) {
      setMessage('請補齊標示的欄位。')
      setFocusRequest((value) => value + 1)
      return
    }
    pending.current = true
    setBusy(true)
    const body = { mode, rows: [openRow(form)] }
    const fingerprint = JSON.stringify(body)
    // R22：不確定伺服器是否已建立時，同內容重送沿用原鍵。
    if (request.current.fingerprint !== fingerprint) {
      request.current = { fingerprint, key: crypto.randomUUID() }
    }
    try {
      const response = await sheetsApi.createBatch(
        projectId,
        body,
        request.current.key,
      )
      setResult(response.data)
    } catch (caught) {
      const failure = classifyOpenFailure(caught)
      setErrors(failure.fields)
      setUncertain(failure.uncertain)
      setUnplaced(failure.unplaced)
      setSourceGone(failure.sourceGone)
      // 舊的冪等鍵被別的內容或已復原的那批佔用：換新鍵再送，不會重複建立。
      if (failure.newKey) request.current = { fingerprint: '', key: '' }
      const onlySourceGone =
        failure.sourceGone !== null &&
        !failure.unplaced.length &&
        !Object.keys(failure.fields).length
      setMessage(
        onlySourceGone || failure.handledElsewhere
          ? ''
          : failure.uncertain
            ? '連線不穩，請再按一次。'
            : Object.keys(failure.fields).length
              ? '請檢查標示欄位，或稍後再試一次。'
              : '請依下方說明處理後再試一次。',
      )
      setFocusRequest((value) => value + 1)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const count =
    form.locations.length || (form.inspection_type === 'BUILD' ? 0 : 1)
  const previewLocations = form.locations.length
    ? form.locations
    : [{ zone_id: null }]
  const assignee = data.assignees.find(
    (person) => person.id === form.assignee_id,
  )
  const pointCount =
    data.checklists.find((item) => item.id === form.checklist_id)
      ?.point_count ?? 0
  const step = !form.checklist_id ? 1 : !form.name.trim() || !count ? 2 : 3
  const back = `/projects/${projectId}/sheets`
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
        onRepeat={(id) => {
          setSearch({ from: id })
        }}
        onUndone={() => {
          request.current = { fingerprint: '', key: '' }
          setResult(null)
          setForm(emptyForm())
          data.resetBaseline(JSON.stringify(emptyForm()))
          setUndone(true)
        }}
      />
    )
  return (
    <div className={styles.page} ref={root}>
      <div className={styles.header}>
        <BackLink to={back}>{BUTTON_COPY.backTo('查驗單清單')}</BackLink>
        <h2 className={styles.title}>開查驗單</h2>
        <SegmentedFilter
          label="開單方式"
          value="one"
          options={[
            { value: 'one', label: '一張' },
            { value: 'many', label: '一次多張', disabled: true },
          ]}
          onChange={() => {}}
        />
      </div>
      <div className={styles.intro}>
        <p className="meta-data">
          共三段，你在第 {step} 段；下一步：
          {step === 1
            ? '選檢查表'
            : step === 2
              ? '填分項名稱與位置'
              : '選誰去查'}
        </p>
        <p className="field-hint">誰可以開單：專案工程師、專案經理</p>
        <p className="field-hint">
          查驗單＝這次查的一張；檢查表＝事先印好的表
        </p>
      </div>
      {undone && <Notice>已復原這批，沒有留下查驗單。</Notice>}
      {sourceGone !== null && (
        <Notice variant="error">
          {sourceGone > 0 ? `第 ${sourceGone + 1} 張：` : ''}
          原本那張單已經刪除，沒辦法照它再開。
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setForm((previous) => ({ ...previous, from_task_id: null }))
              setSourceGone(null)
            }}
          >
            保留內容，另外開一張
          </Button>
        </Notice>
      )}
      {message && (
        <Notice variant="error" autoReveal={false}>
          {uncertain
            ? '還不確定有沒有建立。請先不要改內容，直接再按一次，不會重複建立。你填的內容還在'
            : `沒有建立任何一張單：${message}你填的內容還在`}
        </Notice>
      )}
      {duplicates > 0 && (
        <Notice variant="warning">
          已有 {duplicates} 張同名同位置的單還沒做完，仍可繼續建立。
        </Notice>
      )}
      {duplicateError && (
        <Notice variant="warning">暫時無法檢查同名的單，仍可繼續建立。</Notice>
      )}
      <fieldset disabled={busy} className={styles.form}>
        <legend className="visually-hidden">開單資料</legend>
        <WizardLayout
          preview={
            <WizardPreview title={`將建立 ${count} 張查驗單`}>
              {/* 一行摘要：張數多少，按鈕位置都不動（原則 6）。 */}
              <p className="meta-data">
                {[
                  form.name.trim(),
                  data.checklists.find((item) => item.id === form.checklist_id)
                    ?.title,
                  previewLocations.length > 1
                    ? `${previewLocations.length} 個位置`
                    : data.zones.find(
                        (zone) => zone.id === previewLocations[0]?.zone_id,
                      )?.name,
                ]
                  .filter(Boolean)
                  .join('｜')}
              </p>
              <p className="meta-data">
                {
                  TYPES.find((item) => item.value === form.inspection_type)
                    ?.label
                }
                {form.system.name ? `・${form.system.name}` : ''}
                {pointCount ? `・${pointCount} 個檢查項目` : ''}
              </p>
              <p className="field-hint">存成草稿後不會通知任何人</p>
            </WizardPreview>
          }
          actionsNote={unplaced.length ? unplaced.join(' ') : undefined}
          asideAction={
            <Link className="btn btn-secondary" to={back}>
              {BUTTON_COPY.cancel}
            </Link>
          }
          actions={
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
                disabled={form.later}
                onClick={() => void submit('DISPATCH')}
              >
                建立並派出
              </Button>
            </>
          }
        >
          <WizardSection step={1} title="查什麼" done={!!form.checklist_id}>
            <div className={styles.stack}>
              <SegmentedFilter
                label="類型"
                value={form.inspection_type}
                options={TYPES}
                onChange={(type) => {
                  setEnterOtherSystem(false)
                  setForm(selectType(form, type, data.checklists))
                }}
              />
              <p className="field-hint">
                {
                  {
                    INTAKE: '進料：材料或設備進場時查',
                    BUILD: '施工：施作中或完成後查位置',
                    TEST: '測試：試水壓、試運轉、漏風測試',
                  }[form.inspection_type]
                }
              </p>
            </div>
            <Field
              id="open-system"
              label="系統"
              hint="預設跟著檢查表，可改選或自己輸入"
              required
              error={errors.system}
            >
              <select
                value={enterOtherSystem ? '__other' : form.system.name || ''}
                onChange={(e) => {
                  const match = data.systems.find(
                    (s) => s.name === e.target.value,
                  )
                  setEnterOtherSystem(e.target.value === '__other')
                  change({
                    system:
                      e.target.value === '__other'
                        ? { name: '', code: undefined }
                        : { name: e.target.value, code: match?.code },
                  })
                }}
              >
                <option value="">選擇系統</option>
                {form.system.name &&
                  !data.systems.some(
                    (item) => item.name === form.system.name,
                  ) && (
                    <option value={form.system.name}>
                      {form.system.name}
                    </option>
                  )}
                {data.systems.map((item) => (
                  <option key={`${item.code}:${item.name}`} value={item.name}>
                    {item.name}
                  </option>
                ))}
                <option value="__other">其他，自己輸入</option>
              </select>
            </Field>
            {enterOtherSystem && (
              <Field
                id="open-system-other"
                label="輸入系統名稱"
                required
                error={errors.system}
              >
                <Input
                  value={form.system.name}
                  onChange={(event) =>
                    change({ system: { name: event.target.value } })
                  }
                />
              </Field>
            )}
            <ChecklistLocationFields
              part="checklist"
              data={data}
              errors={errors}
              change={change}
              onSystemChange={() => setEnterOtherSystem(false)}
              canApplyTemplates={canApplyTemplates}
              onDialog={setDialog}
            />
          </WizardSection>
          <WizardSection
            step={2}
            title="這次查的是"
            done={!!form.name.trim() && count > 0}
          >
            <BasicFields
              part="name"
              form={form}
              change={change}
              errors={errors}
            />
            <BasicFields
              part="special"
              form={form}
              change={change}
              errors={errors}
            />
            {form.inspection_type === 'INTAKE' && (
              <div className={styles.pair}>
                <Field
                  id="open-arrival_date"
                  label="進場日（選填）"
                  error={errors.arrival_date}
                >
                  <Input
                    type="date"
                    value={form.arrival_date ?? ''}
                    onChange={(event) =>
                      change({ arrival_date: event.target.value || null })
                    }
                  />
                </Field>
                <Field
                  id="open-delivery_no"
                  label="送貨單號（選填）"
                  error={errors.delivery_no}
                >
                  <Input
                    value={form.delivery_no ?? ''}
                    onChange={(event) =>
                      change({ delivery_no: event.target.value || null })
                    }
                  />
                </Field>
              </div>
            )}
            <ChecklistLocationFields
              part="locations"
              data={data}
              errors={errors}
              change={change}
              canApplyTemplates={canApplyTemplates}
              onDialog={setDialog}
            />
            <ChecklistLocationFields
              part="quantity"
              data={data}
              errors={errors}
              change={change}
              canApplyTemplates={canApplyTemplates}
              onDialog={setDialog}
            />
            <BasicFields
              part="details"
              form={form}
              change={change}
              errors={errors}
            />
            <div className={styles.stack}>
              <div className={styles.pair}>
                <BasicFields
                  part="due"
                  form={form}
                  change={change}
                  errors={errors}
                />
                <SelectField
                  name="batch_id"
                  label="批次（選填）"
                  value={form.batch_id ?? ''}
                  error={errors.batch_id}
                  onChange={(batch_id) =>
                    change({ batch_id: batch_id || null })
                  }
                >
                  <option value="">不指定</option>
                  {data.batches.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.name}
                    </option>
                  ))}
                </SelectField>
              </div>
              <p className="field-hint">超過預定完成日會標「逾期 N 天」</p>
            </div>
          </WizardSection>
          <WizardSection
            step={3}
            title="誰去查"
            done={!!assignee || form.later}
          >
            <SelectField
              name="assignee_id"
              label="派給"
              value={form.assignee_id ?? ''}
              disabled={form.later}
              error={errors.assignee_id}
              onChange={(assignee_id) => change({ assignee_id })}
            >
              <option value="">選誰去查</option>
              {data.assignees.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name_zh ?? person.username}
                </option>
              ))}
            </SelectField>
            <label className={styles.compactCheck}>
              <input
                type="checkbox"
                checked={form.later}
                onChange={(e) => change({ later: e.target.checked })}
              />
              <span>稍後再指派（存成草稿）</span>
            </label>
          </WizardSection>
        </WizardLayout>
      </fieldset>
      <UnsavedLeaveBox guard={guard} />
      {dialog === 'zone' && (
        <NewZone
          projectId={projectId}
          onCancel={() => setDialog(null)}
          onDirtyChange={setZoneDirty}
          onAdded={(zone) => {
            data.setZones((items) => [...items, zone])
            setForm((previous) => {
              const selected = previous.locations.filter(
                (item) => item.zone_id,
              )
              return {
                ...previous,
                locations: [
                  ...selected,
                  {
                    zone_id: zone.id,
                    received_qty: !selected.length
                      ? previous.locations[0]?.received_qty
                      : undefined,
                  },
                ],
              }
            })
            setDialog(null)
          }}
        />
      )}
      {dialog === 'template' && (
        <PickTemplate
          key={form.inspection_type}
          projectId={projectId}
          type={form.inspection_type}
          onCancel={() => setDialog(null)}
          onAdded={(items, id) => {
            data.setChecklists(items)
            setEnterOtherSystem(false)
            setForm((previous) =>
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
