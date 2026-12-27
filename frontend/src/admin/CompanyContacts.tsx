import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'

import { FormErrorSummary, FormField } from '../components'
import { Button } from '../components/Button'
import { DataTable, type DataColumn } from '../components/DataTable'
import { EmptyState } from '../components/EmptyState'
import { Input } from '../components/Input'
import { Tag } from '../components/Tag'
import { HttpError } from '../http'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { blockImeEnter, useSubmitGuard } from '../ui/submitGuard'
import { managementErrorMessage } from './api'
import {
  listContacts,
  replaceContacts,
  type Contact,
  type ContactInput,
} from './companyVendorApi'
import { useSectionEditing, type SectionProps } from './companySection'

/** DOM-R85：表單預設顯示的窗口列數，可再新增、不設上限。 */
export const DEFAULT_CONTACT_ROWS = 3

const LIMITS = { name: 128, title: 128, phone: 32, email: 254 } as const
type ContactField = keyof typeof LIMITS

type Row = {
  key: string
  id?: string
  name: string
  title: string
  phone: string
  email: string
  is_primary: boolean
}

const FIELD_LABELS: Record<ContactField, string> = {
  name: '姓名',
  title: '職稱',
  phone: '手機',
  email: 'Email',
}

let rowSequence = 0
function blankRow(): Row {
  rowSequence += 1
  return {
    key: `new-${rowSequence}`,
    name: '',
    title: '',
    phone: '',
    email: '',
    is_primary: false,
  }
}

function toRows(contacts: Contact[]): Row[] {
  return contacts.map((contact) => ({
    key: contact.id,
    id: contact.id,
    name: contact.name,
    title: contact.title ?? '',
    phone: contact.phone,
    email: contact.email ?? '',
    is_primary: contact.is_primary,
  }))
}

/** 整列都沒填的空白列在儲存時略過，不算一位窗口。 */
function isBlank(row: Row): boolean {
  return (
    !row.name.trim() &&
    !row.title.trim() &&
    !row.phone.trim() &&
    !row.email.trim()
  )
}

/** 比較草稿與已存內容用；略過只在畫面用的列識別。 */
function snapshot(list: Row[]): string {
  return JSON.stringify(
    list.map((row) => [
      row.id ?? null,
      row.name.trim(),
      row.title.trim(),
      row.phone.trim(),
      row.email.trim(),
      row.is_primary,
    ]),
  )
}

const inputId = (row: Row, field: ContactField) =>
  `contact-${row.key}-${field}`

type RowErrors = Record<string, string>

