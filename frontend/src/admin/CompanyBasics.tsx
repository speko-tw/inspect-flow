import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'

import { FormErrorSummary, FormField, FormGroup } from '../components'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Input } from '../components/Input'
import { HttpError } from '../http'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { blockImeEnter, useSubmitGuard } from '../ui/submitGuard'
import { managementErrorMessage, renameCompany, type Company } from './api'
import {
  getReportProfile,
  getVendorProfile,
  patchReportProfile,
  patchVendorProfile,
  type CompanyChecks,
  type ReportProfile,
  type VendorProfile,
} from './companyVendorApi'
import { useSectionEditing, type SectionProps } from './companySection'

/** DOM-R48、R80、R90：公司基本資料區的欄位、上限與來源。 */
const FIELDS = [
  { key: 'name', label: '簡稱', limit: 128, group: 'names', required: true },
  { key: 'report_name', label: '全名', limit: 256, group: 'names' },
  { key: 'report_name_en', label: '英文名稱', limit: 256, group: 'names' },
  {
    key: 'vendor_code',
    label: '廠商代碼',
    limit: 32,
    group: 'vendor',
    hint: '不分大小寫，全系統不可重複，例如 XX-YY。',
  },
  {
    key: 'erp_vendor_code',
    label: 'ERP 廠商代號',
    limit: 32,
    group: 'vendor',
  },
  {
    key: 'tax_id',
    label: '統一編號',
    limit: 8,
    group: 'vendor',
    hint: '8 位數字。',
  },
  { key: 'address', label: '地址', limit: 512, group: 'contact' },
  { key: 'phone', label: '公司電話', limit: 64, group: 'contact' },
  { key: 'fax', label: '傳真', limit: 64, group: 'contact' },
  { key: 'email', label: '公司 Email', limit: 254, group: 'contact' },
  { key: 'website', label: '網站', limit: 512, group: 'contact' },
  { key: 'remarks', label: '備註', limit: 2000, group: 'remarks' },
  {
    key: 'work_scope',
    label: '承接工項',
    group: 'vendor',
    hint: '選填。填寫公司承接的工程或服務內容，也可以留空。',
  },
] as const

const GROUPS = [
  { id: 'names', title: '名稱' },
  { id: 'vendor', title: '廠商資料' },
  { id: 'contact', title: '聯絡資料' },
  { id: 'remarks', title: '備註' },
] as const

type FieldKey = (typeof FIELDS)[number]['key']
type Values = Record<FieldKey, string>

const REPORT_KEYS = [
  'report_name',
  'report_name_en',
  'tax_id',
  'address',
  'phone',
  'fax',
  'email',
  'website',
] as const
const VENDOR_KEYS = [
  'vendor_code',
  'erp_vendor_code',
  'remarks',
  'work_scope',
] as const

const fieldId = (key: FieldKey) => `company-basics-${key}`

function toValues(
  name: string,
  report: ReportProfile,
  vendor: VendorProfile,
): Values {
  return {
    name,
    ...Object.fromEntries(REPORT_KEYS.map((k) => [k, report[k] ?? ''])),
    ...Object.fromEntries(VENDOR_KEYS.map((k) => [k, vendor[k] ?? ''])),
  } as Values
}

/** 前端先檢查的規則，與後端相同；只擋會被退回的輸入。 */
function validate(values: Values): Partial<Record<FieldKey, string>> {
  const errors: Partial<Record<FieldKey, string>> = {}
  for (const field of FIELDS) {
    const text = values[field.key].trim()
    if ('required' in field && !text) errors[field.key] = '請填寫簡稱。'
    else if ('limit' in field && text.length > field.limit)
      errors[field.key] = `最多 ${field.limit} 個字元。`
  }
  if (values.tax_id.trim() && !/^[0-9]{8}$/.test(values.tax_id.trim()))
    errors.tax_id = '統一編號有填時須恰為 8 位數字。'
  return errors
}

