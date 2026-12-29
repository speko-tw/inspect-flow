import { HttpTimeoutError } from '../http'
// 設定頁的「登入信箱」區塊（#1210、AUT-R60、AUT-R61）。
//
// 顯示目前信箱與驗證狀態、一鍵寄驗證信，以及變更信箱的入口：輸入新信箱
// 與目前密碼後，系統寄確認連結到新信箱、寄通知到舊信箱；確認前登入與
// 重設仍用舊信箱。dry-run 一進頁就說明「此環境不會寄出實際郵件」，操作
// 結果也只顯示模擬，不說已寄出。

import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Badge, Button, FormField, Input } from '../components'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import {
  mailFlowErrorMessage,
  requestEmailChange,
  requestEmailVerification,
  type DeliveryNotice,
} from './mailFlowApi'
import { CURRENT_PASSWORD_INCORRECT_MESSAGE } from './mailMessages'
import { useFreshAccount } from './useFreshAccount'

/** 依伺服器回應決定措辭：模擬時絕不說已寄出。 */
export function deliveryText(
  notice: DeliveryNotice,
  sent: string,
  simulated = '此環境不會寄出實際郵件，所以不會收到信。',
): string {
  return notice.delivery === 'simulated' ? simulated : sent
}

const EMAIL_ID = 'account-email-new'
const PASSWORD_ID = 'account-email-password'

const ignoreDirtyChange = () => undefined

