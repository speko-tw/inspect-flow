// 審查第 1 輪補強：欄位錯誤（UDS-R32）、token 不進導覽狀態（AUT-R57）、
// 登入後驗證橫幅（AUT-R61）、dry-run 設定頁說明、失效訊息提示。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ConfirmEmailChangePage from './ConfirmEmailChangePage'
import ForgotPasswordPage from './ForgotPasswordPage'
import MailPasswordChange from './MailPasswordChange'
import ResetPasswordPage from './ResetPasswordPage'
import CapturedMailTokenRoute from './CapturedMailTokenRoute'
import { discardHeldToken } from './mailToken'
import { CurrentUserProvider } from './useCurrentUser'
import EmailVerificationBanner from '../layout/EmailVerificationBanner'
import { ROUTES } from '../routes'
import { currentUserFixture } from '../testing/contractFixtures'
import {
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'

function Probe() {
  const location = useLocation()
  return (
    <p data-testid="probe">
      {location.pathname}|{JSON.stringify(location.state)}
    </p>
  )
}

const ENABLED_PROFILE = {
  ...GENERIC_PROFILE_BODY,
  auth: {
    password_reset_enabled: true,
    mail_simulated: false,
    mail_delivery_notice: null,
  },
}

beforeEach(() => {
  discardHeldToken()
  window.history.replaceState(null, '', '/')
  window.sessionStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe('token 不進導覽狀態（AUT-R57）', () => {
  it('未登入開確認連結：登入頁的 from、history.state 與網址都不含 token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    )
    const path = ROUTES.confirmEmailChange.path
    window.history.replaceState(null, '', `${path}#token=SECRET-TOKEN`)
    render(
      <MemoryRouter initialEntries={[`${path}#token=SECRET-TOKEN`]}>
        <Routes>
          <Route
            path={path}
            element={
              <CapturedMailTokenRoute
                purpose="change_email"
                route={ROUTES.confirmEmailChange}
              >
                <p>確認頁</p>
              </CapturedMailTokenRoute>
            }
          />
          <Route path="/login" element={<Probe />} />
        </Routes>
      </MemoryRouter>,
    )
    const probe = await screen.findByTestId('probe')
    expect(probe.textContent).toContain(path)
    expect(probe.textContent).not.toContain('SECRET-TOKEN')
    expect(probe.textContent).not.toContain('token=')
    expect(window.location.href).not.toContain('SECRET-TOKEN')
    expect(JSON.stringify(window.history.state)).not.toContain('SECRET-TOKEN')
  })
})

describe('欄位錯誤（UDS-R32）', () => {
  it('忘記密碼空白：錯誤在欄位下、aria-invalid、焦點到欄位，輸入後清除', async () => {
    stubSupportBackend({ profile: ENABLED_PROFILE })
    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: '寄出重設信' }))
    const field = screen.getByLabelText(/帳號名稱或 Email/)
    expect(await screen.findByText('請輸入帳號名稱或 Email。')).toBeVisible()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field.getAttribute('aria-describedby')).toBe('forgot-login-error')
    await waitFor(() => expect(field).toHaveFocus())
    fireEvent.change(field, { target: { value: 'demo' } })
    expect(screen.queryByText('請輸入帳號名稱或 Email。')).toBeNull()
  })

  it('重設密碼兩次不一致：錯誤綁在確認欄位並移焦點', async () => {
    stubSupportBackend()
    window.history.replaceState(null, '', '/reset-password#token=t')
    render(
      <MemoryRouter initialEntries={['/reset-password#token=t']}>
        <ResetPasswordPage />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(/^新密碼/), {
      target: { value: 'a-long-new-password' },
    })
    fireEvent.change(screen.getByLabelText(/再輸入一次新密碼/), {
      target: { value: 'different-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '設定新密碼' }))
    const confirm = screen.getByLabelText(/再輸入一次新密碼/)
    expect(await screen.findByText(/不一致/)).toBeVisible()
    expect(confirm).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(confirm).toHaveFocus())
  })

  it('設定頁的表單有 noValidate', () => {
    const { container } = render(
      <MemoryRouter>
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ email_verified: true }),
            clear: vi.fn(),
          }}
        >
          <MailPasswordChange />
        </CurrentUserProvider>
      </MemoryRouter>,
    )
    expect(container.querySelector('form')).toHaveAttribute('novalidate')
  })
})

