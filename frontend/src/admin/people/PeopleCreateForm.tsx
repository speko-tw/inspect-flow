import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Button } from '../../components/Button'
import { HttpError, RequestTimeoutError } from '../../http'
import { RequiredMark } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import {
  createUser,
  listCompanies,
  managementErrorMessage,
  type UserInput,
} from '../api'
import './PeopleCreateForm.css'

const FIELD_ORDER = [
  'name_zh',
  'username',
  'email',
  'mobile',
  'company_id',
] as const

const INPUT_ID: Record<(typeof FIELD_ORDER)[number], string> = {
  name_zh: 'create-name',
  username: 'create-username',
  email: 'create-email',
  mobile: 'create-mobile',
  company_id: 'create-company',
}

/** ADM-R56：用單頁表單建立人員，帳號與聯絡資料依原型收集。 */
export function PeopleCreateForm({
  onCreated,
  onCancel,
  onDirtyChange,
  onForbidden,
}: {
  onCreated: (user: Awaited<ReturnType<typeof createUser>>) => void
  onCancel: () => void
  onDirtyChange: (dirty: boolean) => void
  onForbidden: () => void
}) {
  const [companies, setCompanies] = useState<
    Awaited<ReturnType<typeof listCompanies>>
  >([])
  const [values, setValues] = useState({
    name_zh: '',
    username: '',
    email: '',
    mobile: '',
    company_id: '',
  })
  const [error, setError] = useState('')
  const [companiesError, setCompaniesError] = useState('')
  const [companiesLoading, setCompaniesLoading] = useState(true)
  const [companiesLoadAttempt, setCompaniesLoadAttempt] = useState(0)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  // UDS-R07：只在「送出失敗」後聚焦第一個錯誤欄位一次；打字清除錯誤
  // 或另一欄仍有錯時不得搶走焦點，所以不依 fieldErrors 觸發。
  const [focusTarget, setFocusTarget] = useState<{
    id: string
    n: number
  } | null>(null)
  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus()
  }, [focusTarget])

  // UDS-R18：使用者按「重新載入選項」後再次失敗，才把焦點交給警示；
  // 頁面初次載入失敗是背景讀取，不搶焦點。
  const alertRef = useRef<HTMLDivElement>(null)
  const retryRequested = useRef(false)
  useEffect(() => {
    if (companiesError && retryRequested.current) {
      retryRequested.current = false
      alertRef.current?.focus()
    }
  }, [companiesError])

  useEffect(() => {
    let active = true
    void listCompanies()
      .then(
        (items) =>
          active && setCompanies(items.filter((company) => company.is_active)),
      )
      .catch((caught: unknown) => {
        if (!active) return
        if (caught instanceof HttpError && caught.status === 403) {
          onForbidden()
          return
        }
        setCompaniesError(
          caught instanceof HttpError && caught.status === 401
            ? '登入狀態已失效，請重新登入後再載入公司清單。'
            : '公司清單載入失敗，請重試。',
        )
      })
      .finally(() => active && setCompaniesLoading(false))
    return () => {
      active = false
    }
  }, [companiesLoadAttempt, onForbidden])

  function change(name: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [name]: value }))
    onDirtyChange(true)
    setFieldErrors((current) => ({ ...current, [name]: '' }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || companiesLoading || companiesError) return
    setBusy(true)
    setError('')
    setFieldErrors({})
    const input: UserInput & { mobile: string | null } = {
      username: values.username.trim(),
      email: values.email.trim(),
      name_zh: values.name_zh.trim(),
      name_en: null,
      company_id: values.company_id || null,
      department: null,
      location: null,
      employee_no: null,
      mobile: values.mobile.trim() || null,
    }
    try {
      onCreated(await createUser(input))
    } catch (caught) {
      if (caught instanceof HttpError) {
        const mapped: Record<string, string> = {}
        for (const item of caught.fields ?? []) {
          const field = item.path.slice(1)
          if (
            ['username', 'email', 'name_zh', 'mobile', 'company_id'].includes(
              field,
            )
          )
            mapped[field] = managementErrorMessage(caught)
        }
        if (
          caught.status === 409 &&
          caught.details &&
          typeof caught.details === 'object' &&
          !Array.isArray(caught.details) &&
          'reason' in caught.details &&
          caught.details.reason === 'conflict' &&
          'field' in caught.details
        ) {
          const field =
            caught.details.field === '/username'
              ? 'username'
              : caught.details.field === '/email'
                ? 'email'
                : null
          if (field) mapped[field] = managementErrorMessage(caught)
        }
        setFieldErrors(mapped)
        const firstField = FIELD_ORDER.find((field) => mapped[field])
        if (firstField) {
          setFocusTarget((old) => ({
            id: INPUT_ID[firstField],
            n: (old?.n ?? 0) + 1,
          }))
        }
        if (!Object.keys(mapped).length) {
          setError(
            caught.status === 401
              ? '登入狀態已失效，請重新登入後再新增人員。'
              : caught.status === 403
                ? '目前帳號沒有新增人員的權限。'
                : managementErrorMessage(caught),
          )
        }
      } else if (caught instanceof RequestTimeoutError) {
        setError('還不確定有沒有新增，請回人員清單確認。')
      } else {
        setError('新增人員失敗，請再試一次。')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="people-create-form-shell">
      <form
        className="people-create-form"
        id="people-create-form"
        onSubmit={submit}
      >
        {companiesError && (
          <div
            className="people-create-form__alert"
            ref={alertRef}
            role="alert"
            tabIndex={-1}
          >
            <p>{companiesError}</p>
            <Button
              onClick={() => {
                retryRequested.current = true
                setCompaniesLoading(true)
                setCompaniesError('')
                setCompaniesLoadAttempt((attempt) => attempt + 1)
              }}
              type="button"
              variant="secondary"
            >
              重新載入選項
            </Button>
          </div>
        )}
        <div className="people-create-form__fields">
          <div className="people-create-form__field">
            <label htmlFor="create-name">
              姓名 <RequiredMark />
            </label>
            <input
              id="create-name"
              required
              autoComplete="name"
              value={values.name_zh}
              aria-describedby={
                fieldErrors.name_zh ? 'create-name-error' : undefined
              }
              aria-invalid={Boolean(fieldErrors.name_zh)}
              onChange={(event) => change('name_zh', event.target.value)}
            />
            {fieldErrors.name_zh && (
              <small id="create-name-error" role="alert">
                {fieldErrors.name_zh}
              </small>
            )}
          </div>
          <div className="people-create-form__field">
            <label htmlFor="create-username">
              帳號名稱 <RequiredMark />
            </label>
            <input
              id="create-username"
              required
              autoComplete="username"
              value={values.username}
              aria-describedby={`username-hint${fieldErrors.username ? ' create-username-error' : ''}`}
              aria-invalid={Boolean(fieldErrors.username)}
              onChange={(event) => change('username', event.target.value)}
            />
            <small id="username-hint">登入名稱不可與其他帳號重複。</small>
            {fieldErrors.username && (
              <small id="create-username-error" role="alert">
                {fieldErrors.username}
              </small>
            )}
          </div>
          <div className="people-create-form__field">
            <label htmlFor="create-email">
              電子郵件 <RequiredMark />
            </label>
            <input
              id="create-email"
              required
              type="email"
              autoComplete="email"
              value={values.email}
              aria-describedby={`email-hint${fieldErrors.email ? ' create-email-error' : ''}`}
              aria-invalid={Boolean(fieldErrors.email)}
              onChange={(event) => change('email', event.target.value)}
            />
            <small id="email-hint">
              只有人員管理者與本人可以查看，不會顯示在成員名冊。
            </small>
            {fieldErrors.email && (
              <small id="create-email-error" role="alert">
                {fieldErrors.email}
              </small>
            )}
          </div>
          <div className="people-create-form__field">
            <label htmlFor="create-mobile">電話</label>
            <input
              id="create-mobile"
              type="tel"
              autoComplete="tel"
              value={values.mobile}
              aria-describedby={
                fieldErrors.mobile ? 'create-mobile-error' : undefined
              }
              aria-invalid={Boolean(fieldErrors.mobile)}
              onChange={(event) => change('mobile', event.target.value)}
            />
            {fieldErrors.mobile && (
              <small id="create-mobile-error" role="alert">
                {fieldErrors.mobile}
              </small>
            )}
          </div>
          <div className="people-create-form__field">
            <label htmlFor="create-company">公司</label>
            <select
              id="create-company"
              value={values.company_id}
              aria-describedby={`company-hint${fieldErrors.company_id ? ' create-company-error' : ''}`}
              aria-invalid={Boolean(fieldErrors.company_id)}
              onChange={(event) => change('company_id', event.target.value)}
            >
              <option value="">不連結公司</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
            <small id="company-hint">
              未填公司時，專案經理會看到尚未設定公司的提醒。
            </small>
            {fieldErrors.company_id && (
              <small id="create-company-error" role="alert">
                {fieldErrors.company_id}
              </small>
            )}
          </div>
        </div>
        {error && <Notice variant="error">{error}</Notice>}
      </form>
      <footer className="people-create-form__actions">
        <Button
          type="button"
          variant="secondary"
          onClick={onCancel}
          disabled={busy}
        >
          取消
        </Button>
        <Button
          form="people-create-form"
          disabled={busy || companiesLoading || Boolean(companiesError)}
          type="submit"
          variant="primary"
          loading={busy}
        >
          新增人員
        </Button>
      </footer>
    </div>
  )
}