export default function AccountEmailSection({
  simulated = false,
  onDirtyChange = ignoreDirtyChange,
}: {
  /** 公開 profile 的 dry-run 旗標：一進頁就說明，不等操作後才知道。 */
  simulated?: boolean
  onDirtyChange?: (dirty: boolean) => void
}) {
  const user = useFreshAccount()
  const [verifyMessage, setVerifyMessage] = useState('')
  const [verifyFailed, setVerifyFailed] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [queuedEmail, setQueuedEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{
    email?: string
    password?: string
    form?: string
  }>({})
  const [attempt, setAttempt] = useState(0)
  const [changeMessage, setChangeMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [changeExpanded, setChangeExpanded] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const returnToTrigger = useRef(false)
  const inFlight = useRef(false)
  useEffect(() => {
    onDirtyChange(Boolean(password || newEmail.trim()))
  }, [password, newEmail, onDirtyChange])

  useEffect(() => {
    if (changeExpanded) {
      document.getElementById(EMAIL_ID)?.focus()
    } else if (returnToTrigger.current) {
      triggerRef.current?.focus()
      returnToTrigger.current = false
    }
  }, [changeExpanded])

  useEffect(() => {
    if (!attempt) return
    const id = errors.email ? EMAIL_ID : errors.password ? PASSWORD_ID : null
    if (id) document.getElementById(id)?.focus()
    // 只在每次送出後移動焦點，修正輸入時不搶焦點。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  async function guarded(action: () => Promise<void>) {
    if (inFlight.current || uncertain) return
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
        if (error instanceof HttpTimeoutError) setUncertain(true)
        setVerifyFailed(true)
        setVerifyMessage(
          mailFlowErrorMessage(error, {}, '驗證信無法寄出，請稍後再試。'),
        )
      }
    })
  }

  function closeChangeForm() {
    setConfirmDiscard(false)
    returnToTrigger.current = true
    setChangeExpanded(false)
  }

  function requestCloseChangeForm() {
    if (busy) return
    if (uncertain) {
      setPassword('')
      setNewEmail('')
      setErrors({})
      closeChangeForm()
      return
    }
    if (password || newEmail.trim()) {
      setConfirmDiscard(true)
      return
    }
    closeChangeForm()
  }

  function discardChangeDraft() {
    setNewEmail('')
    setPassword('')
    setErrors({})
    closeChangeForm()
  }

  async function submitChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || uncertain) return
    setChangeMessage('')
    const next: typeof errors = {}
    if (newEmail.trim() === '') next.email = '請輸入新信箱。'
    if (password === '') next.password = '請輸入目前密碼。'
    if (next.email || next.password) {
      setErrors(next)
      setAttempt((count) => count + 1)
      return
    }
    setErrors({})
    const attemptedEmail = newEmail.trim()
    await guarded(async () => {
      try {
        const notice = await requestEmailChange(password, attemptedEmail)
        setPassword('')
        setNewEmail('')
        setErrors({})
        if (notice.delivery === 'queued') setQueuedEmail(attemptedEmail)
        setChangeMessage(
          deliveryText(
            notice,
            '已寄確認連結到新信箱，並通知舊信箱。請在 15 分鐘內登入、' +
              '開啟新信箱的連結並輸入目前密碼；確認前仍用舊信箱登入。',
            '此環境不會寄出實際郵件，所以不會收到確認信；信箱不會變更。',
          ),
        )
        closeChangeForm()
      } catch (error) {
        const message = mailFlowErrorMessage(
          error,
          {
            'auth.current_password_incorrect':
              CURRENT_PASSWORD_INCORRECT_MESSAGE,
            'mail.address_invalid': '請輸入有效的 Email。',
          },
          '無法送出變更申請，請確認新信箱與目前密碼後再試。',
        )
        const code = (error as { code?: string } | null)?.code
        if (error instanceof HttpTimeoutError) {
          setUncertain(true)
          setPassword('')
          setNewEmail('')
          setErrors({})
          setChangeMessage(`${message} 新信箱：${attemptedEmail}`)
          closeChangeForm()
          return
        }
        // UDS-R32：能對應到欄位的錯誤綁在欄位上，其餘顯示在表單。
        setErrors(
          code === 'auth.current_password_incorrect'
            ? { password: message }
            : code === 'mail.address_invalid'
              ? { email: message }
              : { form: message },
        )
        setAttempt((count) => count + 1)
      }
    })
  }

  return (
    <section
      aria-labelledby="account-email-heading"
      className="personal-settings-email-section"
    >
      <h2 id="account-email-heading">登入信箱</h2>
      <p className="personal-settings-email-lead">
        登入、重設密碼與安全通知都會用這個信箱。
      </p>
      <div className="personal-settings-email-summary">
        <p>
          目前信箱：<strong>{user.email}</strong>
        </p>
        <Badge variant={user.email_verified ? 'success' : 'warning'}>
          {user.email_verified ? '已驗證' : '尚未驗證'}
        </Badge>
      </div>
      {!user.email_verified ? (
        <p className="personal-settings-email-hint">
          未驗證的信箱收不到重設密碼等安全通知。按下「寄驗證信」後，到信箱點連結即可完成驗證。
        </p>
      ) : null}
      {simulated ? (
        <Notice variant="info" autoReveal={false}>
          {'此環境不會寄出實際郵件：下面的操作只會記錄模擬結果，不會收到信，'}
          {'信箱也不會真的變更。需要處理請找系統管理員。'}
        </Notice>
      ) : null}
      <div className="personal-settings-actions">
        {!user.email_verified ? (
          <Button
            type="button"
            variant={changeExpanded ? 'secondary' : 'primary'}
            loading={busy}
            disabled={uncertain}
            onClick={sendVerification}
          >
            寄驗證信
          </Button>
        ) : null}
        {!changeExpanded ? (
          <Button
            ref={triggerRef}
            type="button"
            variant={user.email_verified ? 'primary' : 'secondary'}
            className="personal-settings-email-trigger"
            onClick={() => {
              setErrors({})
              setPassword('')
              setNewEmail('')
              setChangeExpanded(true)
            }}
          >
            變更登入信箱
          </Button>
        ) : null}
      </div>
      {verifyMessage ? (
        <Notice
          variant={uncertain ? 'warning' : verifyFailed ? 'error' : 'info'}
        >
          {verifyMessage}
        </Notice>
      ) : null}
      {queuedEmail || user.pending_email ? (
        <Notice variant="info" autoReveal={false}>
          待確認的新信箱：{queuedEmail || user.pending_email}
          。請到新信箱開啟確認連結並輸入目前密碼；確認前仍用目前信箱登入。
        </Notice>
      ) : null}
      {changeMessage ? (
        <Notice variant={uncertain ? 'warning' : 'info'}>
          {changeMessage}
        </Notice>
      ) : null}
      {changeExpanded ? (
        <form
          className="personal-settings-email-form"
          noValidate
          onSubmit={(event) => void submitChange(event)}
        >
          <section
            aria-labelledby="account-email-change-heading"
            className="personal-settings-email-change"
          >
            <h3
              className="personal-settings-email-change__title"
              id="account-email-change-heading"
            >
              變更登入信箱
            </h3>
            <p className="personal-settings-email-change__lead">
              新信箱要點連結確認後才會生效。
            </p>
            <FormField
              label="新信箱"
              id={EMAIL_ID}
              required
              error={errors.email}
            >
              {(control) => (
                <Input
                  {...control}
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  value={newEmail}
                  disabled={busy}
                  onChange={(event) => {
                    setNewEmail(event.target.value)
                    if (errors.email && event.target.value.trim() !== '') {
                      setErrors((current) => ({
                        ...current,
                        email: undefined,
                      }))
                    }
                  }}
                />
              )}
            </FormField>
            <FormField
              label="目前密碼"
              id={PASSWORD_ID}
              required
              error={errors.password}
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
                    if (errors.password && event.target.value !== '') {
                      setErrors((current) => ({
                        ...current,
                        password: undefined,
                      }))
                    }
                  }}
                />
              )}
            </FormField>
            <div className="personal-settings-email-form__actions">
              <Button
                type="button"
                aria-label="取消變更信箱"
                disabled={busy}
                onClick={requestCloseChangeForm}
              >
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={busy}
                disabled={uncertain}
              >
                寄出確認信
              </Button>
            </div>
            {errors.form ? (
              <Notice variant={uncertain ? 'warning' : 'error'}>
                {errors.form}
              </Notice>
            ) : null}
          </section>
        </form>
      ) : null}
      {confirmDiscard ? (
        <ConfirmBox
          variant="danger"
          title="捨棄未儲存的信箱變更？"
          cancelLabel="繼續編輯"
          confirmLabel="捨棄變更"
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={discardChangeDraft}
        >
          <p>尚未送出的新信箱或目前密碼會被清除。</p>
        </ConfirmBox>
      ) : null}
    </section>
  )
}
