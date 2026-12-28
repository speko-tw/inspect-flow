// 待接受邀請的狀態與操作（AUT-R62、ADM-R88、ADM-AC89）。
//
// 建帳者看不到密碼或連結，只看到「邀請寄了沒、什麼時候、能不能用」。
// 寄不到或收不到時有三條出路：重寄（舊連結立即失效）、撤銷，或改用
// 一次性臨時密碼（AUT-R46 後備）。撤銷與改用臨時密碼會影響對方，先確認。

import { useState } from 'react'

import { Badge } from '../ui/Badge'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { formatTime } from './templates/suggestions/format'
import type { InvitationInfo, User } from './api'

const FAILURE_REASONS: Record<string, string> = {
  connection_failed: '連不上郵件伺服器',
  tls_unavailable: '郵件伺服器不支援加密連線',
  tls_failed: '加密連線失敗',
  sender_rejected: '郵件伺服器拒絕寄件者',
  recipient_rejected: '郵件伺服器拒絕這個收件信箱',
  data_rejected: '郵件伺服器拒絕這封信',
  message_invalid: '信件內容無法寄出',
  delivery_unknown: '無法確認有沒有寄出',
  ineligible: '寄送前人員狀態已變動，信沒有寄出',
  stale: '排隊太久，信沒有寄出',
  superseded: '已被新的邀請取代',
}

/** 狀態說明：一句話講清楚現在的狀況與下一步。 */
export function invitationSummary(invitation: InvitationInfo): string {
  const sentAt = formatTime(invitation.last_sent_at ?? null)
  switch (invitation.state) {
    case 'queued':
      return '邀請信已排入寄送，還沒寄出。稍後重新整理可看到結果。'
    case 'sent':
      return `邀請信已在 ${sentAt} 寄出，連結有效到 ${formatTime(invitation.expires_at ?? null)}。本人設定密碼後才能登入。收不到信時，可以重寄或改用臨時密碼。`
    case 'dry_run':
      return `這個環境只模擬寄信（${sentAt}），沒有真的寄出邀請信。請改用臨時密碼交給本人。`
    case 'failed': {
      if (invitation.failure_category === 'rate_limited') {
        return '人員已建立，邀請次數已達上限。請稍後再試，並重寄邀請。'
      }
      const reason =
        FAILURE_REASONS[invitation.failure_category ?? ''] ?? '原因不明'
      return `邀請信寄送失敗（${reason}）。可以重寄，或改用臨時密碼。`
    }
    case 'expired':
      return '邀請連結已過期或失效。可以重寄邀請，或改用臨時密碼。'
    case 'revoked':
      return '邀請已撤銷，舊連結不能再用。可以重新寄送邀請，或改用臨時密碼。'
  }
}

type Pending = 'revoke' | 'fallback' | null

export function InvitationPanel({
  user,
  busy,
  error,
  errorNeedsConfirmation = false,
  fallbackNeedsAdmin = false,
  onCheckStatus,
  onSend,
  onRevoke,
  onFallback,
}: {
  user: User
  busy: boolean
  error?: string | null
  errorNeedsConfirmation?: boolean
  /** 帳號已持有管理權而操作者不是系統管理員：隱藏改用臨時密碼。 */
  fallbackNeedsAdmin?: boolean
  onCheckStatus?: () => Promise<void>
  onSend: () => Promise<void>
  onRevoke: () => Promise<void>
  onFallback: () => Promise<void>
}) {
  const [pending, setPending] = useState<Pending>(null)
  if (user.account_activation !== 'pending_invitation') return null
  const invitation: InvitationInfo = user.invitation ?? { state: 'revoked' }
  const name = user.name_zh || user.username
  const revoked = invitation.state === 'revoked'
  return (
    <section
      aria-labelledby="person-invitation-heading"
      className="person-detail-card"
    >
      <div className="person-detail-card__heading">
        <div>
          <h2 id="person-invitation-heading">邀請</h2>
          <p>待接受邀請：{name} 還不能登入</p>
        </div>
      </div>
      <p>{invitationSummary(invitation)}</p>
      <p className="field-hint">
        你看不到本人的密碼或邀請連結；本人點信中連結自己設定密碼。
      </p>
      {error ? (
        <Notice variant="error" autoReveal={false}>
          <p>{error}</p>
          {errorNeedsConfirmation && onCheckStatus && (
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void onCheckStatus()}
              type="button"
            >
              重新確認帳號狀態
            </button>
          )}
        </Notice>
      ) : null}
      <div className="person-detail-heading__actions">
        <button
          className="btn btn-secondary"
          disabled={busy || errorNeedsConfirmation}
          onClick={() => void onSend()}
          type="button"
        >
          {revoked ? '重新寄送邀請' : '重寄邀請'}
        </button>
        <button
          className="btn btn-danger-outline"
          disabled={busy || revoked || errorNeedsConfirmation}
          onClick={() => setPending('revoke')}
          type="button"
        >
          撤銷邀請
        </button>
        {fallbackNeedsAdmin ? null : (
          <button
            className="btn btn-danger-outline"
            disabled={busy || errorNeedsConfirmation}
            onClick={() => setPending('fallback')}
            type="button"
          >
            改用臨時密碼
          </button>
        )}
      </div>
      {fallbackNeedsAdmin ? (
        <p className="field-hint">
          此帳號具有管理權，改用臨時密碼請找系統管理員。
        </p>
      ) : null}
      {pending === 'revoke' ? (
        <ConfirmBox
          busy={busy}
          cancelLabel="先不撤銷"
          confirmLabel="撤銷邀請"
          onCancel={() => setPending(null)}
          onConfirm={async () => {
            await onRevoke()
            setPending(null)
          }}
          title={`撤銷 ${name} 的邀請？`}
          variant="danger"
        >
          <p>
            撤銷後，已寄出的連結立刻失效。本人仍是待接受邀請的狀態，之後可以重新寄送邀請。
          </p>
        </ConfirmBox>
      ) : null}
      {pending === 'fallback' ? (
        <ConfirmBox
          busy={busy}
          cancelLabel="先不改"
          confirmLabel="改用臨時密碼"
          onCancel={() => setPending(null)}
          onConfirm={async () => {
            await onFallback()
            setPending(null)
          }}
          title={`改用臨時密碼給 ${name}？`}
          variant="danger"
        >
          <p>
            邀請會撤銷，已寄出的連結立刻失效。系統產生一組臨時密碼，只顯示一次，請你轉交給本人。本人第一次登入必須改成自己的密碼。
          </p>
        </ConfirmBox>
      ) : null}
    </section>
  )
}

/** 清單與詳情狀態欄旁的「待接受邀請」標籤；已啟用的帳號不顯示。 */
export function invitationBadge(user: User) {
  if (user.account_activation !== 'pending_invitation') return null
  return (
    <>
      {' '}
      <Badge variant="warning">待接受邀請</Badge>
    </>
  )
}
