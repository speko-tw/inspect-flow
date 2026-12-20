import { useRef, useState } from 'react'

import { useCurrentUser } from '../auth/useCurrentUser'
import { Button, FormGroup } from '../components'
import { httpErrorMessage, request } from '../http'
import { useFeedbackReveal } from '../ui/useFeedbackReveal'

/** PDP-R42：只寄給本人，排程訊息放在按鈕附近且不冒稱已送達。 */
export default function MailTestSection() {
  const { user } = useCurrentUser()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const feedback = useRef<HTMLParagraphElement>(null)
  useFeedbackReveal({
    ref: feedback,
    variant: failed ? 'error' : 'info',
    autoReveal: !busy && !!message,
  })
  const inFlight = useRef(false)
  if (!user.is_admin) return null

  async function send() {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      await request('/admin/mail/test', { method: 'POST' })
      setMessage(
        '測試信已排程，收件者為你的帳號信箱。模擬模式不會真寄；' +
          '未收到時請聯絡部署人員檢查寄送紀錄。',
      )
    } catch (error) {
      setFailed(true)
      setMessage(
        httpErrorMessage(error, {
          fallback: '測試信無法排程，請先確認個人資料的信箱。',
          codes: {
            'mail.rate_limited': '測試信請稍後再試。',
            'mail.disabled': '郵件功能尚未啟用，請聯絡部署人員。',
            'mail.address_invalid': '請先在個人資料設定有效信箱。',
          },
        }),
      )
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return (
    <FormGroup
      title="郵件測試"
      description="僅系統管理員可用，寄到個人資料中的信箱。"
    >
      <Button type="button" loading={busy} onClick={() => void send()}>
        寄測試信
      </Button>
      {message && (
        <p
          ref={feedback}
          role={failed ? 'alert' : 'status'}
          tabIndex={failed ? -1 : undefined}
        >
          {message}
        </p>
      )}
    </FormGroup>
  )
}
