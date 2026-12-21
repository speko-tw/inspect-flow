// 確認變更登入信箱（#1210、AUT-R60）。
//
// 需要登入：只憑新信箱的連結不能生效，必須由本人登入、再輸入現密碼。
// token 在被導去登入頁前就已讀入記憶體並移出網址（見 `mailToken.ts`）。

import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { RequiredMark, Form, FormError, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { confirmEmailChange } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import { useCurrentUser } from './useCurrentUser'
import './AuthSupport.css'

export const CHANGE_INVALID_MESSAGE =
  '這個連結已失效、過期或已使用過，或不是用這個帳號登入。請到「設定」重新申請變更信箱。'

export default function ConfirmEmailChangePage() {
  const navigate = useNavigate()
  const { user } = useCurrentUser()
  const token = useMemo(() => captureFragmentToken('change_email'), [])
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [invalid, setInvalid] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (password === '') {
      setError('請輸入目前密碼。')
      setAttempt((count) => count + 1)
      return
    }
    try {
      await confirmEmailChange(token ?? '', password)
      discardHeldToken()
      navigate(ROUTES.settings.path, {
        replace: true,
        state: { notice: '登入信箱已變更並完成驗證。' },
      })
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : undefined
      if (code === 'auth.invalid_mail_token') {
        discardHeldToken()
        setInvalid(true)
        return
      }
      setError(
        outageErrorMessage(caught) ??
          (code === 'auth.current_password_incorrect'
            ? '目前密碼錯誤。請確認後再試一次。'
            : code === 'user.email_conflict'
              ? '這個信箱已被其他帳號使用，無法變更。請改用其他信箱。'
              : '確認失敗。請稍後再試，或聯絡貴公司的系統管理員。'),
      )
      setAttempt((count) => count + 1)
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="確認變更信箱">
        <Notice variant="error" autoReveal={false}>
          {CHANGE_INVALID_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.settings.path}>
          前往設定
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="確認變更登入信箱"
      lead={`你正以帳號「${user.username}」登入。輸入目前密碼，就會把登入信箱改成剛才收信的這個地址。`}
    >
      <Form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="confirm-email-password">
            目前密碼 <RequiredMark />
          </label>
          <input
            id="confirm-email-password"
            name="current-password"
            type="password"
            autoComplete="current-password"
            required
            aria-required="true"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error !== null ? (
          <FormError focusRequest={attempt} tabIndex={-1}>
            {error}
          </FormError>
        ) : null}
        <FormSubmitButton className="btn-primary">
          確認變更信箱
        </FormSubmitButton>
      </Form>
    </AuthLayout>
  )
}
