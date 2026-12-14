import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'

import { useCurrentUser } from '../auth/useCurrentUser'
import { FormErrorSummary, FormField, FormGroup } from '../components'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { Button } from '../components/Button'
import { DataTable, type DataColumn } from '../components/DataTable'
import { EmptyState } from '../components/EmptyState'
import { Input } from '../components/Input'
import { HttpError, isForbidden } from '../http'
import { BackLink } from '../layout/BackLink'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { blockImeEnter, useSubmitGuard } from '../ui/submitGuard'
import { UnsavedLeaveBox, useUnsavedNavigationGuard } from '../ui/navigation'
import { managementErrorMessage } from './api'
import {
  createWorkCategory,
  deleteWorkCategory,
  listWorkCategories,
  updateWorkCategory,
  type WorkCategory,
  type WorkCategoryInput,
} from './companyVendorApi'
import './work-categories.css'

type FieldKey = 'name' | 'code' | 'name_en' | 'sort_order'
type Draft = Record<FieldKey, string>

const FIELDS: Array<{
  key: FieldKey
  label: string
  limit: number
  required?: boolean
  hint?: string
}> = [
  { key: 'name', label: '名稱', limit: 64, required: true },
  {
    key: 'code',
    label: '代碼',
    limit: 8,
    required: true,
    hint: '2～8 碼英文字母或數字，不分大小寫，不可重複。',
  },
  { key: 'name_en', label: '英文名稱', limit: 128 },
  {
    key: 'sort_order',
    label: '排序',
    limit: 4,
    hint: '0～9999 的整數，數字小的排前面；不填排在最後。',
  },
]

const EMPTY: Draft = { name: '', code: '', name_en: '', sort_order: '' }
const fieldId = (key: FieldKey) => `work-category-${key}`

function toDraft(category: WorkCategory): Draft {
  return {
    name: category.name,
    code: category.code,
    name_en: category.name_en ?? '',
    sort_order:
      category.sort_order === null ? '' : String(category.sort_order),
  }
}

/** 與後端相同的規則；只擋會被退回的輸入。 */
function validate(draft: Draft): Partial<Record<FieldKey, string>> {
  const errors: Partial<Record<FieldKey, string>> = {}
  const name = draft.name.trim()
  const code = draft.code.trim()
  if (!name) errors.name = '請填寫名稱。'
  else if (name.length > 64) errors.name = '名稱最多 64 個字元。'
  if (!code) errors.code = '請填寫代碼。'
  else if (!/^[A-Za-z0-9]+$/.test(code))
    errors.code = '代碼只能使用英文字母或數字。'
  else if (code.length < 2 || code.length > 8)
    errors.code = '代碼須為 2～8 碼。'
  if (draft.name_en.trim().length > 128)
    errors.name_en = '英文名稱最多 128 個字元。'
  const order = draft.sort_order.trim()
  if (order && !/^[0-9]{1,4}$/.test(order))
    errors.sort_order = '排序須為 0～9999 的整數。'
  return errors
}

function toInput(draft: Draft): WorkCategoryInput {
  const order = draft.sort_order.trim()
  return {
    name: draft.name.trim(),
    code: draft.code.trim(),
    name_en: draft.name_en.trim() || null,
    sort_order: order ? Number(order) : null,
  }
}

/** DOM-R86：Admin 維護工項類別（新增、修改、刪除）。 */
export default function WorkCategoriesPage() {
  const { user } = useCurrentUser()
  if (!user.is_admin) return <AccessDeniedPage />
  return <WorkCategoriesScreen />
}

type FormState = { kind: 'create' } | { kind: 'edit'; category: WorkCategory }