/** 後端欄位錯誤碼與衝突碼的白話訊息。 */
function serverFieldMessage(key: FieldKey, code: string): string {
  const field = FIELDS.find((item) => item.key === key)
  const limit = field && 'limit' in field ? field.limit : undefined
  if (code === 'field.too_long' && limit) return `最多 ${limit} 個字元。`
  if (key === 'tax_id') return '統一編號有填時須恰為 8 位數字。'
  if (code === 'field.required') return '請填寫此欄位。'
  return '欄位內容不符合規則，請檢查後再試。'
}

function conflictField(error: HttpError): FieldKey | undefined {
  if (error.status !== 409) return undefined
  const details = error.details
  if (
    !details ||
    typeof details !== 'object' ||
    !('field' in details) ||
    !('reason' in details) ||
    details.reason !== 'conflict'
  )
    return undefined
  if (details.field === '/name') return 'name'
  if (details.field === '/vendor_code') return 'vendor_code'
  return undefined
}

/** DOM-R90：基本資料區；一次儲存簡稱、報告用資料與廠商資料。 */
export function CompanyBasics({
  company,
  checks,
  onCompanyChange,
  children,
  onDirty,
  onChanged,
  activeSection,
  onActiveSectionChange,
}: SectionProps & {
  company: Company
  checks: CompanyChecks | null
  onCompanyChange: (company: Company) => void
  children?: ReactNode
}) {
  const companyId = company.id
  const editing = useSectionEditing('basics', {
    activeSection,
    onActiveSectionChange,
  })
  const guard = useSubmitGuard()
  const [saved, setSaved] = useState<Values | null>(null)
  const [draft, setDraft] = useState<Values | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({})
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [focusTarget, setFocusTarget] = useState<{
    id: string
    n: number
  } | null>(null)
  const sequence = useRef(0)
  const currentName = company.name

  const load = useCallback(() => {
    const current = ++sequence.current
    return Promise.all([
      getReportProfile(companyId),
      getVendorProfile(companyId),
    ])
      .then(([report, vendor]) => {
        if (current !== sequence.current) return
        const values = toValues(currentName, report, vendor)
        setSaved(values)
        setDraft(values)
      })
      .catch((caught: unknown) => {
        if (current === sequence.current)
          setLoadError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (current === sequence.current) setLoading(false)
      })
    // 名稱變動時不重新載入：儲存成功後由 saved 本身更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId])

  useEffect(() => {
    void load()
    return () => {
      sequence.current += 1
    }
  }, [load])

  function retry() {
    setLoading(true)
    setLoadError('')
    void load()
  }

  const dirty = Boolean(
    editing.active &&
    saved &&
    draft &&
    FIELDS.some(({ key }) => draft[key] !== saved[key]),
  )
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])

  function change(key: FieldKey, value: string) {
    setDraft((old) => (old ? { ...old, [key]: value } : old))
    setErrors((old) => ({ ...old, [key]: undefined }))
    setFormError('')
  }

  function start() {
    if (!saved) return
    setDraft(saved)
    setErrors({})
    setFormError('')
    setNotice('')
    editing.start()
  }

  function discard() {
    setDraft(saved)
    setErrors({})
    setFormError('')
    setConfirmDiscard(false)
    editing.stop()
  }

  // 欄位在儲存中是停用的；等儲存結束、錯誤已顯示，才能把焦點移到出錯欄位。
  useEffect(() => {
    if (!focusTarget || saving) return
    const target = document.getElementById(focusTarget.id)
    target?.scrollIntoView?.({ block: 'nearest' })
    target?.focus({ preventScroll: true })
  }, [focusTarget, saving])

  function showErrors(next: Partial<Record<FieldKey, string>>) {
    setErrors(next)
    const first = FIELDS.find(({ key }) => next[key])
    if (first)
      setFocusTarget((old) => ({
        id: fieldId(first.key),
        n: (old?.n ?? 0) + 1,
      }))
  }

  /** 失敗時把錯誤指到欄位；不認得的錯誤留在儲存鈕旁。 */
  function fail(caught: unknown) {
    if (caught instanceof HttpError) {
      const conflict = conflictField(caught)
      if (conflict === 'name')
        return showErrors({
          name: '已刪除公司仍保留名稱與代碼，不能重複使用。',
        })
      if (conflict === 'vendor_code')
        return showErrors({
          vendor_code: '已刪除公司仍保留名稱與代碼，不能重複使用。',
        })
      if (caught.code === 'company.vendor_code_conflict')
        return showErrors({
          vendor_code: '已刪除公司仍保留名稱與代碼，不能重複使用。',
        })
      if (caught.code === 'company.name_conflict')
        return showErrors({
          name: '已刪除公司仍保留名稱與代碼，不能重複使用。',
        })
      const field = caught.fields?.[0]
      const key = FIELDS.find(
        ({ key: name }) => `/${name}` === field?.path,
      )?.key
      if (key && field)
        return showErrors({ [key]: serverFieldMessage(key, field.code) })
    }
    setFormError(managementErrorMessage(caught))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!saved || !draft || !guard.enter()) return
    setNotice('')
    setFormError('')
    const found = validate(draft)
    if (Object.keys(found).length > 0) {
      showErrors(found)
      guard.leave()
      return
    }
    setSaving(true)
    // 可能衝突的（廠商代碼、簡稱）排在前面；最後的報告資料只會因
    // 已在前端檢查過的上限與統編格式失敗，降低只存一半的機會。
    let baseline = saved
    try {
      const changed = (keys: readonly FieldKey[]) =>
        keys.filter((key) => draft[key].trim() !== baseline[key])
      const vendorKeys = changed(VENDOR_KEYS)
      if (vendorKeys.length > 0) {
        await patchVendorProfile(
          companyId,
          Object.fromEntries(vendorKeys.map((k) => [k, draft[k].trim()])),
        )
        baseline = {
          ...baseline,
          ...Object.fromEntries(vendorKeys.map((k) => [k, draft[k].trim()])),
        }
        setSaved(baseline)
      }
      if (draft.name.trim() !== baseline.name) {
        const renamed = await renameCompany(companyId, draft.name.trim())
        baseline = { ...baseline, name: renamed.name }
        setSaved(baseline)
        onCompanyChange(renamed)
      }
      const reportKeys = changed(REPORT_KEYS)
      if (reportKeys.length > 0) {
        await patchReportProfile(
          companyId,
          Object.fromEntries(reportKeys.map((k) => [k, draft[k].trim()])),
        )
        baseline = {
          ...baseline,
          ...Object.fromEntries(reportKeys.map((k) => [k, draft[k].trim()])),
        }
        setSaved(baseline)
      }
      setDraft(baseline)
      editing.stop()
      setNotice('基本資料已儲存。')
      onChanged()
    } catch (caught) {
      // 已成功的部分保留在 saved，草稿裡其餘欄位維持原樣供修正後再存。
      fail(caught)
      onChanged()
    } finally {
      setSaving(false)
      guard.leave()
    }
  }

  const duplicates = checks?.tax_id_duplicates ?? []
  const duplicateHint =
    duplicates.length > 0
      ? `同統一編號的公司還有：${duplicates.map((item) => item.name).join('、')}。統編可以重複，仍可儲存。`
      : ''

  return (
    <section
      className="company-section"
      aria-labelledby="company-basics-heading"
    >
      <header className="company-section-header">
        <h2 id="company-basics-heading">基本資料</h2>
        {saved && !editing.active && (
          <Button
            id="company-basics-edit"
            variant="secondary"
            onClick={start}
            disabled={editing.locked}
            aria-describedby={editing.locked ? 'company-edit-lock' : undefined}
          >
            修改基本資料
          </Button>
        )}
      </header>
      {loading && (
        <EmptyState kind="loading" subject="基本資料" headingLevel={3} />
      )}
      {loadError && (
        <EmptyState
          kind="error"
          subject="基本資料"
          headingLevel={3}
          description={loadError}
          action={{ label: '重新載入', onClick: retry }}
        />
      )}
      {notice && !editing.active && (
        <Notice autoReveal={false}>{notice}</Notice>
      )}
      {saved && !editing.active && (
        <>
          {GROUPS.map((group) => (
            <div key={group.id} className="company-field-group">
              <h3>{group.title}</h3>
              <dl className="company-fields">
                {FIELDS.filter((field) => field.group === group.id).map(
                  (field) => (
                    <div key={field.key}>
                      <dt>{field.label}</dt>
                      <dd>
                        {(field.key === 'name'
                          ? currentName
                          : saved[field.key]) || '—'}
                        {field.key === 'tax_id' && duplicateHint && (
                          <span
                            className="field-hint company-field-note"
                            role="status"
                          >
                            {duplicateHint}
                          </span>
                        )}
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            </div>
          ))}
        </>
      )}
      {editing.active && draft && (
        <form
          className="company-form"
          aria-label="修改基本資料"
          noValidate
          onKeyDown={blockImeEnter}
          onSubmit={save}
        >
          <FormErrorSummary
            errors={FIELDS.flatMap(({ key, label }) =>
              errors[key]
                ? [
                    {
                      fieldId: fieldId(key),
                      fieldLabel: label,
                      message: errors[key],
                    },
                  ]
                : [],
            )}
          />
          <fieldset disabled={saving} className="company-form-fields">
            {GROUPS.map((group) => (
              <FormGroup key={group.id} title={group.title}>
                {FIELDS.filter((field) => field.group === group.id).map(
                  (field) => (
                    <FormField
                      key={field.key}
                      id={fieldId(field.key)}
                      label={
                        field.key === 'work_scope'
                          ? `${field.label}（選填）`
                          : field.label
                      }
                      required={'required' in field}
                      description={
                        field.key === 'tax_id' && duplicateHint
                          ? duplicateHint
                          : 'hint' in field
                            ? field.hint
                            : undefined
                      }
                      error={errors[field.key]}
                    >
                      {(control) =>
                        field.key === 'remarks' ||
                        field.key === 'work_scope' ? (
                          <textarea
                            {...control}
                            rows={4}
                            maxLength={
                              'limit' in field ? field.limit : undefined
                            }
                            value={draft[field.key]}
                            onChange={(event) =>
                              change(field.key, event.target.value)
                            }
                          />
                        ) : (
                          <Input
                            {...control}
                            inputMode={
                              field.key === 'tax_id' ? 'numeric' : undefined
                            }
                            maxLength={
                              'limit' in field ? field.limit : undefined
                            }
                            value={draft[field.key]}
                            onChange={(event) =>
                              change(field.key, event.target.value)
                            }
                          />
                        )
                      }
                    </FormField>
                  ),
                )}
              </FormGroup>
            ))}
          </fieldset>
          <div className="company-actions">
            <Button
              variant="secondary"
              type="button"
              disabled={saving}
              onClick={() => (dirty ? setConfirmDiscard(true) : discard())}
            >
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={saving}
              loadingText="正在儲存基本資料…"
            >
              儲存基本資料
            </Button>
          </div>
          {formError && <Notice variant="error">{formError}</Notice>}
          {confirmDiscard && (
            <ConfirmBox
              title="捨棄基本資料的變更？"
              cancelLabel="繼續編輯"
              confirmLabel="捨棄變更"
              variant="neutral"
              headingLevel={3}
              onCancel={() => setConfirmDiscard(false)}
              onConfirm={discard}
            >
              <p>尚未儲存的基本資料會消失。</p>
            </ConfirmBox>
          )}
        </form>
      )}
      {children}
    </section>
  )
}