describe('驗證橫幅（AUT-R61、AUT-R64）', () => {
  function renderBanner(prompt: boolean, path = '/tasks') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <EmailVerificationBanner prompt={prompt} userId="u1" />
      </MemoryRouter>,
    )
  }

  it('後端不要求提示時不顯示（內建 admin、已驗證、臨時密碼、off）', () => {
    renderBanner(false)
    expect(screen.queryByText(/請驗證你的登入信箱/)).toBeNull()
  })

  it('要提示時顯示橫幅、可寄驗證信、連到設定；設定頁自己不重複', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ delivery: 'queued' }, { status: 202 }),
      ),
    )
    const { unmount } = renderBanner(true)
    expect(screen.getByText(/請驗證你的登入信箱/)).toBeVisible()
    expect(screen.getByRole('link', { name: '到設定查看' })).toHaveAttribute(
      'href',
      '/settings',
    )
    fireEvent.click(screen.getByRole('button', { name: '寄驗證信' }))
    expect(await screen.findByText(/已寄出驗證信/)).toBeVisible()
    unmount()
    renderBanner(true, '/settings')
    expect(screen.queryByText(/請驗證你的登入信箱/)).toBeNull()
  })

  it('dry-run 不假稱已寄出；「稍後再說」本次登入不再顯示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ delivery: 'simulated' }, { status: 202 }),
      ),
    )
    const { unmount } = renderBanner(true)
    fireEvent.click(screen.getByRole('button', { name: '寄驗證信' }))
    expect(await screen.findByText(/不會寄出實際郵件/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '稍後再說' }))
    expect(screen.queryByText(/請驗證你的登入信箱/)).toBeNull()
    unmount()
    renderBanner(true)
    expect(screen.queryByText(/請驗證你的登入信箱/)).toBeNull()
  })
})

describe('設定頁 dry-run 與確認頁提示', () => {
  it('dry-run：一進頁就說明不會寄信、請找管理員重設臨時密碼', () => {
    render(
      <MemoryRouter>
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ email_verified: false }),
            clear: vi.fn(),
          }}
        >
          <MailPasswordChange simulated />
        </CurrentUserProvider>
      </MemoryRouter>,
    )
    expect(
      screen.getByText(/此環境不會寄信.*請找系統管理員重設臨時密碼/),
    ).toBeVisible()
    expect(screen.queryByText(/請先在上方/)).toBeNull()
  })

  it('確認信箱頁直接顯示待確認的新信箱', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          currentUserFixture({
            email: 'old@example.com',
            pending_email: 'next@example.com',
          }),
        ),
      ),
    )
    window.history.replaceState(null, '', '/c#token=x')
    render(
      <MemoryRouter initialEntries={['/c#token=x']}>
        <CurrentUserProvider
          value={{ user: currentUserFixture(), clear: vi.fn() }}
        >
          <ConfirmEmailChangePage />
        </CurrentUserProvider>
      </MemoryRouter>,
    )
    expect(
      await screen.findByText(/old@example\.com 改成 next@example\.com/),
    ).toBeVisible()
  })

  it('失效訊息提醒重新整理或換瀏覽器要回信件再點一次，並有求助連結', () => {
    stubSupportBackend()
    render(
      <MemoryRouter initialEntries={['/reset-password']}>
        <ResetPasswordPage />
      </MemoryRouter>,
    )
    expect(screen.getByText(/請回信件再點一次連結/)).toBeVisible()
    expect(screen.getByRole('link', { name: '需要協助？' })).toHaveAttribute(
      'href',
      '/support#contact',
    )
  })

  it('忘記密碼送出後可重新輸入', async () => {
    stubSupportBackend({ profile: ENABLED_PROFILE })
    const base = vi.mocked(globalThis.fetch)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).endsWith('/password-reset-requests')
          ? Response.json({ delivery: 'queued' }, { status: 202 })
          : base(input, init),
      ),
    )
    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    )
    fireEvent.change(await screen.findByLabelText(/帳號名稱或 Email/), {
      target: { value: 'demo' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出重設信' }))
    fireEvent.click(await screen.findByRole('button', { name: '重新輸入' }))
    expect(screen.getByLabelText(/帳號名稱或 Email/)).toHaveValue('')
  })
})
