// 系統管理員強制更正 Email（ADM-R88、AUT-R60）。
//
// 一般修改 Email（人員管理者或管理員）在郵件啟用時要由本人確認；只有
// 信箱確實登記錯誤、本人也收不到確認信時，才由系統管理員用這個入口
// 直接更正。結果會讓對方所有登入失效、新信箱需重新驗證，並通知新舊
// 信箱，所以先講後果再按確認。
//
// 這個面板放在「儲存人員資料」表單外面：輸入框按 Enter 不會送出外層
// 表單，也不會直接觸發強制更正。失敗時錯誤顯示在面板內並保留輸入。

import { useId, useRef, useState } from 'react'

import { FieldError } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { managementErrorMessage, type User } from './api'

export function EmailOverridePanel({
  user,
  busy,
  onOverride,
}: {
  user: User
  busy: boolean
  /** 失敗時拋出錯誤，由面板顯示；成功時 resolve。 */
  onOverride: (email: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const inFlight = useRef(false)
  const inputId = useId()
  const errorId = useId()
  if (user.is_system || user.id === '') return null

  async function confirm() {
    if (inFlight.current) return
    inFlight.current = true
    setError('')
    setDone('')
    const target = email.trim()
    try {
      await onOverride(target)
      setDone(
        `已把 Email 更正為 ${target}。對方所有裝置已登出，` +
          '新信箱需重新驗證，新舊信箱都已收到通知。',
      )
      setOpen(false)
      setEmail('')
    } catch (caught) {
      setError(managementErrorMessage(caught))
    } finally {
      inFlight.current = false
    }
  }

  return (
    <section aria-label="強制更正 Email">
      <p>
        Email 狀態：
        {user.email_verified_at ? '已驗證' : '尚未驗證'}
      </p>
      {done ? <Notice variant="success">{done}</Notice> : null}
      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true)
            setDone('')
          }}
        >
          強制更正 Email
        </button>
      ) : (
        <>
          <p>
            只在信箱登記錯誤、本人收不到確認信時使用。更正後新信箱需重新驗證，
            對方所有裝置會登出，新舊信箱都會收到通知。
          </p>
          <label htmlFor={inputId}>更正後的 Email</label>
          <input
            id={inputId}
            type="email"
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            onKeyDown={(event) => {
              // Enter 不得送出任何表單，強制更正只能明確按鈕觸發。
              if (event.key === 'Enter') event.preventDefault()
            }}
          />
          <FieldError id={errorId}>{error}</FieldError>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setError('')
            }}
          >
            取消
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || email.trim() === ''}
            onClick={() => void confirm()}
          >
            確認更正
          </button>
        </>
      )}
    </section>
  )
}
