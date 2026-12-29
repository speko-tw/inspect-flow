import { BottomBar } from '../components'
// 確認變更登入信箱（#1210、AUT-R60）。
//
// 需要登入：只憑新信箱的連結不能生效，必須由本人登入、再輸入現密碼。
// token 在被導去登入頁前就已讀入記憶體並移出網址（見 `mailToken.ts`）。

import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { Form, FormError, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthField from './AuthField'
import AuthHelpLink from './AuthHelpLink'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { confirmEmailChange } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import {
  CURRENT_PASSWORD_INCORRECT_MESSAGE,
  INVALID_EMAIL_CHANGE_LINK_MESSAGE,
} from './mailMessages'
import { useFreshAccount } from './useFreshAccount'
import './AuthSupport.css'

export default function ConfirmEmailChangePage() {
  const navigate = useNavigate()
  const user = useFreshAccount()
  const token = useMemo(() => captureFragmentToken('change_email'), [])
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<{
    field: 'password' | 'form'
    message: string
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [invalid, setInvalid] = useState(false)

  function fail(field: 'password' | 'form', message: string) {
    setProblem({ field, message })
    setAttempt((count) => count + 1)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProblem(null)
    if (password === '') return fail('password', '請輸入目前密碼。')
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
      if (code === 'auth.current_password_incorrect') {
        return fail('password', CURRENT_PASSWORD_INCORRECT_MESSAGE)
      }
      fail(
        'form',
        outageErrorMessage(caught) ??
          (code === 'user.email_conflict'
            ? '這個信箱已被其他帳號使用，無法變更。請改用其他信箱。'
            : '確認失敗。請稍後再試，或聯絡貴公司的系統管理員。'),
      )
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="確認變更信箱">
        <Notice variant="error" autoReveal={false}>
          {INVALID_EMAIL_CHANGE_LINK_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.settings.path}>
          前往設定
        </Link>
        <AuthHelpLink from={ROUTES.confirmEmailChange.path} />
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="確認變更登入信箱"
      lead={
        `你正以帳號「${user.username}」登入。輸入目前密碼，就會把登入信箱` +
        (user.pending_email
          ? `由 ${user.email ?? '目前信箱'} 改成 ${user.pending_email}。`
          : '改成剛才收信的這個地址。')
      }
    >
      <Form onSubmit={handleSubmit} noValidate>
        <AuthField
          id="confirm-email-password"
          label="目前密碼"
          name="current-password"
          type="password"
          autoComplete="current-password"
          value={password}
          error={problem?.field === 'password' ? problem.message : null}
          focusRequest={attempt}
          onChange={(event) => {
            setPassword(event.target.value)
            if (problem?.field === 'password' && event.target.value !== '') {
              setProblem(null)
            }
          }}
        />
        {problem?.field === 'form' ? (
          <FormError focusRequest={attempt} tabIndex={-1}>
            {problem.message}
          </FormError>
        ) : null}
        <BottomBar desktopSticky>
          <FormSubmitButton className="btn-primary">
            確認變更信箱
          </FormSubmitButton>
        </BottomBar>
      </Form>
      <AuthHelpLink from={ROUTES.confirmEmailChange.path} />
    </AuthLayout>
  )
}
