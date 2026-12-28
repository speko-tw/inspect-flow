import { OptionalDateInput } from '../../../ui/OptionalDateInput'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router'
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
import { sheetsApi, type DuplicateMatch, type OpenMode } from '../../../sheets'
import { Notice } from '../../../ui/Notice'
import { SheetStatusBadge } from '../../../components'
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
import {
  DiscardConfirm,
  SourceGoneNotice,
  UnknownActions,
  UnknownResultNotice,
} from './OpenSubmissionParts'
import { SystemField, TypeField, openTypeLabel } from './OpenSharedFields'
import { useOpenSubmission } from './useOpenSubmission'
import { useOpenSheet } from './useOpenSheet'
import { ChecklistLocationFields } from './SelectionFields'
import styles from './open.module.css'

/** 開單時間：到分鐘，台灣慣用的年月日時分。 */
function formatCreatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

/** SHT-AC94：路由參數變更重建表單，避免跨專案或來源沿用輸入。 */
export default function OpenSheetPage({
  viewerPermissions,
  canApplyTemplates = false,
  userId = '',
}: {
  viewerPermissions: string[]
  canApplyTemplates?: boolean
  /** 目前登入者；結果未確認的暫存只給同一個人看（換人登入不得看到）。 */
  userId?: string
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
      userId={userId}
    />
  )
}

