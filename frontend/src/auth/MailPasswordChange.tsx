import { HttpTimeoutError } from '../http'
// 設定頁的「變更密碼」寄信確認版本（#1211、AUT-R59）。
//
// dry-run／on 的一般帳號：先輸入目前密碼，系統寄確認連結到已驗證的信
// 箱；點連結後才設定新密碼並生效。此時畫面不接收新密碼，也不會改動
// 任何登入狀態。信箱尚未驗證時先引導驗證；dry-run 一進頁就說明不會寄信，
// 並引導找管理員重設臨時密碼。

import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Button, FormField, Input } from '../components'
import { SettingsFields } from './SettingsSection'
import { Notice } from '../ui/Notice'
import {
  mailFlowErrorMessage,
  requestPasswordChange,
  type DeliveryNotice,
} from './mailFlowApi'
import { CURRENT_PASSWORD_INCORRECT_MESSAGE } from './mailMessages'
import { useFreshAccount } from './useFreshAccount'

const PASSWORD_ID = 'mail-password-current'

const ignoreDirtyChange = () => undefined

export default function MailPasswordChange({
  simulated = false,
  onDirtyChange = ignoreDirtyChange,
}: {
  simulated?: boolean
  onDirtyChange?: (dirty: boolean) => void
}) {
  const user = useFreshAccount()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [result, setResult] = useState<DeliveryNotice | null>(null)
  const [fieldError, setFieldError] = useState('')
  const [formError, setFormError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const inFlight = useRef(false)
  useEffect(() => {
    onDirtyChange(Boolean(password))
  }, [password, onDirtyChange])

  useEffect(() => {
    if (attempt && fieldError) document.getElementById(PASSWORD_ID)?.focus()
    // 只在每次送出後移動焦點，修正輸入時不搶焦點。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || uncertain) return
    setResult(null)
    setFormError('')
    if (password === '') {
      setFieldError('請輸入目前密碼。')
      setAttempt((count) => count + 1)
      return
    }
    setFieldError('')
    inFlight.current = true
    setBusy(true)
    try {
      setResult(await requestPasswordChange(password))
      setPassword('')
    } catch (caught) {
      if (caught instanceof HttpTimeoutError) setUncertain(true)
      const code = (caught as { code?: string } | null)?.code
      const message = mailFlowErrorMessage(
        caught,
        {
          'auth.current_password_incorrect':
            CURRENT_PASSWORD_INCORRECT_MESSAGE,
          'auth.email_unverified':
            '登入信箱尚未驗證。請先在上方「登入信箱」寄驗證信並完成驗證，再變更密碼。',
        },
        '無法寄出確認信，請稍後再試，或聯絡貴公司的系統管理員。',
      )
      if (code === 'auth.current_password_incorrect') setFieldError(message)
      else setFormError(message)
      setAttempt((count) => count + 1)
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <SettingsFields
        title="變更密碼"
        description="為了安全，變更密碼要先確認你的信箱：輸入目前密碼後，系統會寄確認連結，點連結才設定新密碼。"
      >
        {simulated ? (
          <Notice variant="info" autoReveal={false}>
            此環境不會寄信，密碼不會因為這個操作而變更。需要新密碼請找系統管理員重設臨時密碼。
          </Notice>
        ) : !user.email_verified ? (
          <Notice variant="info" autoReveal={false}>
            登入信箱尚未驗證，請先在上方「登入信箱」完成驗證，才能變更密碼。
          </Notice>
        ) : null}
        <FormField
          label="目前密碼"
          id={PASSWORD_ID}
          required
          error={fieldError || undefined}
        >
          {(control) => (
            <Input
              {...control}
              type="password"
              required
              autoComplete="current-password"
              value={password}
              disabled={busy}
              onChange={(event) => {
                setPassword(event.target.value)
                if (fieldError && event.target.value !== '') setFieldError('')
              }}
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
          寄出確認連結
        </Button>
        {result ? (
          <Notice variant="info">
            {result.delivery === 'simulated'
              ? '此環境不會寄出實際郵件，所以不會收到確認連結；密碼不會變更。'
              : `已寄確認連結到 ${user.email}（15 分鐘內有效）。請在這個瀏覽器開啟連結，設定新密碼後才會生效。`}
          </Notice>
        ) : null}
        {formError ? (
          <Notice variant={uncertain ? 'warning' : 'error'}>
            {formError}
          </Notice>
        ) : null}
      </SettingsFields>
    </form>
  )
}
