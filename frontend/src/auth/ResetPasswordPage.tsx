// 重設密碼頁（#966、AUT-R57、AUT-R58）：信中連結開啟的公開頁。
//
// 開頁只讀 fragment 裡的 token 並立刻從網址移除，不呼叫 API（防信件
// 掃描器預取）；使用者按「設定新密碼」才送出。成功後不會自動登入，
// 一律回登入頁用新密碼登入。

import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { RequiredMark, Form, FormError, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { resetPassword } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import './AuthSupport.css'

export const INVALID_LINK_MESSAGE =
  '這個連結已失效、過期或已使用過。請回登入頁，重新按「忘記密碼」申請新的連結。'
const PASSWORD_INVALID_MESSAGE =
  '新密碼長度不符合規定。請設定 8～128 個字元後再試一次。'

export default function ResetPasswordPage() {
  const navigate = useNavigate()
  // 讀入記憶體並立刻清掉網址片段；useMemo 讓重新渲染不再讀取。
  const token = useMemo(() => captureFragmentToken('reset_password'), [])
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
    } else if (password !== confirmation) {
      setError('新密碼與確認密碼不一致。請重新輸入新密碼。')
    }
    if (password === '' || confirmation === '' || password !== confirmation) {
      setAttempt((count) => count + 1)
      return
    }
    try {
      await resetPassword(token ?? '', password)
      discardHeldToken()
      navigate(ROUTES.login.path, {
        replace: true,
        state: { notice: '密碼已重設。請用新密碼登入。' },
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
            ? PASSWORD_INVALID_MESSAGE
            : '重設失敗。請稍後再試，或聯絡貴公司的系統管理員。'),
      )
      setAttempt((count) => count + 1)
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="重設密碼">
        <Notice variant="error" autoReveal={false}>
          {INVALID_LINK_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.forgotPassword.path}>
          重新申請重設連結
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="設定新密碼"
      lead="請設定你自己的新密碼。完成後，所有裝置都會登出，請用新密碼重新登入。"
    >
      <Form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="reset-password-new">
            新密碼 <RequiredMark />
          </label>
          <input
            id="reset-password-new"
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
          <label htmlFor="reset-password-confirm">
            再輸入一次新密碼 <RequiredMark />
          </label>
          <input
            id="reset-password-confirm"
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
        <p>新密碼長度為 8～128 個字元，不限大小寫、數字或符號。</p>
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
