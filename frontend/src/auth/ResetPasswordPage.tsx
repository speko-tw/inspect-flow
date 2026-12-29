import { BottomBar } from '../components'
// 重設密碼頁（#966、AUT-R57、AUT-R58）：信中連結開啟的公開頁。
//
// 開頁只讀 fragment 裡的 token 並立刻從網址移除，不呼叫 API（防信件
// 掃描器預取）；使用者按「設定新密碼」才送出。成功後不會自動登入，
// 一律回登入頁用新密碼登入。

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
import { resetPassword } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import {
  INVALID_RESET_LINK_MESSAGE,
  PASSWORD_INVALID_MESSAGE,
} from './mailMessages'
import './AuthSupport.css'

type Field = 'new' | 'confirm' | 'form'

export default function ResetPasswordPage() {
  const navigate = useNavigate()
  // 讀入記憶體並立刻清掉網址片段；useMemo 讓重新渲染不再讀取。
  const token = useMemo(() => captureFragmentToken('reset_password'), [])
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [problem, setProblem] = useState<{
    field: Field
    message: string
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [invalid, setInvalid] = useState(false)

  function fail(field: Field, message: string) {
    setProblem({ field, message })
    setAttempt((count) => count + 1)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProblem(null)
    if (password === '') return fail('new', '請輸入新密碼。')
    if (confirmation === '') return fail('confirm', '請再輸入一次新密碼。')
    if (password !== confirmation) {
      return fail('confirm', '新密碼與確認密碼不一致。請重新輸入。')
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
      if (code === 'auth.password_invalid') {
        return fail('new', PASSWORD_INVALID_MESSAGE)
      }
      fail(
        'form',
        outageErrorMessage(caught) ??
          '重設失敗。請稍後再試，或聯絡貴公司的系統管理員。',
      )
    }
  }

  if (token === null || invalid) {
    return (
      <AuthLayout title="重設密碼">
        <Notice variant="error" autoReveal={false}>
          {INVALID_RESET_LINK_MESSAGE}
        </Notice>
        <Link className="btn btn-text" to={ROUTES.forgotPassword.path}>
          重新申請重設連結
        </Link>
        <AuthHelpLink from={ROUTES.resetPassword.path} />
      </AuthLayout>
    )
  }

  const type = showPassword ? 'text' : 'password'
  return (
    <AuthLayout
      title="設定新密碼"
      lead="請設定你自己的新密碼。完成後，所有裝置都會登出，請用新密碼重新登入。"
    >
      <Form onSubmit={handleSubmit} noValidate>
        <AuthField
          id="reset-password-new"
          label="新密碼"
          name="new-password"
          type={type}
          autoComplete="new-password"
          value={password}
          error={problem?.field === 'new' ? problem.message : null}
          focusRequest={attempt}
          onChange={(event) => {
            setPassword(event.target.value)
            if (problem?.field === 'new' && event.target.value !== '') {
              setProblem(null)
            }
          }}
        />
        <AuthField
          id="reset-password-confirm"
          label="再輸入一次新密碼"
          name="confirm-password"
          type={type}
          autoComplete="new-password"
          value={confirmation}
          error={problem?.field === 'confirm' ? problem.message : null}
          focusRequest={attempt}
          onChange={(event) => {
            setConfirmation(event.target.value)
            if (problem?.field === 'confirm' && event.target.value !== '') {
              setProblem(null)
            }
          }}
        />
        <label className="settings-show-password">
          <input
            type="checkbox"
            checked={showPassword}
            onChange={(event) => setShowPassword(event.target.checked)}
          />
          顯示密碼
        </label>
        <p>新密碼長度為 8～128 個字元，不限大小寫、數字或符號。</p>
        {problem?.field === 'form' ? (
          <FormError focusRequest={attempt} tabIndex={-1}>
            {problem.message}
          </FormError>
        ) : null}
        <BottomBar desktopSticky>
          <FormSubmitButton className="btn-primary">
            設定新密碼
          </FormSubmitButton>
        </BottomBar>
      </Form>
      <AuthHelpLink from={ROUTES.resetPassword.path} />
    </AuthLayout>
  )
}
