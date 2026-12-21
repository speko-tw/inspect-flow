// 系統管理員強制更正 Email 的確認流程（ADM-R88）。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { EmailOverridePanel } from './EmailOverridePanel'
import type { User } from './api'

const user = {
  id: 'u1',
  username: 'demo',
  email: 'old@example.com',
  email_verified_at: null,
  pending_email: 'next@example.com',
  is_system: false,
} as User

describe('EmailOverridePanel', () => {
  it('先說明後果，輸入後確認才送出', async () => {
    const onOverride = vi.fn().mockResolvedValue(undefined)
    render(
      <EmailOverridePanel user={user} busy={false} onOverride={onOverride} />,
    )
    expect(
      screen.getByText(/待本人確認的新信箱：next@example\.com/),
    ).toBeVisible()
    expect(screen.getByText(/尚未驗證/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '強制更正 Email' }))
    expect(screen.getByText(/新舊信箱都會收到通知/)).toBeVisible()
    const confirm = screen.getByRole('button', { name: '確認更正' })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText('更正後的 Email'), {
      target: { value: 'fixed@example.com' },
    })
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(onOverride).toHaveBeenCalledWith('fixed@example.com'),
    )
  })
})
