// 登入頁（AUT-R29）。送出帳號名稱或 email 與密碼到登入 API；認證
// 失敗時顯示通用訊息，不透露是哪種原因（呼應後端 AUT-R06 的一
// 致回應）；伺服器忙碌時另提示稍後再試。
//
// 求助入口（SUP-R13）：密碼欄下方固定有「需要協助？」；登入失敗時
// 依狀態碼分流——401 是帳號面的問題，連到使用單位的聯絡窗口；503
// 與網路錯誤等非 401 是系統面的問題，連到回報給開發商。

import { useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { ApiError, login } from './api'
import AuthLayout from './AuthLayout'
import { useDeploymentProfile } from '../deployment/useDeploymentProfile'
import { Notice } from '../ui/Notice'
import { outageErrorMessage } from '../http'
import { RequiredMark } from '../ui/Form'
import { loginTarget } from './landing'
import { previousSession } from './sessionMemory'
import { FieldError, Form, FormError, FormSubmitButton } from '../ui/Form'
import { ROUTES } from '../routes'
import './AuthSupport.css'

const GENERIC_ERROR_MESSAGE = '帳號或密碼錯誤，請再試一次。'
const BUSY_ERROR_MESSAGE = '伺服器暫時忙碌，請稍後再試。'
const NETWORK_ERROR_MESSAGE = '無法連線到伺服器，請確認網路後再試。'

/** 錯誤框內附的求助連結：帳號面問題找窗口，系統面問題回報開發商。 */
type ErrorHelp = 'contact' | 'report'

interface RedirectState {
  from?: unknown
  /** 重設密碼成功後帶回登入頁的提示。 */
  notice?: unknown
}

export default function LoginPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<
    'account' | 'password' | 'form' | null
  >(null)
  const [errorHelp, setErrorHelp] = useState<ErrorHelp | null>(null)
  const [errorAttempt, setErrorAttempt] = useState(0)
  // SUP-R13、AUT-R64：只看公開旗標；載入中、失敗或逾時都視為 off，
  // 維持「請聯絡貴公司的系統管理員」，登入照常可用。
  const { state: profileState } = useDeploymentProfile()
  const resetEnabled =
    profileState.status === 'ready' &&
    profileState.profile.auth.password_reset_enabled
  const deliveryNotice =
    profileState.status === 'ready'
      ? profileState.profile.auth.mail_delivery_notice
      : null
  const arrivalNotice = (location.state as RedirectState | null)?.notice
  const accountInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setErrorField(null)
    setErrorHelp(null)

    if (account.trim() === '') {
      setError('請輸入帳號名稱或 Email。')
      setErrorField('account')
      setErrorAttempt((attempt) => attempt + 1)
      return
    }
    if (password === '') {
      setError('請輸入密碼。')
      setErrorField('password')
      setErrorAttempt((attempt) => attempt + 1)
      return
    }

    try {
      const user = await login(account, password)

      const state = location.state as RedirectState | null
      navigate(await loginTarget(user, state?.from, previousSession()), {
        replace: true,
      })
    } catch (caught) {
      // 401 的通用訊息不變（AUT-R06），不論實際原因都是同一句，連結
      // 也不帶帳號資訊。503 是伺服器暫時無法寫入、其他非 401 多半是
      // 連不上伺服器，都不應誤導成帳密錯誤。
      const status = caught instanceof ApiError ? caught.status : null
      // UDS-R40：代理維護（未登入）或上游中斷，不誤導成忙碌或網路問題。
      const outage = outageErrorMessage(caught)
      if (outage) {
        setError(outage)
      } else if (status === 401) {
        setError(GENERIC_ERROR_MESSAGE)
        setErrorHelp('contact')
      } else {
        setError(status === 503 ? BUSY_ERROR_MESSAGE : NETWORK_ERROR_MESSAGE)
        setErrorHelp('report')
      }
      setErrorField('form')
      setErrorAttempt((attempt) => attempt + 1)
    }
  }

  return (
    <AuthLayout
      title="登入"
      lead="請輸入帳號名稱或 Email 與密碼。"
      deploymentIdentity
      environmentBadge
    >
      {typeof arrivalNotice === 'string' ? (
        <Notice autoReveal={false}>{arrivalNotice}</Notice>
      ) : null}
      <Form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="login-account">
            帳號名稱或 Email <RequiredMark />
          </label>
          <input
            id="login-account"
            name="username"
            type="text"
            autoComplete="username"
            ref={accountInput}
            required
            aria-required="true"
            value={account}
            aria-invalid={errorField === 'account'}
            aria-describedby={
              errorField === 'account' ? 'login-account-error' : undefined
            }
            onChange={(event) => {
              setAccount(event.target.value)
              // UDS-R32：只重驗當欄，不清掉另一欄的錯誤。
              if (
                errorField === 'form' ||
                (errorField === 'account' && event.target.value.trim() !== '')
              ) {
                setError(null)
                setErrorField(null)
              }
            }}
          />
          {errorField === 'account' && error !== null ? (
            <FieldError
              focusRequest={errorAttempt}
              focusTarget={accountInput}
              id="login-account-error"
              tabIndex={-1}
            >
              {error}
            </FieldError>
          ) : null}
        </div>
        <div>
          <label htmlFor="login-password">
            密碼 <RequiredMark />
          </label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            ref={passwordInput}
            required
            aria-required="true"
            value={password}
            aria-invalid={errorField === 'password'}
            aria-describedby={
              errorField === 'password' ? 'login-password-error' : undefined
            }
            onChange={(event) => {
              setPassword(event.target.value)
              // UDS-R32：只重驗當欄，不清掉另一欄的錯誤。
              if (
                errorField === 'form' ||
                (errorField === 'password' && event.target.value !== '')
              ) {
                setError(null)
                setErrorField(null)
              }
            }}
          />
          {errorField === 'password' && error !== null ? (
            <FieldError
              focusRequest={errorAttempt}
              focusTarget={passwordInput}
              id="login-password-error"
              tabIndex={-1}
            >
              {error}
            </FieldError>
          ) : null}
        </div>
        <div className="auth-help">
          {resetEnabled ? (
            <p>
              <strong>忘記密碼？</strong>
              <Link to={ROUTES.forgotPassword.path}>用 Email 重設密碼</Link>
              。收不到信或無法登入，請聯絡貴公司的系統管理員。
              {deliveryNotice ? ` ${deliveryNotice}。` : ''}
            </p>
          ) : (
            <p>
              <strong>忘記密碼或無法登入？</strong>
              請聯絡貴公司的系統管理員。
            </p>
          )}
          <Link
            className="btn btn-text"
            state={{ from: ROUTES.login.path }}
            to={ROUTES.support.path}
          >
            需要協助？
          </Link>
        </div>
        {errorField === 'form' && error !== null ? (
          <FormError focusRequest={errorAttempt} tabIndex={-1}>
            {error}
            {errorHelp === 'contact' ? (
              <span className="auth-error-help">
                {'還是登入不了？可能是密碼不對、帳號被停用或暫時鎖定。' +
                  '請聯絡貴公司的系統管理員，'}
                <Link
                  state={{ from: ROUTES.login.path }}
                  to={{ hash: '#contact', pathname: ROUTES.support.path }}
                >
                  查看聯絡窗口
                </Link>
                。
              </span>
            ) : null}
            {errorHelp === 'report' ? (
              <span className="auth-error-help">
                如果一直出現這個訊息（這不是帳號或密碼的問題），
                <Link
                  state={{ from: ROUTES.login.path }}
                  to={{ hash: '#report', pathname: ROUTES.support.path }}
                >
                  回報給開發商
                </Link>
                。
              </span>
            ) : null}
          </FormError>
        ) : null}
        <FormSubmitButton className="btn-primary">登入</FormSubmitButton>
      </Form>
    </AuthLayout>
  )
}
