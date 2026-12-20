import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../auth/useCurrentUser'
import { currentUserFixture } from '../testing/contractFixtures'
import MailTestSection from './MailTestSection'

function show(isAdmin: boolean) {
  render(
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ is_admin: isAdmin }),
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
  })

  it('失敗訊息放在按鈕附近', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: { code: 'mail.rate_limited' } },
            { status: 429 },
          ),
        ),
    )
    show(true)
    fireEvent.click(screen.getByRole('button', { name: '寄測試信' }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('請稍後再試')
      expect(screen.getByRole('alert')).toHaveFocus()
    })
  })
})
