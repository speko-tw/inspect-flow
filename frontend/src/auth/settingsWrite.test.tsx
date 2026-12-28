import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpTimeoutError } from '../http'
import { currentUserFixture } from '../testing/contractFixtures'
import AccountEmailSection from './AccountEmailSection'
import MailPasswordChange from './MailPasswordChange'
import { requestPasswordReset, requestEmailChange } from './mailFlowApi'
import {
  settingsWrite,
  SETTINGS_WRITE_TIMEOUT_MS,
  UNCERTAIN_MAIL_MESSAGE,
} from './settingsWrite'
import { CurrentUserProvider } from './useCurrentUser'

const user = currentUserFixture({ email_verified: false })

function show(node: React.ReactNode) {
  render(
    <MemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        {node}
      </CurrentUserProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('設定寫入期限與寄信結果不明', () => {
  it('30 秒涵蓋等待本文、中止連線並只回報結果不明', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const result = settingsWrite('PATCH', async (value) => {
      signal = value
      return new Promise<never>(() => {})
    })
    const checked = expect(result).rejects.toMatchObject({
      name: 'HttpTimeoutError',
      uncertain: true,
    })
    await vi.advanceTimersByTimeAsync(SETTINGS_WRITE_TIMEOUT_MS - 1)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await checked
    expect(signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('期限包含標頭抵達後卡住的本文，且不重送', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: () => new Promise<never>(() => {}),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const result = requestEmailChange('demo-pass', 'demo@example.com')
    const checked = expect(result).rejects.toBeInstanceOf(HttpTimeoutError)
    await vi.advanceTimersByTimeAsync(SETTINGS_WRITE_TIMEOUT_MS)
    await checked
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('公開忘記密碼保留既有無期限傳輸，未新增重送或錯誤語意', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async () => Response.json({ delivery: 'queued' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestPasswordReset('demo')).resolves.toEqual({
      delivery: 'queued',
    })
    expect(fetchMock.mock.calls).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['verify', 'change', 'password'])(
    '%s 逾時後保留輸入、提示核對且不能再寄',
    async (kind) => {
      vi.useFakeTimers()
      const writes = vi.fn(() => new Promise<never>(() => {}))
      vi.stubGlobal(
        'fetch',
        vi.fn((input: RequestInfo | URL) =>
          String(input).endsWith('/auth/me')
            ? Promise.resolve(Response.json(user))
            : writes(),
        ),
      )
      show(
        kind === 'password' ? <MailPasswordChange /> : <AccountEmailSection />,
      )
      await act(async () => {})
      if (kind !== 'verify') {
        fireEvent.change(screen.getByLabelText(/目前密碼/), {
          target: { value: 'demo-pass' },
        })
      }
      if (kind === 'change') {
        fireEvent.change(screen.getByLabelText(/新信箱/), {
          target: { value: 'new@example.com' },
        })
      }
      const button = screen.getByRole('button', {
        name:
          kind === 'verify'
            ? '寄驗證信'
            : kind === 'change'
              ? '寄出確認信'
              : '寄出確認連結',
      })
      fireEvent.click(button)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SETTINGS_WRITE_TIMEOUT_MS)
      })
      expect(screen.getByText(UNCERTAIN_MAIL_MESSAGE)).toBeVisible()
      expect(button).toBeDisabled()
      fireEvent.click(button)
      if (kind !== 'verify')
        expect(screen.getByLabelText(/目前密碼/)).toHaveValue('demo-pass')
      expect(writes).toHaveBeenCalledTimes(1)
    },
  )
})
