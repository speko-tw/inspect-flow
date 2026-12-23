// 登入後的「請驗證信箱」橫幅（#1210、AUT-R61、AUT-R64）。
//
// 只在後端判定要提示時出現（郵件啟用、一般本地帳號、信箱未驗證、
// 不在臨時密碼狀態；內建 admin 不提示），所以改完臨時密碼後下一個
// 落點頁就會看到。橫幅不擋任何操作：可一鍵寄驗證信、到「設定」看細節，
// 或本次登入先不再顯示。個人設定頁自己有完整區塊，不重複顯示。

import { useState } from 'react'
import { Link, useLocation } from 'react-router'

import {
  mailFlowErrorMessage,
  requestEmailVerification,
} from '../auth/mailFlowApi'
import { ROUTES } from '../routes'
import { Notice } from '../ui/Notice'

const DISMISS_KEY = 'inspectflow.emailVerifyBannerDismissed'

function dismissedBefore(userId: string | undefined): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === (userId ?? '')
  } catch {
    return false
  }
}

export default function EmailVerificationBanner({
  userId,
  prompt,
}: {
  userId?: string
  prompt?: boolean
}) {
  const location = useLocation()
  const [dismissed, setDismissed] = useState(() => dismissedBefore(userId))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (!prompt || dismissed || location.pathname === ROUTES.settings.path) {
    return null
  }

  async function send() {
    if (busy) return
    setBusy(true)
    try {
      const notice = await requestEmailVerification()
      setMessage(
        notice.delivery === 'simulated'
          ? '此環境不會寄出實際郵件，所以不會收到驗證信。'
          : '已寄出驗證信，請到信箱點連結（15 分鐘內有效）。',
      )
    } catch (error) {
      setMessage(
        mailFlowErrorMessage(error, {}, '驗證信無法寄出，請稍後再試。'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Notice
      variant="info"
      autoReveal={false}
      className="app-header-error email-verification-banner"
    >
      <strong>請驗證你的登入信箱。</strong>
      未驗證的信箱收不到重設密碼等安全通知。{' '}
      <button disabled={busy} onClick={() => void send()} type="button">
        寄驗證信
      </button>{' '}
      <Link to={ROUTES.settings.path}>到設定查看</Link>{' '}
      <button
        onClick={() => {
          try {
            window.sessionStorage.setItem(DISMISS_KEY, userId ?? '')
          } catch {
            // 無法記住時，這次頁面內仍然隱藏。
          }
          setDismissed(true)
        }}
        type="button"
      >
        稍後再說
      </button>
      {/* Notice 本身就是 live region；結果文字在其內更新即會被朗讀。 */}
      {message ? <span> {message}</span> : null}
    </Notice>
  )
}
