import { BottomBar } from '../components'
// 接受邀請頁（#1212、AUT-R57、AUT-R62）：信中連結開啟的公開頁。
//
// 開頁只讀 fragment 裡的 token 並立刻從網址移除，不呼叫 API（防信件
// 掃描器預取）；本人設定密碼並按「設定密碼並啟用帳號」才送出。成功後
// 帳號啟用、信箱同時驗證，但不會自動登入，也不會多出任何權限；一律
// 回登入頁用新密碼登入。

import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { RequiredMark, Form, FormError, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { acceptInvitation } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import './AuthSupport.css'

export const INVALID_INVITATION_MESSAGE =
  '這個邀請連結已失效、過期或已使用過。請聯絡邀請你的管理者，請他重寄邀請。若你已經設定過密碼，請直接到登入頁登入。'
const PASSWORD_INVALID_MESSAGE =
  '密碼長度不符合規定。請設定 8～128 個字元後再試一次。'

export default function AcceptInvitationPage() {
  const navigate = useNavigate()
  // 讀入記憶體並立刻清掉網址片段；useMemo 讓重新渲染不再讀取。
  const token = useMemo(() => captureFragmentToken('invitation'), [])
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
      setError('請輸入密碼，並再輸入一次確認。')
    } else if (password !== confirmation) {
      setError('兩次輸入的密碼不一致。請重新輸入。')
    }
    if (password === '' || confirmation === '' || password !== confirmation) {
      setAttempt((count) => count + 1)
      return
    }
    try {
      await acceptInvitation(token ?? '', password)
      discardHeldToken()
      navigate(ROUTES.login.path, {
        replace: true,
        state: { notice: '帳號已啟用，信箱也已驗證。請用剛設定的密碼登入。' },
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
            : '設定失敗。請稍後再試，或聯絡邀請你的管理者。'),
      )
      setAttempt((count) => count + 1)
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="接受邀請">
        <Notice variant="error" autoReveal={false}>
          {INVALID_INVITATION_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.login.path}>
          前往登入頁
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="接受邀請"
      lead="請設定你自己的密碼。完成後帳號就會啟用，這個信箱也同時完成驗證；接著用帳號與這組密碼登入。"
    >
      <Form onSubmit={handleSubmit} noValidate>
        <div className="form-pattern-field">
          <label htmlFor="accept-invitation-password">
            密碼 <RequiredMark />
          </label>
          <input
            id="accept-invitation-password"
            name="new-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            aria-required="true"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <div className="form-pattern-field">
          <label htmlFor="accept-invitation-confirm">
            再輸入一次密碼 <RequiredMark />
          </label>
          <input
            id="accept-invitation-confirm"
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
        <p>密碼長度為 8～128 個字元，不限大小寫、數字或符號。</p>
        {error !== null ? (
          <FormError focusRequest={attempt} tabIndex={-1}>
            {error}
          </FormError>
        ) : null}
        <BottomBar desktopSticky>
          <FormSubmitButton className="btn-primary">
            設定密碼並啟用帳號
          </FormSubmitButton>
        </BottomBar>
      </Form>
    </AuthLayout>
  )
}
