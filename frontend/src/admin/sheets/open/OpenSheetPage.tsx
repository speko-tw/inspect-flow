import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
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
  SheetsApiError,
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
}: {
  viewerPermissions: string[]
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
    />
  )
}

function OpenSheetForm({
  projectId,
  from,
}: {
  projectId: string
  from: string | null
}) {
  const data = useOpenSheet(projectId, from)
  const { form, setForm } = data
  const [, setSearch] = useSearchParams()
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<OpenBatchResponse | null>(null)
  const guard = useUnsavedNavigationGuard(
    data.dirty && !result && !data.loading,
  )
  const [dialog, setDialog] = useState<'zone' | 'template' | null>(null)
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
      const fields: Record<string, string> = {}
      if (caught instanceof SheetsApiError) {
        for (const field of caught.fields ?? []) {
          const name = field.path.split('/')[3]
          if (name) {
            const segments = field.path.split('/')
            const key =
              name === 'locations' && segments[5] === 'received_qty'
                ? `qty-${segments[4]}`
                : name
            fields[key] = '請檢查這個欄位後再試一次。'
          }
        }
      }
      setErrors(fields)
      setMessage('請檢查標示欄位，或稍後再試一次。')
      setFocusRequest((value) => value + 1)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const count =
    form.locations.length || (form.inspection_type === 'BUILD' ? 0 : 1)
  const step = !form.checklist_id ? 1 : !form.name.trim() || !count ? 2 : 3
  const assignee = data.assignees.find(
    (person) => person.id === form.assignee_id,
  )
  const back = `/projects/${projectId}/sheets`
  if (data.loading) return <p role="status">載入開單資料中…</p>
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
        <Link to={back}>返回查驗單清單</Link>
        <h2>開查驗單</h2>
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
      <p className={styles.previewText}>誰可以開單：專案工程師、專案經理。</p>
      <p>
        共三段，你在第 {step} 段。下一步：
        {step === 1
          ? '選檢查表'
          : step === 2
            ? '填分項名稱與位置'
            : '選誰去查'}
      </p>
      <p className={styles.previewText}>
        查驗單＝這一次要查的一張單；檢查表＝事先印好的表。
      </p>
      {undone && <Notice>已復原這批，沒有留下查驗單。</Notice>}
      {message && (
        <Notice variant="error" autoReveal={false}>
          沒有建立任何一張單：{message}你填的內容還在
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
              <p className={styles.previewText}>
                {form.name || '分項名稱尚未填寫'}
              </p>
              <dl className={styles.previewText}>
                <dt>檢查表</dt>
                <dd>
                  {data.checklists.find(
                    (item) => item.id === form.checklist_id,
                  )?.title ?? '尚未選擇'}
                </dd>
                <dt>類型</dt>
                <dd>
                  {
                    TYPES.find((item) => item.value === form.inspection_type)
                      ?.label
                  }
                </dd>
                <dt>系統</dt>
                <dd>{form.system.name || '尚未填寫'}</dd>
                <dt>項目數</dt>
                <dd>
                  {data.checklists.find(
                    (item) => item.id === form.checklist_id,
                  )?.point_count ?? 0}{' '}
                  項
                </dd>
              </dl>
              <ul>
                {form.locations.length ? (
                  form.locations.map((location, i) => (
                    <li key={location.zone_id ?? i}>
                      {data.zones.find((zone) => zone.id === location.zone_id)
                        ?.name ?? '無位置'}
                    </li>
                  ))
                ) : (
                  <li>無位置</li>
                )}
              </ul>
              <p>
                {!form.later && assignee
                  ? `派出後，${assignee.name_zh ?? assignee.username} 的手機會看到這張單`
                  : '存成草稿後不會通知任何人'}
              </p>
              <p className={styles.previewText}>
                查驗單一併顯示：分項名稱｜檢查表名｜位置。
              </p>
            </WizardPreview>
          }
          asideAction={<Link to={back}>取消</Link>}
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
            <SegmentedFilter
              label="類型"
              value={form.inspection_type}
              options={TYPES}
              onChange={(type) =>
                setForm(selectType(form, type, data.checklists))
              }
            />
            <ul>
              <li>進料：材料、設備進場時查。</li>
              <li>施工：施作中或完成後查位置。</li>
              <li>測試：試水壓、試運轉、漏風測試。</li>
            </ul>
            <SelectField
              name="system-choice"
              label="選擇系統"
              value={
                data.systems.some((item) => item.name === form.system.name)
                  ? form.system.name
                  : ''
              }
              onChange={(name) => {
                if (!name) return
                const selected = data.systems.find(
                  (item) => item.name === name,
                )
                change({ system: { name, code: selected?.code } })
              }}
            >
              <option value="">選擇既有系統，或在下方輸入</option>
              {data.systems.map((item) => (
                <option key={`${item.code}:${item.name}`} value={item.name}>
                  {item.name}
                </option>
              ))}
            </SelectField>
            <Field
              id="open-system"
              label="系統"
              hint="預設跟著檢查表，可以選擇或自行輸入。"
              required
              error={errors.system}
            >
              <Input
                list="open-systems"
                value={form.system.name}
                onChange={(e) => {
                  const match = data.systems.find(
                    (s) => s.name === e.target.value,
                  )
                  change({
                    system: { name: e.target.value, code: match?.code },
                  })
                }}
              />
            </Field>
            <datalist id="open-systems">
              {data.systems.map((s) => (
                <option key={`${s.code}:${s.name}`} value={s.name} />
              ))}
            </datalist>
            <ChecklistLocationFields
              part="checklist"
              data={data}
              errors={errors}
              change={change}
              onDialog={setDialog}
            />
          </WizardSection>
          <WizardSection
            step={2}
            title={
              {
                INTAKE: '來了什麼材料、設備？',
                BUILD: '這次查哪個分項工程？',
                TEST: '這次測試哪個分項工程？',
              }[form.inspection_type]
            }
            done={!!form.name.trim() && count > 0}
          >
            <BasicFields
              part="name"
              form={form}
              change={change}
              errors={errors}
            />
            <ChecklistLocationFields
              part="locations"
              data={data}
              errors={errors}
              change={change}
              onDialog={setDialog}
            />
            <BasicFields
              part="details"
              form={form}
              change={change}
              errors={errors}
            />
            <SelectField
              name="batch_id"
              label="批次（選填）"
              value={form.batch_id ?? ''}
              error={errors.batch_id}
              onChange={(batch_id) => change({ batch_id: batch_id || null })}
            >
              <option value="">不指定</option>
              {data.batches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {batch.name}
                </option>
              ))}
            </SelectField>
            <BasicFields
              part="special"
              form={form}
              change={change}
              errors={errors}
            />
            <ChecklistLocationFields
              part="quantity"
              data={data}
              errors={errors}
              change={change}
              onDialog={setDialog}
            />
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
            <label className={styles.choice}>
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
