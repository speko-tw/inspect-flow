// 待接受邀請的狀態與操作（AUT-R62、ADM-R88、ADM-AC89）。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { InvitationInfo, User } from './api'
import {
  InvitationPanel,
  invitationBadge,
  invitationSummary,
} from './InvitationPanel'

function pending(invitation: InvitationInfo | null): User {
  return {
    id: 'u1',
    username: 'newbie',
    email: 'newbie@example.test',
    name_zh: '新同仁',
    name_en: null,
    company_id: null,
    department: null,
    location: null,
    employee_no: null,
    extension_1: null,
    extension_2: null,
    mobile: null,
    line_id: null,
    wechat_id: null,
    responsibilities: null,
    auth_source: 'local',
    is_active: true,
    is_admin: false,
    is_system: false,
    account_activation: 'pending_invitation',
    invitation,
  }
}

function setup(invitation: InvitationInfo | null, overrides = {}) {
  const handlers = {
    onSend: vi.fn(async () => {}),
    onRevoke: vi.fn(async () => {}),
    onFallback: vi.fn(async () => {}),
  }
  render(
    <InvitationPanel
      busy={false}
      user={pending(invitation)}
      {...handlers}
      {...overrides}
    />,
  )
  return handlers
}

describe('邀請狀態說明', () => {
  it.each([
    [{ state: 'queued' }, '已排入寄送'],
    [
      {
        state: 'sent',
        last_sent_at: '2026-12-22T01:00:00Z',
        expires_at: '2026-12-29T01:00:00Z',
      },
      '本人設定密碼後才能登入',
    ],
    [{ state: 'dry_run' }, '只模擬寄信'],
    [
      { state: 'failed', failure_category: 'connection_failed' },
      '連不上郵件伺服器',
    ],
    [{ state: 'failed', failure_category: 'strange' }, '原因不明'],
    [{ state: 'expired' }, '已過期或失效'],
    [{ state: 'revoked' }, '已撤銷'],
  ] as Array<[InvitationInfo, string]>)('%j', (invitation, text) => {
    expect(invitationSummary(invitation)).toContain(text)
  })

  it('不顯示連結、token 或密碼', () => {
    setup({ state: 'sent', expires_at: '2026-12-29T01:00:00Z' })
    expect(document.body.textContent).not.toMatch(/token|http|密碼：/i)
    expect(
      screen.getByText(/你看不到本人的密碼或邀請連結/),
    ).toBeInTheDocument()
  })
})

describe('邀請操作', () => {
  it('已啟用的帳號不顯示邀請區，也沒有待接受標籤', () => {
    const ready = { ...pending(null), account_activation: 'ready' as const }
    const { container } = render(
      <InvitationPanel
        busy={false}
        user={ready}
        onSend={async () => {}}
        onRevoke={async () => {}}
        onFallback={async () => {}}
      />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(invitationBadge(ready)).toBeNull()
  })

  it('重寄直接送出', async () => {
    const { onSend } = setup({ state: 'sent' })
    fireEvent.click(screen.getByRole('button', { name: '重寄邀請' }))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('撤銷要先確認，取消不送出', async () => {
    const { onRevoke } = setup({ state: 'sent' })
    const trigger = screen.getByRole('button', { name: '撤銷邀請' })
    expect(trigger).toHaveClass('btn-danger-outline')
    fireEvent.click(trigger)
    expect(screen.getByText(/撤銷後，已寄出的連結立刻失效/)).toBeVisible()
    expect(
      screen.getByRole('group', { name: /撤銷 新同仁.*邀請/ }),
    ).toHaveClass('confirm-box-danger')
    expect(screen.getAllByRole('button', { name: '撤銷邀請' })[1]).toHaveClass(
      'btn-danger',
    )
    fireEvent.click(screen.getByRole('button', { name: '先不撤銷' }))
    expect(onRevoke).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '撤銷邀請' }))
    fireEvent.click(screen.getAllByRole('button', { name: '撤銷邀請' })[1])
    await waitFor(() => expect(onRevoke).toHaveBeenCalledTimes(1))
  })

  // AUT-R46：待接受期間不論寄送狀態都能改用，不必等寄送失敗。
  it.each([
    'queued',
    'sent',
    'dry_run',
    'failed',
    'expired',
    'revoked',
  ] as const)('%s：改用臨時密碼要先確認', async (state) => {
    const { onFallback } = setup({ state })
    const trigger = screen.getByRole('button', { name: '改用臨時密碼' })
    expect(trigger).toHaveClass('btn-danger-outline')
    fireEvent.click(trigger)
    expect(onFallback).not.toHaveBeenCalled()
    expect(
      screen.getByText(/連結立刻失效.*只顯示一次.*第一次登入必須改/),
    ).toBeVisible()
    expect(
      screen.getByRole('group', { name: /改用臨時密碼給 新同仁/ }),
    ).toHaveClass('confirm-box-danger')
    const confirm = screen.getAllByRole('button', { name: '改用臨時密碼' })[1]
    expect(confirm).toHaveClass('btn-danger')
    fireEvent.click(confirm)
    await waitFor(() => expect(onFallback).toHaveBeenCalledTimes(1))
  })

  it('已撤銷：不能再撤銷，寄送鈕改為重新寄送', () => {
    setup({ state: 'revoked' })
    expect(screen.getByRole('button', { name: '撤銷邀請' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重新寄送邀請' })).toBeEnabled()
  })

  it('錯誤就地顯示', () => {
    setup({ state: 'sent' }, { error: '寄信次數過多，請稍後再試。' })
    expect(screen.getByRole('alert')).toHaveTextContent('寄信次數過多')
  })
})

it('建帳後限流保留人員並提示稍後重寄', () => {
  setup({ state: 'failed', failure_category: 'rate_limited' })
  expect(screen.getByText(/人員已建立.*請稍後再試/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '重寄邀請' })).toBeEnabled()
})
