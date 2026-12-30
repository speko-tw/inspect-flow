import { useRef, useState, type FormEvent } from 'react'

import { useCurrentUser } from './useCurrentUser'
import { Button, FormField, Input } from '../components'
import { SettingsFields } from './SettingsSection'
import { HttpTimeoutError, httpErrorMessage, request } from '../http'
import {
  UNCERTAIN_MAIL_MESSAGE,
  SETTINGS_WRITE_TIMEOUT_MS,
} from './settingsWrite'
import { Notice } from '../ui/Notice'

/** PDP-R42／KD-44：Admin 指定收件者，排程不冒稱已送達。 */
export default function MailTestSection() {
  const { user } = useCurrentUser()
  const [recipient, setRecipient] = useState(user.email ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const inFlight = useRef(false)
  if (!user.is_admin) return null

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || uncertain) return
    inFlight.current = true
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      await request(
        '/admin/mail/test',
        {
          method: 'POST',
          body: JSON.stringify({ recipient: recipient.trim() }),
        },
        undefined,
        { timeoutMs: SETTINGS_WRITE_TIMEOUT_MS },
      )
      setMessage(
        '測試信已排程。模擬模式不會真寄；' +
          '未收到時請聯絡部署人員檢查寄送紀錄。',
      )
    } catch (error) {
      if (error instanceof HttpTimeoutError) {
        setUncertain(true)
        setMessage(UNCERTAIN_MAIL_MESSAGE)
        return
      }
      setFailed(true)
      setMessage(
        httpErrorMessage(error, {
          fallback: '測試信無法排程，請確認收件地址後再試。',
          codes: {
            'mail.rate_limited': '測試信請稍後再試。',
            'mail.disabled': '郵件功能尚未啟用，請聯絡部署人員。',
            'mail.address_invalid': '請輸入有效的單一收件地址。',
          },
        }),
      )
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return (
    <form onSubmit={(event) => void send(event)}>
      <SettingsFields
        title="測試設定"
        description="僅系統管理員可用，請輸入測試信的收件地址。"
      >
        <FormField label="收件地址" required>
          {(control) => (
            <Input
              {...control}
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={recipient}
              disabled={busy}
              onChange={(event) => setRecipient(event.target.value)}
            />
          )}
        </FormField>
        <Button
          className="personal-settings-action-button"
          type="submit"
          variant="primary"
          loading={busy}
          disabled={uncertain}
        >
          寄測試信
        </Button>
        {message && (
          <Notice variant={uncertain ? 'warning' : failed ? 'error' : 'info'}>
            {message}
          </Notice>
        )}
      </SettingsFields>
    </form>
  )
}
