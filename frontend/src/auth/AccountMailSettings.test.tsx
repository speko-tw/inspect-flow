// 設定頁的信箱與郵件確認版變更密碼（#1210、#1211；AUT-R59～R61）：
// 驗證措辭依伺服器回應（dry-run 不說已寄出）、新密碼不在這一頁收、
// 錯誤碼各有白話訊息。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AccountEmailSection from './AccountEmailSection'
import MailPasswordChange from './MailPasswordChange'
import { CurrentUserProvider } from './useCurrentUser'
import type { CurrentUser } from './api'
import { currentUserFixture } from '../testing/contractFixtures'

type Calls = Array<{ url: string; body: unknown }>

function stubApi(responses: Record<string, Response>): Calls {
  const calls: Calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      // 進頁時會重抓 /auth/me；與被測的郵件端點無關，不計入。
      if (!url.endsWith('/auth/me')) {
        calls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        })
      }
      for (const [suffix, response] of Object.entries(responses)) {
        if (url.endsWith(suffix)) return response.clone()
      }
      return new Response('{}', { status: 404 })
    }),
  )
  return calls
}

function renderWith(user: CurrentUser, node: React.ReactNode) {
  return render(
    <MemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        {node}
      </CurrentUserProvider>
    </MemoryRouter>,
  )
}

const unverified = currentUserFixture({
  email: 'demo@example.com',
  email_verified: false,
})

afterEach(() => vi.unstubAllGlobals())

describe('登入信箱區塊', () => {
  it('未驗證時可寄驗證信；dry-run 不說已寄出', async () => {
    const calls = stubApi({
      '/auth/email-verification-requests': Response.json(
        { delivery: 'simulated' },
        { status: 202 },
      ),
    })
    renderWith(unverified, <AccountEmailSection />)
    expect(screen.getByText(/尚未驗證/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '寄驗證信' }))
    expect(
      await screen.findByText('此環境不會寄出實際郵件，所以不會收到信。'),
    ).toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  it('已驗證時不顯示寄驗證信按鈕', () => {
    renderWith(
      currentUserFixture({ email_verified: true }),
      <AccountEmailSection />,
    )
    expect(screen.getByText(/已驗證/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '寄驗證信' })).toBeNull()
  })

  it('變更信箱：送出新信箱與目前密碼，成功說明確認前仍用舊信箱', async () => {
    const calls = stubApi({
      '/auth/email-change-requests': Response.json(
        { delivery: 'queued' },
        { status: 202 },
      ),
    })
    renderWith(unverified, <AccountEmailSection />)
    fireEvent.change(screen.getByLabelText(/新信箱/), {
      target: { value: 'new@example.com' },
    })
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認信' }))
    expect(await screen.findByText(/確認前仍用舊信箱登入/)).toBeInTheDocument()
    expect(calls[0].body).toEqual({
      current_password: 'current-pass',
      email: 'new@example.com',
    })
  })

  it('現密碼錯誤顯示白話訊息', async () => {
    stubApi({
      '/auth/email-change-requests': Response.json(
        { error: { code: 'auth.current_password_incorrect', message: 'x' } },
        { status: 400 },
      ),
    })
    renderWith(unverified, <AccountEmailSection />)
    fireEvent.change(screen.getByLabelText(/新信箱/), {
      target: { value: 'new@example.com' },
    })
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'bad' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認信' }))
    // UDS-R32：錯誤綁在「目前密碼」欄位（aria-invalid、文字在欄位下）。
    expect(await screen.findByText(/目前密碼錯誤/)).toBeVisible()
    const field = screen.getByLabelText(/目前密碼/)
    expect(field).toHaveAttribute('aria-invalid', 'true')
    // 焦點由 passive effect 移動，需等實際焦點到位再驗收。
    await waitFor(() => expect(field).toHaveFocus())
  })

  it('有待確認的新信箱時顯示提示', () => {
    renderWith(
      currentUserFixture({ pending_email: 'next@example.com' }),
      <AccountEmailSection />,
    )
    expect(screen.getByText(/next@example\.com/)).toBeInTheDocument()
  })
})

describe('確認版變更密碼', () => {
  it('這一頁只收目前密碼，不收新密碼；成功只說已寄確認連結', async () => {
    const calls = stubApi({
      '/auth/password-change-requests': Response.json(
        { delivery: 'queued' },
        { status: 202 },
      ),
    })
    renderWith(
      currentUserFixture({ email_verified: true }),
      <MailPasswordChange />,
    )
    expect(screen.queryByLabelText(/新密碼/)).toBeNull()
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認連結' }))
    expect(await screen.findByText(/已寄確認連結到/)).toBeInTheDocument()
    expect(calls[0].body).toEqual({ current_password: 'current-pass' })
  })

  it('信箱未驗證：先引導驗證；後端擋下時顯示對應訊息', async () => {
    stubApi({
      '/auth/password-change-requests': Response.json(
        { error: { code: 'auth.email_unverified', message: 'x' } },
        { status: 409 },
      ),
    })
    renderWith(unverified, <MailPasswordChange />)
    expect(screen.getByText(/尚未驗證，請先/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認連結' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('尚未驗證')
  })

  it('dry-run 不假稱已寄出', async () => {
    stubApi({
      '/auth/password-change-requests': Response.json(
        { delivery: 'simulated' },
        { status: 202 },
      ),
    })
    renderWith(
      currentUserFixture({ email_verified: true }),
      <MailPasswordChange />,
    )
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認連結' }))
    expect(
      await screen.findByText(/此環境不會寄出實際郵件，所以不會收到確認連結/),
    ).toBeInTheDocument()
  })
})
