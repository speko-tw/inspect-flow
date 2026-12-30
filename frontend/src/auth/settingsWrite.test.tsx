import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpTimeoutError } from '../http'
import { currentUserFixture } from '../testing/contractFixtures'
import AccountEmailSection from './AccountEmailSection'
import { PersonalContactsSettings } from './PersonalContactsSettings'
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
    await vi.advanceTimersByTimeAsync(29_999)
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
    let options: RequestInit | undefined
    const fetchMock = vi.fn(async (_input, init?: RequestInit) => {
      options = init
      return Response.json({ delivery: 'queued' })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestPasswordReset('demo')).resolves.toEqual({
      delivery: 'queued',
    })
    expect(fetchMock.mock.calls).toHaveLength(1)
    expect(options?.method).toBe('POST')
    expect(options).not.toHaveProperty('signal')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('聯絡方式逾時保留內容，核對前不再編輯或重送', async () => {
    vi.useFakeTimers()
    let committed = false
    const writes = vi.fn(() => new Promise<never>(() => {}))
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        if (String(input).endsWith('/auth/me')) {
          return Promise.resolve(
            Response.json({
              ...user,
              mobile: committed ? 'DEMO-contact' : null,
            }),
          )
        }
        committed = true
        return writes()
      }),
    )
    show(<PersonalContactsSettings onDirtyChange={vi.fn()} />)
    await act(async () => {})
    const field = screen.getByLabelText('手機（選填）')
    fireEvent.change(field, { target: { value: 'DEMO-contact' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTINGS_WRITE_TIMEOUT_MS)
    })
    expect(field).toHaveValue('DEMO-contact')
    expect(field).toBeDisabled()
    expect(screen.getByRole('button', { name: '儲存聯絡方式' })).toBeDisabled()
    expect(screen.getByText(/還不確定聯絡方式是否已儲存/)).toBeVisible()
    expect(writes).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await act(async () => {})
    expect(field).toBeEnabled()
    expect(field).toHaveValue('DEMO-contact')
    fireEvent.change(field, { target: { value: 'DEMO-next' } })
    expect(screen.getByRole('button', { name: '儲存聯絡方式' })).toBeEnabled()
    expect(writes).toHaveBeenCalledTimes(1)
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
      if (kind === 'change') {
        fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
      }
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
      expect(
        screen.getByText(new RegExp(UNCERTAIN_MAIL_MESSAGE)),
      ).toBeVisible()
      expect(button).toBeDisabled()
      fireEvent.click(button)
      if (kind === 'change') {
        expect(screen.queryByLabelText(/目前密碼/)).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
        expect(screen.getByLabelText(/目前密碼/)).toHaveValue('')
        const liveButton = screen.getByRole('button', {
          name: '寄出確認信',
        })
        expect(liveButton).toBeDisabled()
        fireEvent.click(liveButton)
        fireEvent.submit(liveButton.closest('form')!)
        expect(
          screen.getByText(new RegExp(UNCERTAIN_MAIL_MESSAGE)),
        ).toBeVisible()
      } else if (kind === 'password') {
        expect(screen.getByLabelText(/目前密碼/)).toHaveValue('demo-pass')
      }
      expect(writes).toHaveBeenCalledTimes(1)
    },
  )
})
