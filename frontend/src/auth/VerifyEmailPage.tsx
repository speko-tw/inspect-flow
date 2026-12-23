// 驗證信箱頁（#1210、AUT-R61）：信中連結開啟的公開頁。
//
// 開頁不送出任何請求；使用者按「確認這是我的信箱」才完成驗證。
// 驗證只設定信箱已驗證，不會改密碼，也不會讓人登入。

import { useMemo, useState } from 'react'
import { Link } from 'react-router'

import { Notice } from '../ui/Notice'
import { ROUTES } from '../routes'
import { outageErrorMessage } from '../http'
import AuthHelpLink from './AuthHelpLink'
import AuthLayout from './AuthLayout'
import { ApiError } from './api'
import { confirmEmailVerification } from './mailFlowApi'
import { captureFragmentToken, discardHeldToken } from './mailToken'
import { INVALID_VERIFY_LINK_MESSAGE } from './mailMessages'
import './AuthSupport.css'

export default function VerifyEmailPage() {
  const token = useMemo(() => captureFragmentToken('verify_email'), [])
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'invalid'>(
    'idle',
  )
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setState('busy')
    setError(null)
    try {
      await confirmEmailVerification(token ?? '')
      discardHeldToken()
      setState('done')
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.code === 'auth.invalid_mail_token'
      ) {
        discardHeldToken()
        setState('invalid')
        return
      }
      setError(
        outageErrorMessage(caught) ?? '驗證失敗。請稍後再試，或重新申請連結。',
      )
      setState('idle')
    }
  }

  const invalid = token === null || state === 'invalid'
  return (
    <AuthLayout title="驗證信箱">
      {invalid ? (
        <>
          <Notice variant="error" autoReveal={false}>
            {INVALID_VERIFY_LINK_MESSAGE}
          </Notice>
          <Link className="btn btn-primary" to={ROUTES.settings.path}>
            前往設定重新寄送驗證信
          </Link>
        </>
      ) : state === 'done' ? (
        <>
          <Notice autoReveal={false}>
            信箱已驗證。這不會改變你的密碼或權限。
          </Notice>
          <Link className="btn btn-primary" to="/">
            回首頁
          </Link>
        </>
      ) : (
        <>
          <p className="lead">
            請確認這個信箱是你帳號使用的信箱。驗證後，系統才能把重設密碼等安全通知寄給你。
          </p>
          {error ? (
            <Notice variant="error" autoReveal={false}>
              {error}
            </Notice>
          ) : null}
          <button
            className="btn btn-primary"
            type="button"
            disabled={state === 'busy'}
            onClick={confirm}
          >
            確認這是我的信箱
          </button>
        </>
      )}
      {state === 'done' ? null : (
        <Link className="btn btn-text" to={ROUTES.login.path}>
          前往登入頁
        </Link>
      )}
      <AuthHelpLink from={ROUTES.verifyEmail.path} />
    </AuthLayout>
  )
}
