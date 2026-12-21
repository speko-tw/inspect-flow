// 設定頁的「登入信箱」區塊（#1210、AUT-R60、AUT-R61）。
//
// 顯示目前信箱與驗證狀態、一鍵寄驗證信，以及變更信箱的入口：輸入新信箱
// 與目前密碼後，系統寄確認連結到新信箱、寄通知到舊信箱；確認前登入與
// 重設仍用舊信箱。dry-run 時只顯示「此環境不會寄出實際郵件」，不說已寄出。

import { useRef, useState, type FormEvent } from 'react'

import { Button, FormField, FormGroup, Input } from '../components'
import { Notice } from '../ui/Notice'
import { useFreshAccount } from './useFreshAccount'
import {
  mailFlowErrorMessage,
  requestEmailChange,
  requestEmailVerification,
  type DeliveryNotice,
} from './mailFlowApi'

/** 依伺服器回應決定措辭：模擬時絕不說已寄出。 */
export function deliveryText(
  notice: DeliveryNotice,
  sent: string,
  simulated = '此環境不會寄出實際郵件，所以不會收到信。',
): string {
  return notice.delivery === 'simulated' ? simulated : sent
}

export default function AccountEmailSection() {
  const user = useFreshAccount()
  const [verifyMessage, setVerifyMessage] = useState('')
  const [verifyFailed, setVerifyFailed] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [password, setPassword] = useState('')
  const [changeMessage, setChangeMessage] = useState('')
  const [changeFailed, setChangeFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  async function guarded(action: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  async function sendVerification() {
    setVerifyMessage('')
    setVerifyFailed(false)
    await guarded(async () => {
      try {
        const notice = await requestEmailVerification()
        setVerifyMessage(
          deliveryText(
            notice,
            '已寄出驗證信，請到信箱點連結（15 分鐘內有效）。',
          ),
        )
      } catch (error) {
        setVerifyFailed(true)
        setVerifyMessage(
          mailFlowErrorMessage(error, {}, '驗證信無法寄出，請稍後再試。'),
        )
      }
    })
  }

  async function submitChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChangeMessage('')
    setChangeFailed(false)
    await guarded(async () => {
      try {
        const notice = await requestEmailChange(password, newEmail.trim())
        setPassword('')
        setChangeMessage(
          deliveryText(
            notice,
            '已寄確認連結到新信箱，並通知舊信箱。請在 15 分鐘內登入、' +
              '開啟新信箱的連結並輸入目前密碼；確認前仍用舊信箱登入。',
            '此環境不會寄出實際郵件，所以不會收到確認信；信箱不會變更。',
          ),
        )
      } catch (error) {
        setChangeFailed(true)
        setChangeMessage(
          mailFlowErrorMessage(
            error,
            {
              'auth.current_password_incorrect':
                '目前密碼錯誤。請確認後再試一次。',
              'mail.address_invalid': '請輸入有效的 Email。',
            },
            '無法送出變更申請，請確認新信箱與目前密碼後再試。',
          ),
        )
      }
    })
  }

  return (
    <section aria-labelledby="account-email-title">
      <FormGroup
        title="登入信箱"
        description="登入、重設密碼與安全通知都會用這個信箱。"
      >
        <p id="account-email-title">
          目前信箱：<strong>{user.email}</strong>（
          {user.email_verified ? '已驗證' : '尚未驗證'}）
        </p>
        {!user.email_verified ? (
          <>
            <p>
              未驗證的信箱收不到重設密碼等安全通知。按下按鈕後，到信箱點連結即可完成驗證。
            </p>
            <Button type="button" loading={busy} onClick={sendVerification}>
              寄驗證信
            </Button>
            {verifyMessage ? (
              <Notice variant={verifyFailed ? 'error' : 'info'}>
                {verifyMessage}
              </Notice>
            ) : null}
          </>
        ) : null}
        {user.pending_email ? (
          <Notice variant="info" autoReveal={false}>
            待確認的新信箱：{user.pending_email}
            。請到新信箱開啟確認連結並輸入目前密碼；確認前仍用目前信箱登入。
          </Notice>
        ) : null}
      </FormGroup>
      <form onSubmit={(event) => void submitChange(event)}>
        <FormGroup
          title="變更登入信箱"
          description="新信箱要點連結確認後才會生效。"
        >
          <FormField label="新信箱" required>
            {(control) => (
              <Input
                {...control}
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                value={newEmail}
                disabled={busy}
                onChange={(event) => setNewEmail(event.target.value)}
              />
            )}
          </FormField>
          <FormField label="目前密碼" required>
            {(control) => (
              <Input
                {...control}
                type="password"
                required
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}
          </FormField>
          <Button type="submit" loading={busy}>
            寄出確認信
          </Button>
          {changeMessage ? (
            <Notice variant={changeFailed ? 'error' : 'info'}>
              {changeMessage}
            </Notice>
          ) : null}
        </FormGroup>
      </form>
    </section>
  )
}