function OpenSheetForm({
  projectId,
  from,
  canApplyTemplates,
  userId,
}: {
  projectId: string
  from: string | null
  canApplyTemplates: boolean
  userId: string
}) {
  const data = useOpenSheet(projectId, from)
  const { form, setForm } = data
  const navigate = useNavigate()
  const [, setSearch] = useSearchParams()
  // 送出流程（冪等鍵、結果未知、暫存、錯誤分類）與一次多張頁共用同一份。
  const submission = useOpenSubmission<OpenForm>({
    projectId,
    userId,
    kind: 'single',
  })
  const { saved, unknown, busy, result, failure, discarding } = submission
  const foreign = submission.foreign
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({})
  const [localMessage, setLocalMessage] = useState('')
  const errors = failure ? failure.fields : localErrors
  const unplaced = failure?.unplaced ?? []
  const sourceGone = failure?.sourceGone ?? null
  const message =
    localMessage ||
    (!failure ||
    (failure.sourceGone !== null &&
      !failure.unplaced.length &&
      !Object.keys(failure.fields).length)
      ? ''
      : Object.keys(failure.fields).length
        ? '請檢查標示欄位，或稍後再試一次。'
        : '請依下方說明處理後再試一次。')
  const formRestored = useRef(false)
  // 就地新增位置的輸入不在主表單裡，併入同一個離頁保護。
  const [zoneDirty, setZoneDirty] = useState(false)
  // 切到「一次多張」時內容跟著帶過去，不跳離頁提醒。
  const [switching, setSwitching] = useState(false)
  const guard = useUnsavedNavigationGuard(
    (data.dirty || zoneDirty) && !result && !data.loading && !switching,
  )
  const location = useLocation()
  const carried = useRef(false)
  // 從一次多張帶來的完整多列草稿：切回去時原封不動還給它（第 2 列起的內容保留）。
  const draft = (location.state as { draft?: unknown } | null)?.draft
  const [dialog, setDialog] = useState<'zone' | 'template' | null>(null)
  const [enterOtherSystem, setEnterOtherSystem] = useState(false)
  const [undone, setUndone] = useState(false)
  const [duplicateResult, setDuplicateResult] = useState<{
    key: string
    matches: DuplicateMatch[]
    error: boolean
  }>({ key: '', matches: [], error: false })
  const duplicateKey = JSON.stringify([form.name, form.locations])
  const duplicateMatches =
    duplicateResult.key === duplicateKey ? duplicateResult.matches : []
  const duplicateError =
    duplicateResult.key === duplicateKey && duplicateResult.error
  const root = useRef<HTMLDivElement>(null)
  const focusRequest = submission.focusRequest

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

  // 顯示前還原待確認內容，避免短暫空白被誤認為暫存已遺失。
  useLayoutEffect(() => {
    if (!saved || formRestored.current || data.loading) return
    formRestored.current = true
    setForm(saved.form)
  }, [saved, data.loading, setForm])

  // 暫存是「一次多張」送出的：導回那一頁用原鍵核對，不在這頁處理。
  useEffect(() => {
    if (foreign === 'many')
      navigate(`/projects/${projectId}/sheets/new/many`, { replace: true })
  }, [foreign, navigate, projectId])

  // 從一次多張切過來：把第 1 張的內容放回表單。
  useEffect(() => {
    const carry = (location.state as { carry?: OpenForm } | null)?.carry
    if (!carry || carried.current || data.loading || saved) return
    carried.current = true
    setForm({ ...carry, from_task_id: undefined })
  }, [location.state, data.loading, saved, setForm])
  useEffect(() => {
    if (!switching) return
    navigate(`/projects/${projectId}/sheets/new/many`, {
      state: { carry: form, draft },
    })
    // 只在按下切換的那一刻執行。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switching])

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
              matches: response.items
                .flatMap((item) => item.matches)
                .filter(
                  (match, index, all) =>
                    all.findIndex((other) => other.id === match.id) === index,
                ),
              error: false,
            })
        })
        .catch(() => {
          if (active)
            setDuplicateResult({ key: duplicateKey, matches: [], error: true })
        })
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [form.name, form.locations, projectId, result, duplicateKey])

  async function submit(mode: OpenMode) {
    const problems = validate(form, mode === 'DISPATCH')
    setLocalErrors(problems)
    setLocalMessage('')
    submission.setFailure(null)
    if (Object.keys(problems).length) {
      setLocalMessage('請補齊標示的欄位。')
      submission.requestFocus()
      return
    }
    await submission.submit({ mode, rows: [openRow(form)] }, form)
  }

  const lockable = (title: string) => (unknown ? `${title}（已鎖住）` : title)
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
  if (foreign) return null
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
        assignees={data.assignees}
        result={result}
        projectId={projectId}
        onRepeat={(id) => {
          setSearch({ from: id })
        }}
        onUndone={() => {
          submission.resetKey()
          submission.setResult(null)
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
            { value: 'one', label: '一張', disabled: busy || unknown },
            { value: 'many', label: '一次多張', disabled: busy || unknown },
          ]}
          onChange={(value) => {
            if (value === 'many') setSwitching(true)
          }}
        />
      </div>
      <div className={styles.intro}>
        <p className="meta-data">
          {unknown
            ? '已送出，下一步：按「再確認一次」'
            : `共三段，你在第 ${step} 段；下一步：${
                step === 1
                  ? '選檢查表'
                  : step === 2
                    ? '填分項名稱與位置'
                    : '選誰去查'
              }`}
        </p>
        <p className="field-hint">誰可以開單：專案工程師、專案經理</p>
        <p className="field-hint">
          查驗單＝這次查的一張；檢查表＝事先印好的表
        </p>
      </div>
      {undone && <Notice>已復原這批，沒有留下查驗單。</Notice>}
      {sourceGone !== null && (
        <SourceGoneNotice
          row={sourceGone}
          onKeep={() => {
            setForm((previous) => ({ ...previous, from_task_id: null }))
            submission.setFailure((previous) =>
              previous ? { ...previous, sourceGone: null } : previous,
            )
          }}
        />
      )}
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
      {duplicateMatches.length > 0 && (
        <Notice variant="warning">
          <span className={styles.noticeLine}>
            已有同名同位置、還沒做完的單，請先看是不是同一張：
          </span>
          {duplicateMatches.slice(0, 3).map((match) => (
            <span className={styles.noticeLine} key={match.id}>
              {form.name.trim()}｜
              <SheetStatusBadge
                status={match.status === 'CANCELLED' ? 'VOIDED' : match.status}
              />
              ｜{formatCreatedAt(match.created_at)}
              {match.assignee_name ? `｜派給 ${match.assignee_name}` : ''}｜
              <Link to={`/projects/${projectId}/sheets/${match.id}`}>
                看那張單
              </Link>
            </span>
          ))}
          {duplicateMatches.length > 3 && (
            <span className={styles.noticeLine}>
              另有 {duplicateMatches.length - 3} 張，請到清單查看。
            </span>
          )}
          <span className={styles.noticeLine}>確定不同才繼續建立。</span>
        </Notice>
      )}
      {duplicateError && (
        <Notice variant="warning">
          沒辦法確認有沒有重複，請先到清單看看有沒有同名的單。仍可繼續建立。
        </Notice>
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
                {openTypeLabel(form.inspection_type)}
                {form.system.name ? `・${form.system.name}` : ''}
                {pointCount ? `・${pointCount} 個檢查項目` : ''}
              </p>
              <p className="field-hint">存成草稿後不會通知任何人</p>
            </WizardPreview>
          }
          actionsNote={unplaced.length ? unplaced.join(' ') : undefined}
          asideAction={
            unknown ? undefined : (
              <Link className="btn btn-secondary" to={back}>
                {BUTTON_COPY.cancel}
              </Link>
            )
          }
          actions={
            unknown ? (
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
                  disabled={form.later}
                  onClick={() => void submit('DISPATCH')}
                >
                  建立並派出
                </Button>
              </>
            )
          }
        >
          <fieldset className={styles.contents} disabled={unknown}>
            <WizardSection
              step={1}
              title={lockable('查什麼')}
              done={!!form.checklist_id}
            >
              <TypeField
                value={form.inspection_type}
                onChange={(type) => {
                  setEnterOtherSystem(false)
                  setForm(selectType(form, type, data.checklists))
                }}
              />
              <SystemField
                form={form}
                systems={data.systems}
                checklists={data.checklists}
                error={errors.system}
                enterOther={enterOtherSystem}
                onEnterOther={setEnterOtherSystem}
                change={change}
              />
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
              title={lockable('這次查的是')}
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
                    <OptionalDateInput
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
              title={lockable('誰去查')}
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
          </fieldset>
        </WizardLayout>
      </fieldset>
      {discarding && (
        <DiscardConfirm
          onCancel={() => submission.setDiscarding(false)}
          onConfirm={() => {
            submission.discard()
            const fresh = selectType(
              emptyForm(),
              form.inspection_type,
              data.checklists,
            )
            setForm(fresh)
            data.resetBaseline(JSON.stringify(fresh))
          }}
        />
      )}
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
