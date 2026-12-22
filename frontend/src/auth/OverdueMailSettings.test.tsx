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
import OverdueMailSettings from './OverdueMailSettings'

function show(isAdmin: boolean) {
  render(
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ is_admin: isAdmin }),
        clear: vi.fn(),
      }}
    >
      <OverdueMailSettings />
    </CurrentUserProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('ADM-R87 逾期通知開關', () => {
  it('一般人員只看到個人開關，載入後預設勾選', async () => {
    const fetchMock = vi
      .fn()

      .mockImplementation(() =>
        Promise.resolve(Response.json({ overdue_email_enabled: true })),
      )
    vi.stubGlobal('fetch', fetchMock)
    show(false)
    const personal = await screen.findByRole('checkbox', {
      name: '寄給我查核計畫逾期彙整信',
    })
    await waitFor(() => expect(personal).toBeChecked())
    expect(screen.queryByRole('checkbox', { name: /全站/ })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/me/mail-preferences')
  })

  it('關閉個人開關只送一個布林欄位，結果在選項下方', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ overdue_email_enabled: true }))
      .mockResolvedValueOnce(Response.json({ overdue_email_enabled: false }))
    vi.stubGlobal('fetch', fetchMock)
    show(false)
    const personal = await screen.findByRole('checkbox')
    await waitFor(() => expect(personal).toBeEnabled())
    fireEvent.click(personal)
    await waitFor(() => expect(personal).not.toBeChecked())
    expect(fetchMock.mock.calls[1][1].method).toBe('PUT')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      overdue_email_enabled: false,
    })
    expect(
      within(screen.getByRole('group', { name: '逾期通知信' })).getByRole(
        'status',
      ),
    ).toHaveTextContent('已關閉')
  })

  it('儲存失敗時維持原值並顯示錯誤', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ overdue_email_enabled: true }))
      .mockResolvedValueOnce(
        Response.json({ error: { code: 'server.error' } }, { status: 500 }),
      )
    vi.stubGlobal('fetch', fetchMock)
    show(false)
    const personal = await screen.findByRole('checkbox')
    await waitFor(() => expect(personal).toBeEnabled())
    fireEvent.click(personal)
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(personal).toBeChecked()
  })

  it('系統管理員另有全站開關，走 Admin 端點', async () => {
    const fetchMock = vi
      .fn()

      .mockImplementation(() =>
        Promise.resolve(Response.json({ overdue_email_enabled: true })),
      )
    vi.stubGlobal('fetch', fetchMock)
    show(true)
    const global = await screen.findByRole('checkbox', {
      name: '全站啟用查核計畫逾期彙整信',
    })
    await waitFor(() => expect(global).toBeChecked())
    const urls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(
      urls.some((u) => u.endsWith('/admin/mail/notification-settings')),
    ).toBe(true)
  })
})