function WorkCategoriesScreen() {
  const guard = useSubmitGuard()
  const [items, setItems] = useState<WorkCategory[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const [form, setForm] = useState<FormState | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({})
  const [formError, setFormError] = useState('')
  const [focusTarget, setFocusTarget] = useState<{
    id: string
    n: number
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // 有未儲存變更時要切換編輯對象，先等使用者決定繼續編輯或捨棄。
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null)
  const [removing, setRemoving] = useState<WorkCategory | null>(null)
  const [removeError, setRemoveError] = useState('')
  const [notice, setNotice] = useState('')
  const sequence = useRef(0)
  const formRef = useRef<HTMLFormElement>(null)

  const load = useCallback(() => {
    const current = ++sequence.current
    return listWorkCategories()
      .then((result) => {
        if (current === sequence.current) setItems(result)
      })
      .catch((caught: unknown) => {
        if (current !== sequence.current) return
        setForbidden(isForbidden(caught))
        setLoadError(managementErrorMessage(caught))
      })
  }, [])

  useEffect(() => {
    void load()
    return () => {
      sequence.current += 1
    }
  }, [load])

  const baseline = form?.kind === 'edit' ? toDraft(form.category) : EMPTY
  const dirty =
    form !== null &&
    (Object.keys(EMPTY) as FieldKey[]).some(
      (key) => draft[key].trim() !== baseline[key],
    )
  const leaveGuard = useUnsavedNavigationGuard(dirty && !forbidden)

  useEffect(() => {
    if (form) formRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [form])

  function guardSwitch(action: () => void) {
    if (form && dirty) setPendingSwitch(() => action)
    else action()
  }

  function open(next: FormState) {
    setForm(next)
    setDraft(next.kind === 'edit' ? toDraft(next.category) : EMPTY)
    setErrors({})
    setFormError('')
    setNotice('')
    setRemoving(null)
    requestAnimationFrame(() =>
      document.getElementById(fieldId('name'))?.focus(),
    )
  }

  function close() {
    setForm(null)
    setDraft(EMPTY)
    setErrors({})
    setFormError('')
    setConfirmDiscard(false)
  }

  function change(key: FieldKey, value: string) {
    setDraft((old) => ({ ...old, [key]: value }))
    setErrors((old) => ({ ...old, [key]: undefined }))
    setFormError('')
  }

  // 欄位在儲存中是停用的；等儲存結束、錯誤已顯示，才能把焦點移到出錯欄位。
  useEffect(() => {
    if (!focusTarget || saving) return
    document.getElementById(focusTarget.id)?.focus({ preventScroll: true })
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

  function fail(caught: unknown) {
    if (isForbidden(caught)) {
      setForbidden(true)
      return
    }
    if (caught instanceof HttpError) {
      if (caught.code === 'work_category.name_conflict')
        return showErrors({ name: '這個名稱已被其他工項類別使用。' })
      if (caught.code === 'work_category.code_conflict')
        return showErrors({ code: '這個代碼已被其他工項類別使用。' })
      const path = caught.fields?.[0]?.path
      const key = FIELDS.find((field) => `/${field.key}` === path)?.key
      if (key)
        return showErrors({ [key]: '這個欄位不符合規則，請檢查後再存。' })
    }
    setFormError(managementErrorMessage(caught))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form || !guard.enter()) return
    setNotice('')
    const found = validate(draft)
    if (Object.keys(found).length > 0) {
      showErrors(found)
      guard.leave()
      return
    }
    setSaving(true)
    try {
      const saved =
        form.kind === 'create'
          ? await createWorkCategory(toInput(draft))
          : await updateWorkCategory(form.category.id, toInput(draft))
      close()
      setNotice(
        form.kind === 'create'
          ? `已新增工項類別「${saved.name}」。`
          : `已儲存工項類別「${saved.name}」。`,
      )
      await load()
    } catch (caught) {
      fail(caught)
    } finally {
      setSaving(false)
      guard.leave()
    }
  }

  async function remove() {
    if (!removing || !guard.enter()) return
    setRemoveError('')
    try {
      await deleteWorkCategory(removing.id)
      setNotice(`已刪除工項類別「${removing.name}」。`)
      setRemoving(null)
      await load()
    } catch (caught) {
      if (isForbidden(caught)) setForbidden(true)
      else setRemoveError(managementErrorMessage(caught))
    } finally {
      guard.leave()
    }
  }

  const columns: DataColumn<WorkCategory>[] = [
    {
      key: 'sort',
      label: '排序',
      numeric: true,
      render: (row) => row.sort_order ?? '—',
    },
    { key: 'code', label: '代碼', render: (row) => row.code },
    { key: 'name', label: '名稱', render: (row) => row.name },
    { key: 'name_en', label: '英文名稱', render: (row) => row.name_en ?? '—' },
    {
      key: 'actions',
      label: '操作',
      render: (row) => (
        <span className="work-category-actions">
          <Button
            variant="secondary"
            disabled={saving}
            aria-label={`修改工項類別 ${row.name}`}
            onClick={() =>
              guardSwitch(() => open({ kind: 'edit', category: row }))
            }
          >
            修改
          </Button>
          <Button
            variant="danger"
            disabled={saving}
            aria-label={`刪除工項類別 ${row.name}`}
            onClick={() =>
              guardSwitch(() => {
                close()
                setRemoving(row)
                setRemoveError('')
                setNotice('')
              })
            }
          >
            刪除
          </Button>
        </span>
      ),
    },
  ]

  if (forbidden) return <AccessDeniedPage />
  const empty = items !== null && items.length === 0 && !form
  return (
    <section
      aria-labelledby="work-categories-heading"
      className="work-categories"
    >
      <UnsavedLeaveBox guard={leaveGuard} />
      <BackLink to="/companies">返回公司清單</BackLink>
      <header className="work-categories-header">
        <h1 id="work-categories-heading">工項類別</h1>
        {items && items.length > 0 && !form && (
          <Button variant="primary" onClick={() => open({ kind: 'create' })}>
            新增工項類別
          </Button>
        )}
      </header>
      <p className="field-hint">
        工項類別是廠商的分類（例如水電、空調），可替每家公司複選。與範本庫的工程類別各自獨立。
      </p>
      {notice && <Notice>{notice}</Notice>}
      {items === null && !loadError && (
        <EmptyState kind="loading" subject="工項類別" />
      )}
      {loadError && (
        <EmptyState
          kind="error"
          subject="工項類別"
          description={loadError}
          action={{
            label: '重新載入',
            onClick: () => {
              setLoadError('')
              void load()
            },
          }}
        />
      )}
      {form && (
        <form
          ref={formRef}
          className="work-category-form"
          aria-label={form.kind === 'create' ? '新增工項類別' : '修改工項類別'}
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
          <fieldset disabled={saving}>
            <FormGroup
              title={form.kind === 'create' ? '新增工項類別' : '修改工項類別'}
            >
              {FIELDS.map((field) => (
                <FormField
                  key={field.key}
                  id={fieldId(field.key)}
                  label={field.label}
                  required={field.required}
                  description={field.hint}
                  error={errors[field.key]}
                >
                  {(control) => (
                    <Input
                      {...control}
                      inputMode={
                        field.key === 'sort_order' ? 'numeric' : undefined
                      }
                      maxLength={field.limit}
                      value={draft[field.key]}
                      onChange={(event) =>
                        change(field.key, event.target.value)
                      }
                    />
                  )}
                </FormField>
              ))}
            </FormGroup>
          </fieldset>
          <div className="work-category-form-actions">
            <Button
              variant="secondary"
              type="button"
              disabled={saving}
              onClick={() => (dirty ? setConfirmDiscard(true) : close())}
            >
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={saving}
              loadingText="正在儲存工項類別…"
            >
              {form.kind === 'create' ? '新增工項類別' : '儲存工項類別'}
            </Button>
          </div>
          {formError && <Notice variant="error">{formError}</Notice>}
          {(confirmDiscard || pendingSwitch) && (
            <ConfirmBox
              title="捨棄工項類別的變更？"
              cancelLabel="繼續編輯"
              confirmLabel="捨棄變更"
              variant="danger"
              headingLevel={3}
              onCancel={() => {
                setConfirmDiscard(false)
                setPendingSwitch(null)
              }}
              onConfirm={() => {
                const next = pendingSwitch
                setPendingSwitch(null)
                setConfirmDiscard(false)
                if (next) next()
                else close()
              }}
            >
              <p>尚未儲存的內容會消失。</p>
            </ConfirmBox>
          )}
        </form>
      )}
      {empty && (
        <EmptyState
          kind="empty"
          subject="工項類別"
          description="新增後，就能替每家廠商複選工項類別。"
          action={{
            label: '新增工項類別',
            onClick: () => open({ kind: 'create' }),
          }}
        />
      )}
      {items && items.length > 0 && (
        <DataTable
          label="工項類別"
          rows={items}
          columns={columns}
          rowKey={(row) => row.id}
        />
      )}
      {removing && (
        <ConfirmBox
          title={`刪除工項類別「${removing.name}」？`}
          confirmLabel="確認刪除工項類別"
          variant="danger"
          headingLevel={2}
          onCancel={() => setRemoving(null)}
          onConfirm={remove}
        >
          <p>
            刪除後無法復原。仍有公司使用這個工項類別時無法刪除，請先到各公司取消。
          </p>
          {removeError && <Notice variant="error">{removeError}</Notice>}
        </ConfirmBox>
      )}
    </section>
  )
}
