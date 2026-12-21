// 設定頁的「變更密碼」寄信確認版本（#1211、AUT-R59）。
//
// dry-run／on 的一般帳號：先輸入目前密碼，系統寄確認連結到已驗證的信
// 箱；點連結後才設定新密碼並生效。此時畫面不接收新密碼，也不會改動
// 任何登入狀態。信箱尚未驗證時先引導驗證。

import { useRef, useState, type FormEvent } from 'react'

import { Button, FormField, FormGroup, Input } from '../components'
import { Notice } from '../ui/Notice'
import { useFreshAccount } from './useFreshAccount'
import {
  mailFlowErrorMessage,
  requestPasswordChange,
  type DeliveryNotice,
} from './mailFlowApi'

export default function MailPasswordChange() {
  const user = useFreshAccount()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<DeliveryNotice | null>(null)
  const [error, setError] = useState('')
  const inFlight = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setResult(null)
    try {
      setResult(await requestPasswordChange(password))
      setPassword('')
    } catch (caught) {
      setError(
        mailFlowErrorMessage(
          caught,
          {
            'auth.current_password_incorrect':
              '目前密碼錯誤。請確認目前密碼後再試一次。',
            'auth.email_unverified':
              '登入信箱尚未驗證。請先在上方「登入信箱」寄驗證信並完成驗證，再變更密碼。',
          },
          '無法寄出確認信，請稍後再試，或聯絡貴公司的系統管理員。',
        ),
      )
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <FormGroup
        title="變更密碼"
        description="為了安全，變更密碼要先確認你的信箱：輸入目前密碼後，系統會寄確認連結，點連結才設定新密碼。"
      >
        {!user.email_verified ? (
          <Notice variant="info" autoReveal={false}>
            登入信箱尚未驗證，請先在上方「登入信箱」完成驗證，才能變更密碼。
          </Notice>
        ) : null}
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
          寄出確認連結
        </Button>
        {result ? (
          <Notice variant="info">
            {result.delivery === 'simulated'
              ? '此環境不會寄出實際郵件，所以不會收到確認連結；密碼不會變更。'
              : `已寄確認連結到 ${user.email}（15 分鐘內有效）。請在這個瀏覽器開啟連結，設定新密碼後才會生效。`}
          </Notice>
        ) : null}
        {error ? <Notice variant="error">{error}</Notice> : null}
      </FormGroup>
    </form>
  )
}
