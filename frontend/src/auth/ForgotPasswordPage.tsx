// 忘記密碼頁（#966、AUT-R58、SUP-R16）。
//
// 只收一個帳號名稱或 Email；不論帳號是否存在、停用或超限，畫面都顯示
// 同一句話，不洩漏任何帳號資訊。入口只在登入頁的公開旗標為 true
// （dry-run／on）時出現；直接開這一頁而旗標為 false（off 或旗標載入
// 失敗）時，退回「請聯絡貴公司的系統管理員」，不顯示表單。
// dry-run 的結果明確寫「此環境不會寄出實際郵件」，不假稱已寄出。

import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { useDeploymentProfile } from '../deployment/useDeploymentProfile'
import { RequiredMark } from '../ui/Form'
import { FormError, Form, FormSubmitButton } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { requestPasswordReset, type DeliveryNotice } from './mailFlowApi'
import './AuthSupport.css'

/** 與後端 AUT-R58 固定訊息一致；on 與 dry-run 各一句。 */
export const RESET_QUEUED_MESSAGE =
  '若帳號存在，已寄出重設信。請到登入的 Email 信箱查看，連結 30 分鐘內有效。'
export const RESET_SIMULATED_MESSAGE =
  '若帳號存在，已建立重設要求；此環境不會寄出實際郵件。'

export default function ForgotPasswordPage() {
  const { state } = useDeploymentProfile()
  const [login, setLogin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<DeliveryNotice | null>(null)

  const enabled =
    state.status === 'ready' && state.profile.auth.password_reset_enabled
  const notice = state.status === 'ready' ? state.profile.auth : null

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (login.trim() === '') {
      setError('請輸入帳號名稱或 Email。')
      setAttempt((count) => count + 1)
      return
    }
    try {
      setResult(await requestPasswordReset(login.trim()))
    } catch (caught) {
      const outage = outageErrorMessage(caught)
      setError(
        outage ??
          (caught instanceof ApiError && caught.status === 503
            ? '目前無法寄出重設信，請聯絡貴公司的系統管理員。'
            : '送出失敗。請稍後再試，或聯絡貴公司的系統管理員。'),
      )
      setAttempt((count) => count + 1)
    }
  }

  return (
    <AuthLayout
      title="忘記密碼"
      lead="輸入帳號名稱或 Email，系統會寄重設連結到帳號登記且已驗證的信箱。"
      deploymentIdentity
    >
      {state.status === 'loading' ? null : !enabled ? (
        <Notice variant="info" autoReveal={false}>
          目前沒有提供自助重設。請聯絡貴公司的系統管理員，由管理員替你重設臨時密碼。
        </Notice>
      ) : result ? (
        <Notice autoReveal={false}>
          {result.delivery === 'simulated'
            ? RESET_SIMULATED_MESSAGE
            : RESET_QUEUED_MESSAGE}
        </Notice>
      ) : (
        <Form onSubmit={handleSubmit} noValidate>
          {notice?.mail_delivery_notice ? (
            <Notice variant="info" autoReveal={false}>
              {notice.mail_delivery_notice}
            </Notice>
          ) : null}
          <div>
            <label htmlFor="forgot-login">
              帳號名稱或 Email <RequiredMark />
            </label>
            <input
              id="forgot-login"
              name="username"
              type="text"
              autoComplete="username"
              required
              aria-required="true"
              value={login}
              onChange={(event) => setLogin(event.target.value)}
            />
          </div>
          {error !== null ? (
            <FormError focusRequest={attempt} tabIndex={-1}>
              {error}
            </FormError>
          ) : null}
          <FormSubmitButton className="btn-primary">
            寄出重設信
          </FormSubmitButton>
        </Form>
      )}
      <div className="auth-help">
        <p>
          <strong>收不到信？</strong>
          請先確認垃圾郵件匣；帳號 Email
          未驗證或登記有誤時不會收到信，請聯絡貴公司的系統管理員。
        </p>
        <Link className="btn btn-text" to={ROUTES.login.path}>
          回登入頁
        </Link>
      </div>
    </AuthLayout>
  )
}
