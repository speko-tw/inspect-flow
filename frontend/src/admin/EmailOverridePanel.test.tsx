// 系統管理員強制更正 Email（ADM-R88）：先說明後果、失敗保留輸入並
// 在面板內顯示錯誤、成功說明結果、Enter 不觸發任何送出。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { EmailOverridePanel } from './EmailOverridePanel'
import { ManagementApiError, overrideUserEmail, type User } from './api'

const user = {
  id: 'u1',
  username: 'demo',
  email: 'old@example.com',
  email_verified_at: null,
  pending_email: null,
  is_system: false,
} as User

function open(onOverride = vi.fn().mockResolvedValue(undefined)) {
  const outer = vi.fn((event: React.FormEvent) => event.preventDefault())
  render(
    <form onSubmit={outer}>
      <EmailOverridePanel user={user} busy={false} onOverride={onOverride} />
    </form>,
  )
  fireEvent.click(screen.getByRole('button', { name: '強制更正 Email' }))
  return { onOverride, outer }
}

describe('EmailOverridePanel', () => {
  it('先說明後果，輸入後確認才送出，成功說明結果', async () => {
    const { onOverride } = open()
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
    expect(
      await screen.findByText(/對方所有裝置已登出，新信箱需重新驗證/),
    ).toBeVisible()
  })

  it('失敗時保留面板與輸入，錯誤顯示在面板內', async () => {
    const { onOverride } = open(
      vi
        .fn()
        .mockRejectedValue(new ManagementApiError(409, 'user.email_conflict')),
    )
    fireEvent.change(screen.getByLabelText('更正後的 Email'), {
      target: { value: 'dup@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '電子郵件已被使用',
    )
    expect(onOverride).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('更正後的 Email')).toHaveValue(
      'dup@example.com',
    )
    expect(screen.getByLabelText('更正後的 Email')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('輸入框按 Enter 不送出外層表單，也不觸發更正', () => {
    const { onOverride, outer } = open()
    const input = screen.getByLabelText('更正後的 Email')
    fireEvent.change(input, { target: { value: 'fixed@example.com' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(outer).not.toHaveBeenCalled()
    expect(onOverride).not.toHaveBeenCalled()
  })
})

describe('overrideUserEmail 契約', () => {
  it('請求本體一定帶 confirm: true（後端缺少時回 422）', async () => {
    const fetchMock = vi.fn(async () => Response.json({ id: 'u1' }))
    vi.stubGlobal('fetch', fetchMock)
    await overrideUserEmail('u1', 'a@example.com')
    const calls = fetchMock.mock.calls as unknown as Array<
      [RequestInfo, RequestInit]
    >
    expect(String(calls[0][0])).toContain('/users/u1/email-overrides')
    expect(JSON.parse(String(calls[0][1].body))).toEqual({
      email: 'a@example.com',
      confirm: true,
    })
    vi.unstubAllGlobals()
  })
})
