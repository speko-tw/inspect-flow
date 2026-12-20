import { clearValidControlError } from '../ui/fieldErrors'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import {
  createUser,
  managementErrorMessage,
  type Company,
  type CreatedUser,
} from './api'
import { FormErrorSummary, FormField, FormGroup } from '../components'
import { Form, FormSubmitButton } from '../ui/Form'

const USERNAME_RULE = '3～32 字元，英文字母開頭，可用英數與 . _ -'
const NEEDS_COMPANY_HINT = '連結公司後才能填寫'
const ignoreDirtyChange = (): void => undefined

/** 新增使用者帳號；送出前檢查必填欄位與帳號類型，並聚焦第一個錯誤。 */
export default function UserForm({
  companies,
  onCompanyOptionsRequested,
  onCreated,
  onDirtyChange = ignoreDirtyChange,
}: {
  companies: Company[]
  onCompanyOptionsRequested?: () => void
  onCreated: (user: CreatedUser) => void
  /** 回報草稿狀態；不需離頁保護的設定流程可省略。 */
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [nameZh, setNameZh] = useState('')
  const [nameEn, setNameEn] = useState('')
  const [companyId, setCompanyId] = useState('')
  const [department, setDepartment] = useState('')
  const [location, setLocation] = useState('')
  const [employeeNo, setEmployeeNo] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [errorAttempt, setErrorAttempt] = useState(0)
  const focusedErrorAttempt = useRef(0)

  const fieldsDisabled = companyId === ''
  const dirty = Boolean(
    username ||
    email ||
    nameZh ||
    nameEn ||
    companyId ||
    department ||
    location ||
    employeeNo ||
    isAdmin,
  )

  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    // 依帳號資料與姓名的表單順序聚焦第一個錯誤欄位。
    // 只有再次送出才跳到錯誤欄位，修正其他欄位時保留游標。
    if (!errorAttempt || focusedErrorAttempt.current === errorAttempt) return
    focusedErrorAttempt.current = errorAttempt
    const firstError = [
      'user-account-name',
      'user-email',
      'user-name-zh',
    ].find(
      (id) =>
        document.getElementById(id)?.getAttribute('aria-invalid') === 'true',
    )
    document.getElementById(firstError ?? '')?.focus()
  }, [errorAttempt, fieldErrors])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const usernameInput = event.currentTarget.elements.namedItem(
      'username',
    ) as HTMLInputElement
    const emailInput = event.currentTarget.elements.namedItem(
      'email',
    ) as HTMLInputElement
    const nameInput = event.currentTarget.elements.namedItem(
      'name-zh',
    ) as HTMLInputElement
    const nextErrors: Record<string, string> = {}
    if (
      !usernameInput.checkValidity() ||
      username.length < 3 ||
      username.length > 32
    ) {
      nextErrors.username = username.trim()
        ? '帳號名稱格式不符。請依欄位說明修正後再試一次。'
        : '帳號名稱尚未填寫。請輸入 3～32 字元的帳號名稱。'
    }
    if (!emailInput.checkValidity()) {
      nextErrors.email = email.trim()
        ? 'Email 格式不完整。請輸入有效的 Email 地址。'
        : 'Email 尚未填寫。請輸入可接收通知的 Email 地址。'
    }
    if (!nameInput.checkValidity()) {
      nextErrors.nameZh = '中文姓名尚未填寫。請輸入帳號持有人的姓名。'
    }
    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length) {
      setErrorAttempt((attempt) => attempt + 1)
      return
    }
    setSaving(true)
    try {
      const user = await createUser({
        username,
        email,
        name_zh: nameZh,
        name_en: nameEn || null,
        company_id: companyId || null,
        department: companyId ? department || null : null,
        location: companyId ? location || null : null,
        employee_no: companyId ? employeeNo || null : null,
        is_admin: isAdmin,
      })
      setUsername('')
      setEmail('')
      setNameZh('')
      setNameEn('')
      setCompanyId('')
      setDepartment('')
      setLocation('')
      setEmployeeNo('')
      setIsAdmin(false)
      onCreated(user)
    } catch (caught) {
      const message = managementErrorMessage(caught).replace(/[。.!?]+$/, '')
      setError(`${message}。請檢查資料後再試一次。`)
    } finally {
      setSaving(false)
    }
  }

  function changeCompany(value: string) {
    setCompanyId(value)
    if (!value) {
      // 未連結公司時這三欄不提交；同步清空避免舊公司資料被重新帶入。
      setDepartment('')
      setLocation('')
      setEmployeeNo('')
    }
  }

  return (
    <Form
      error={error}
      onSubmit={submit}
      noValidate
      unexpectedErrorMessage="新增人員失敗。請檢查資料後再試一次，或聯絡系統管理員。"
    >
      <h2>新增人員</h2>
      <FormErrorSummary
        errors={[
          ...Object.entries(fieldErrors).map(([field, message]) => ({
            fieldId:
              field === 'username'
                ? 'user-account-name'
                : field === 'email'
                  ? 'user-email'
                  : 'user-name-zh',
            fieldLabel:
              field === 'username'
                ? '帳號名稱'
                : field === 'email'
                  ? 'Email'
                  : '中文姓名',
            message,
          })),
        ]}
        focusRequest={0}
      />
      <FormGroup title="人員資料" description="設定登入與聯絡資訊。">
        <FormField
          label="帳號名稱"
          id="user-account-name"
          required
          description={USERNAME_RULE}
          error={fieldErrors.username}
        >
          {(control) => (
            <input
              {...control}
              autoComplete="username"
              maxLength={32}
              minLength={3}
              name="username"
              onChange={(event) => {
                setUsername(event.target.value)
                setFieldErrors(
                  clearValidControlError(
                    fieldErrors,
                    'username',
                    event.target,
                  ),
                )
                setError('')
              }}
              pattern="[A-Za-z][A-Za-z0-9._-]{2,31}"
              required
              value={username}
            />
          )}
        </FormField>
        <FormField
          label="Email"
          id="user-email"
          required
          error={fieldErrors.email}
        >
          {(control) => (
            <input
              {...control}
              autoComplete="email"
              name="email"
              onChange={(event) => {
                setEmail(event.target.value)
                setFieldErrors(
                  clearValidControlError(fieldErrors, 'email', event.target),
                )
                setError('')
              }}
              required
              type="email"
              value={email}
            />
          )}
        </FormField>
        <FormField
          label="中文姓名"
          id="user-name-zh"
          required
          error={fieldErrors.nameZh}
        >
          {(control) => (
            <input
              {...control}
              name="name-zh"
              onChange={(event) => {
                setNameZh(event.target.value)
                setFieldErrors(
                  clearValidControlError(fieldErrors, 'nameZh', event.target),
                )
                setError('')
              }}
              required
              value={nameZh}
            />
          )}
        </FormField>
        <FormField label="英文姓名">
          {(control) => (
            <input
              {...control}
              onChange={(event) => setNameEn(event.target.value)}
              value={nameEn}
            />
          )}
        </FormField>
      </FormGroup>
      <FormGroup title="公司與帳號類型">
        <FormField label="公司">
          {(control) => (
            <select
              {...control}
              onChange={(event) => changeCompany(event.target.value)}
              onFocus={onCompanyOptionsRequested}
              value={companyId}
            >
              <option value="">未連結公司</option>
              {companies
                .filter((company) => company.is_active)
                .map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
            </select>
          )}
        </FormField>
        <FormField
          label="部門"
          description={fieldsDisabled ? NEEDS_COMPANY_HINT : undefined}
        >
          {(control) => (
            <input
              {...control}
              disabled={fieldsDisabled}
              onChange={(event) => setDepartment(event.target.value)}
              value={department}
            />
          )}
        </FormField>
        <FormField
          label="地點"
          description={fieldsDisabled ? NEEDS_COMPANY_HINT : undefined}
        >
          {(control) => (
            <input
              {...control}
              disabled={fieldsDisabled}
              onChange={(event) => setLocation(event.target.value)}
              value={location}
            />
          )}
        </FormField>
        <FormField
          label="工號"
          description={fieldsDisabled ? NEEDS_COMPANY_HINT : undefined}
        >
          {(control) => (
            <input
              {...control}
              disabled={fieldsDisabled}
              onChange={(event) => setEmployeeNo(event.target.value)}
              value={employeeNo}
            />
          )}
        </FormField>
      </FormGroup>
      <FormGroup title="系統權限">
        <label>
          <input
            checked={isAdmin}
            onChange={(event) => setIsAdmin(event.target.checked)}
            type="checkbox"
          />
          授予系統管理員身分
        </label>
      </FormGroup>
      <FormSubmitButton className="btn-primary" disabled={saving}>
        {saving ? '新增中…' : '新增人員'}
      </FormSubmitButton>
    </Form>
  )
}
