// 系統管理員強制更正 Email（ADM-R88、AUT-R60）。
//
// 一般修改 Email（人員管理者或管理員）在郵件啟用時要由本人確認；只有
// 信箱確實登記錯誤、本人也收不到確認信時，才由系統管理員用這個入口
// 直接更正。結果會讓對方所有登入失效、新信箱需重新驗證，並通知新舊
// 信箱，所以先講後果再按確認。

import { useState } from 'react'

import { Notice } from '../ui/Notice'
import type { User } from './api'

export function EmailOverridePanel({
  user,
  busy,
  onOverride,
}: {
  user: User
  busy: boolean
  onOverride: (email: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  if (user.is_system || user.id === '') return null
  return (
    <section aria-label="強制更正 Email">
      {user.pending_email ? (
        <Notice variant="info" autoReveal={false}>
          {`待本人確認的新信箱：${user.pending_email}。`}
        </Notice>
      ) : null}
      <p>
        Email 狀態：
        {user.email_verified_at ? '已驗證' : '尚未驗證'}
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)}>
          強制更正 Email
        </button>
      ) : (
        <>
          <p>
            只在信箱登記錯誤、本人收不到確認信時使用。更正後新信箱需重新驗證，
            對方所有裝置會登出，新舊信箱都會收到通知。
          </p>
          <label htmlFor="user-email-override">更正後的 Email</label>
          <input
            id="user-email-override"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="button" onClick={() => setOpen(false)}>
            取消
          </button>
          <button
            type="button"
            className="btn-danger"
            disabled={busy || email.trim() === ''}
            onClick={() => {
              void onOverride(email.trim()).then(() => {
                setOpen(false)
                setEmail('')
              })
            }}
          >
            確認更正
          </button>
        </>
      )}
    </section>
  )
}
