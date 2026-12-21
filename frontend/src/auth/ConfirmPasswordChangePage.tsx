// 確認變更密碼（#1211、AUT-R59）。
//
// 需要登入且是原本發起變更的本人；設定新密碼後才生效，並登出其他裝置。
// 信中不含新密碼；這一頁才輸入新密碼。

import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { RequiredMark, Form, FormError, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { confirmPasswordChange } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import './AuthSupport.css'

export const PASSWORD_LINK_INVALID_MESSAGE =
  '這個連結已失效、過期或已使用過，或不是用這個帳號登入。請到「設定」重新申請變更密碼。'

export default function ConfirmPasswordChangePage() {
  const navigate = useNavigate()
  const token = useMemo(() => captureFragmentToken('change_password'), [])
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [invalid, setInvalid] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (password === '' || confirmation === '') {
      setError('請輸入新密碼，並再輸入一次確認。')
      setAttempt((count) => count + 1)
      return
    }
    if (password !== confirmation) {
      setError('新密碼與確認密碼不一致。請重新輸入新密碼。')
      setAttempt((count) => count + 1)
      return
    }
    try {
      await confirmPasswordChange(token ?? '', password)
      discardHeldToken()
      navigate(ROUTES.settings.path, {
        replace: true,
        state: { notice: '密碼已變更，其他裝置已登出。' },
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
          (code === 'auth.password_invalid'
            ? '新密碼長度不符合規定。請設定 8～128 個字元後再試一次。'
            : '變更失敗。請稍後再試，或聯絡貴公司的系統管理員。'),
      )
      setAttempt((count) => count + 1)
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="確認變更密碼">
        <Notice variant="error" autoReveal={false}>
          {PASSWORD_LINK_INVALID_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.settings.path}>
          前往設定
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="設定新密碼"
      lead="設定後密碼才會生效，其他裝置會登出；目前這個裝置維持登入。"
    >
      <Form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="confirm-password-new">
            新密碼 <RequiredMark />
          </label>
          <input
            id="confirm-password-new"
            name="new-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            aria-required="true"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="confirm-password-confirm">
            再輸入一次新密碼 <RequiredMark />
          </label>
          <input
            id="confirm-password-confirm"
            name="confirm-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            aria-required="true"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        <label className="settings-show-password">
          <input
            type="checkbox"
            checked={showPassword}
            onChange={(event) => setShowPassword(event.target.checked)}
          />
          顯示密碼
        </label>
        {error !== null ? (
          <FormError focusRequest={attempt} tabIndex={-1}>
            {error}
          </FormError>
        ) : null}
        <FormSubmitButton className="btn-primary">設定新密碼</FormSubmitButton>
      </Form>
    </AuthLayout>
  )
}
