import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { currentUserFixture } from '../testing/contractFixtures'
import MailTestSection from './MailTestSection'
import OverdueMailSettings from './OverdueMailSettings'
import { CurrentUserProvider } from './useCurrentUser'
import {
  SETTINGS_WRITE_TIMEOUT_MS,
  UNCERTAIN_MAIL_MESSAGE,
} from './settingsWrite'

function blocked(signal: AbortSignal) {
  return new Promise<never>((_, reject) => {
    signal.addEventListener(
      'abort',
      () => reject(new DOMException('aborted', 'AbortError')),
      { once: true },
    )
  })
}

function show(node: React.ReactNode, isAdmin = false) {
  render(
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ is_admin: isAdmin }),
        clear: vi.fn(),
      }}
    >
      {node}
    </CurrentUserProvider>,
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('通知設定的期限與核對', () => {
  it('測試信逾時不宣稱失敗、保留地址並鎖住重送', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_url, init: RequestInit) =>
      blocked(init.signal as AbortSignal),
    )
    vi.stubGlobal('fetch', fetchMock)
    show(<MailTestSection />, true)
    const button = screen.getByRole('button', { name: '寄測試信' })
    fireEvent.click(button)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTINGS_WRITE_TIMEOUT_MS)
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      UNCERTAIN_MAIL_MESSAGE,
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText(/收件地址/)).toHaveValue('demo@example.com')
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('通知開關逾時先鎖住，重新讀取 GET 核對後才可再改', async () => {
    vi.useFakeTimers()
    let reads = 0
    const fetchMock = vi.fn((_url, init: RequestInit) => {
      if (init.method === 'PUT') return blocked(init.signal as AbortSignal)
      reads += 1
      return Promise.resolve(
        Response.json({ overdue_email_enabled: reads === 1 }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    show(<OverdueMailSettings />)
    await act(async () => {})
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTINGS_WRITE_TIMEOUT_MS)
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      '還不確定通知設定是否已儲存',
    )
    expect(checkbox).toBeDisabled()
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)
    expect(
      fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT'),
    ).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '重新讀取' }))
    await act(async () => {})
    expect(checkbox).toBeEnabled()
    expect(checkbox).not.toBeChecked()
    expect(reads).toBe(2)
    expect(
      fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT'),
    ).toHaveLength(1)
  })
})
