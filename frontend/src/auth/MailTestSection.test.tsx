import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from './useCurrentUser'
import { currentUserFixture } from '../testing/contractFixtures'
import MailTestSection from './MailTestSection'

function show(
  isAdmin: boolean,
  email: string | null = 'operator@example.test',
) {
  render(
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ is_admin: isAdmin, email }),
        clear: vi.fn(),
      }}
    >
      <MailTestSection />
    </CurrentUserProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PDP-R42 測試信', () => {
  it('一般人員看不到寄信操作', () => {
    show(false)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByLabelText('收件地址')).toBeNull()
  })

  it('有帳號信箱時預填，但允許更改收件地址', () => {
    show(true)
    const recipient = screen.getByRole('textbox', { name: /收件地址/ })
    expect(recipient).toHaveValue('operator@example.test')
    fireEvent.change(recipient, { target: { value: 'other@example.test' } })
    expect(recipient).toHaveValue('other@example.test')
  })

  it('沒有 email 的內建 admin 可指定收件地址', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ delivery_id: 'mail-id', status: 'queued' }),
      )
    vi.stubGlobal('fetch', fetchMock)
    show(true, null)
    const recipient = screen.getByRole('textbox', { name: /收件地址/ })
    expect(recipient).toHaveValue('')
    expect(recipient).toBeRequired()
    fireEvent.change(recipient, {
      target: { value: 'recipient@example.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄測試信' }))
    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      recipient: 'recipient@example.test',
    })
  })

  it('空白或無效收件地址不送出請求', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    show(true, null)
    fireEvent.click(screen.getByRole('button', { name: '寄測試信' }))
    fireEvent.change(screen.getByRole('textbox', { name: /收件地址/ }), {
      target: { value: 'invalid' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄測試信' }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('共用 HTTP 入口，回應只稱排程且提示模擬模式', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ delivery_id: 'mail-id', status: 'queued' }),
      )
    vi.stubGlobal('fetch', fetchMock)
    show(true)
    fireEvent.click(screen.getByRole('button', { name: '寄測試信' }))
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('測試信已排程')
    })
    expect(screen.getByRole('status')).toHaveTextContent('模擬模式不會真寄')
    expect(
      within(screen.getByRole('group', { name: '郵件測試' })).getByRole(
        'status',
      ),
    ).toHaveTextContent('測試信已排程')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/admin/mail/test')
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      recipient: 'operator@example.test',
    })
  })

  it.each([
    [429, 'mail.rate_limited', '請稍後再試'],
    [422, 'mail.address_invalid', '請輸入有效的單一收件地址'],
  ])('失敗 %i 訊息放在按鈕附近且聚焦', async (status, code, message) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: { code } }, { status })),
    )
    show(true)
    fireEvent.click(screen.getByRole('button', { name: '寄測試信' }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(message)
      expect(screen.getByRole('alert')).toHaveFocus()
    })
  })
})