/** DOM-R85、R90：聯絡窗口區；預設 3 列、可新增、可選主要窗口。 */
export function CompanyContacts({
  companyId,
  onDirty,
  onChanged,
  activeSection,
  onActiveSectionChange,
}: SectionProps & { companyId: string }) {
  const editing = useSectionEditing('contacts', {
    activeSection,
    onActiveSectionChange,
  })
  const guard = useSubmitGuard()
  const [saved, setSaved] = useState<Contact[] | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [errors, setErrors] = useState<RowErrors>({})
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [focusTarget, setFocusTarget] = useState<{
    id: string
    n: number
  } | null>(null)
  const sequence = useRef(0)

  const load = useCallback(() => {
    const current = ++sequence.current
    return listContacts(companyId)
      .then((result) => {
        if (current === sequence.current) setSaved(result.items)
      })
      .catch((caught: unknown) => {
        if (current === sequence.current)
          setLoadError(managementErrorMessage(caught))
      })
      .finally(() => {
        if (current === sequence.current) setLoading(false)
      })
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
    snapshot(rows.filter((row) => !isBlank(row))) !== snapshot(toRows(saved)),
  )
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])

  function start() {
    if (!saved || editing.locked) return
    const existing = toRows(saved)
    // 預設至少顯示 3 列，讓第一次登記的人不必先找「新增」。
    const padded = [...existing]
    while (padded.length < DEFAULT_CONTACT_ROWS) padded.push(blankRow())
    setRows(padded)
    setErrors({})
    setFormError('')
    setNotice('')
    editing.start()
  }

  function discard() {
    setRows([])
    setErrors({})
    setFormError('')
    setConfirmDiscard(false)
    editing.stop()
  }

  function update(key: string, field: ContactField, value: string) {
    setRows((old) =>
      old.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    )
    setErrors((old) => ({ ...old, [`${key}/${field}`]: '', contacts: '' }))
    setFormError('')
  }

  function choosePrimary(key: string) {
    setRows((old) =>
      old.map((row) => ({ ...row, is_primary: row.key === key })),
    )
    setErrors((old) => ({ ...old, contacts: '' }))
  }

  function remove(key: string) {
    setRows((old) => {
      const rest = old.filter((row) => row.key !== key)
      const removedPrimary = old.find((row) => row.key === key)?.is_primary
      if (removedPrimary) {
        // 刪掉主要窗口後，由第一位有資料的窗口接任，避免存檔時才被退回。
        const next = rest.find((row) => !isBlank(row))
        return rest.map((row) => ({ ...row, is_primary: row === next }))
      }
      return rest
    })
  }

  // 欄位在儲存中是停用的；等儲存結束、錯誤已顯示，才能把焦點移到出錯欄位。
  useEffect(() => {
    if (!focusTarget || saving) return
    const target = document.getElementById(focusTarget.id)
    target?.scrollIntoView?.({ block: 'nearest' })
    target?.focus({ preventScroll: true })
  }, [focusTarget, saving])

  function showErrors(next: RowErrors, firstId: string | undefined) {
    setErrors(next)
    if (firstId)
      setFocusTarget((old) => ({ id: firstId, n: (old?.n ?? 0) + 1 }))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!saved || !guard.enter()) return
    setNotice('')
    setFormError('')
    const filled = rows.filter((row) => !isBlank(row))
    const found: RowErrors = {}
    let firstId: string | undefined
    for (const row of filled) {
      for (const field of ['name', 'phone'] as const) {
        if (!row[field].trim()) {
          found[`${row.key}/${field}`] = `請填寫${FIELD_LABELS[field]}。`
          firstId ??= inputId(row, field)
        }
      }
      for (const field of ['name', 'title', 'phone', 'email'] as const) {
        if (row[field].trim().length > LIMITS[field]) {
          found[`${row.key}/${field}`] = `最多 ${LIMITS[field]} 個字元。`
          firstId ??= inputId(row, field)
        }
      }
    }
    if (Object.keys(found).length > 0) {
      showErrors(found, firstId)
      guard.leave()
      return
    }
    // 主要窗口必須是有資料的那一位；沒指定時由第一位接任。
    const primaryKey =
      filled.find((row) => row.is_primary)?.key ?? filled[0]?.key
    const payload: ContactInput[] = filled.map((row) => ({
      ...(row.id ? { id: row.id } : {}),
      name: row.name.trim(),
      title: row.title.trim() || null,
      phone: row.phone.trim(),
      email: row.email.trim() || null,
      is_primary: row.key === primaryKey,
    }))
    setSaving(true)
    try {
      const result = await replaceContacts(companyId, payload)
      setSaved(result.items)
      setRows([])
      editing.stop()
      setNotice('聯絡窗口已儲存。')
      onChanged()
    } catch (caught) {
      const field =
        caught instanceof HttpError ? caught.fields?.[0] : undefined
      const match = /^\/contacts\/(\d+)\/(name|title|phone|email)$/.exec(
        field?.path ?? '',
      )
      const row = match ? filled[Number(match[1])] : undefined
      if (row && match) {
        const name = match[2] as ContactField
        showErrors(
          {
            [`${row.key}/${name}`]:
              field?.code === 'field.too_long'
                ? `最多 ${LIMITS[name]} 個字元。`
                : `請填寫${FIELD_LABELS[name]}。`,
          },
          inputId(row, name),
        )
      } else if (field?.path === '/contacts') {
        // UDS-R07：主要窗口群組可聚焦，送出失敗後把焦點交給它。
        showErrors(
          { contacts: '請選出一位主要窗口。' },
          'contact-primary-group',
        )
      } else {
        setFormError(managementErrorMessage(caught))
      }
    } finally {
      setSaving(false)
      guard.leave()
    }
  }

  const columns: DataColumn<Contact>[] = [
    {
      key: 'name',
      label: '姓名',
      render: (contact) => (
        <>
          {contact.name}
          {contact.is_primary && (
            <>
              {' '}
              <Tag>主要窗口</Tag>
            </>
          )}
        </>
      ),
    },
    { key: 'title', label: '職稱', render: (contact) => contact.title ?? '—' },
    { key: 'phone', label: '手機', render: (contact) => contact.phone },
    {
      key: 'email',
      label: 'Email',
      render: (contact) => contact.email ?? '—',
    },
  ]

  const summary = [
    ...rows.flatMap((row, index) =>
      (['name', 'title', 'phone', 'email'] as const).flatMap((field) =>
        errors[`${row.key}/${field}`]
          ? [
              {
                fieldId: inputId(row, field),
                fieldLabel: `窗口 ${index + 1} 的${FIELD_LABELS[field]}`,
                message: errors[`${row.key}/${field}`],
              },
            ]
          : [],
      ),
    ),
    ...(errors.contacts
      ? [
          {
            fieldId: 'contact-primary-group',
            fieldLabel: '主要窗口',
            message: errors.contacts,
          },
        ]
      : []),
  ]
  const filledCount = rows.filter((row) => !isBlank(row)).length

  return (
    <section
      className="company-section"
      aria-labelledby="company-contacts-heading"
    >
      <header className="company-section-header">
        <h2 id="company-contacts-heading">聯絡窗口</h2>
        {saved && saved.length > 0 && !editing.active && (
          <Button
            id="company-contacts-edit"
            variant="secondary"
            onClick={start}
            disabled={editing.locked}
            aria-describedby={editing.locked ? 'company-edit-lock' : undefined}
          >
            修改聯絡窗口
          </Button>
        )}
      </header>
      <p className="field-hint">
        聯絡窗口只是聯絡資料，不是系統帳號，也不會授予任何權限。每家公司有窗口時，要有一位主要窗口。
      </p>
      {loading && (
        <EmptyState kind="loading" subject="聯絡窗口" headingLevel={3} />
      )}
      {loadError && (
        <EmptyState
          kind="error"
          subject="聯絡窗口"
          headingLevel={3}
          description={loadError}
          action={{ label: '重新載入', onClick: retry }}
        />
      )}
      {notice && !editing.active && (
        <Notice autoReveal={false}>{notice}</Notice>
      )}
      {saved && !editing.active && saved.length === 0 && (
        <EmptyState
          kind="empty"
          subject="聯絡窗口"
          headingLevel={3}
          description={
            editing.locked
              ? '請先儲存或取消正在修改的區塊，才能新增聯絡窗口。'
              : '加入專案作為廠商前，至少要有一位聯絡窗口。'
          }
          action={
            editing.locked
              ? undefined
              : { label: '新增聯絡窗口', onClick: start }
          }
        />
      )}
      {saved && !editing.active && saved.length > 0 && (
        <DataTable
          label="聯絡窗口"
          rows={saved}
          columns={columns}
          rowKey={(contact) => contact.id}
        />
      )}
      {editing.active && (
        <form
          className="company-form"
          aria-label="修改聯絡窗口"
          noValidate
          onKeyDown={blockImeEnter}
          onSubmit={save}
        >
          <FormErrorSummary errors={summary} />
          <fieldset disabled={saving} className="company-form-fields">
            <legend className="visually-hidden">聯絡窗口</legend>
            <div
              id="contact-primary-group"
              role="radiogroup"
              aria-label="主要窗口"
              tabIndex={-1}
              className="company-contact-list"
            >
              {rows.map((row, index) => (
                <div
                  key={row.key}
                  className="company-contact-row"
                  role="group"
                  aria-label={`窗口 ${index + 1}`}
                >
                  <h3>窗口 {index + 1}</h3>
                  <div className="company-contact-fields">
                    {(['name', 'phone', 'title', 'email'] as const).map(
                      (field) => (
                        <FormField
                          key={field}
                          id={inputId(row, field)}
                          label={FIELD_LABELS[field]}
                          required={field === 'name' || field === 'phone'}
                          error={errors[`${row.key}/${field}`] || undefined}
                        >
                          {(control) => (
                            <Input
                              {...control}
                              inputMode={field === 'phone' ? 'tel' : undefined}
                              maxLength={LIMITS[field]}
                              value={row[field]}
                              onChange={(event) =>
                                update(row.key, field, event.target.value)
                              }
                            />
                          )}
                        </FormField>
                      ),
                    )}
                  </div>
                  <div className="company-contact-actions">
                    <label className="company-primary-choice">
                      <input
                        type="radio"
                        name="primary-contact"
                        checked={row.is_primary}
                        disabled={isBlank(row)}
                        onChange={() => choosePrimary(row.key)}
                      />
                      設為主要窗口
                    </label>
                    <Button
                      variant="text"
                      type="button"
                      onClick={() => remove(row.key)}
                      aria-label={`移除窗口 ${index + 1}`}
                    >
                      移除這一列
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            {errors.contacts && (
              <p className="field-error" role="alert">
                {errors.contacts}
              </p>
            )}
            <div>
              <Button
                variant="text"
                type="button"
                onClick={() => setRows((old) => [...old, blankRow()])}
              >
                新增一位窗口
              </Button>
            </div>
          </fieldset>
          <p className="field-hint">
            {filledCount === 1
              ? '只有一位窗口時，會自動成為主要窗口。'
              : '空白的列不會儲存。'}
          </p>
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
              loadingText="正在儲存聯絡窗口…"
            >
              儲存聯絡窗口
            </Button>
          </div>
          {formError && <Notice variant="error">{formError}</Notice>}
          {confirmDiscard && (
            <ConfirmBox
              title="捨棄聯絡窗口的變更？"
              cancelLabel="繼續編輯"
              confirmLabel="捨棄變更"
              variant="neutral"
              headingLevel={3}
              onCancel={() => setConfirmDiscard(false)}
              onConfirm={discard}
            >
              <p>尚未儲存的聯絡窗口會消失。</p>
            </ConfirmBox>
          )}
        </form>
      )}
    </section>
  )
}
