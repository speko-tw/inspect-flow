// 郵件流程頁面（#966、#1210、#1211；AUT-R57～R64）：
// 忘記密碼的統一回應與 off 退路、重設／驗證／確認頁只在按下按鈕時
// 才送出 token、失效連結一律同一句。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ForgotPasswordPage, {
  RESET_QUEUED_MESSAGE,
  RESET_SIMULATED_MESSAGE,
} from './ForgotPasswordPage'
import ResetPasswordPage from './ResetPasswordPage'
import { INVALID_RESET_LINK_MESSAGE } from './mailMessages'
import VerifyEmailPage from './VerifyEmailPage'
import { discardHeldToken } from './mailToken'
import {
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'

type Calls = Array<{ url: string; body: unknown }>

/** 在 profile 替身之上攔截 auth 流程端點，記錄呼叫並回指定結果。 */
function stubMailApi(
  responses: Record<string, Response | (() => Response)>,
): Calls {
  const calls: Calls = []
  const base = vi.mocked(globalThis.fetch)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      for (const [suffix, response] of Object.entries(responses)) {
        if (url.endsWith(suffix)) {
          calls.push({
            url,
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
          })
          return typeof response === 'function' ? response() : response
        }
      }
      return base(input, init)
    }),
  )
  return calls
}

function enabledProfile(notice: string | null = null) {
  stubSupportBackend({
    profile: {
      ...GENERIC_PROFILE_BODY,
      auth: { password_reset_enabled: true, mail_delivery_notice: notice },
    },
  })
}

function LocationProbe() {
  const location = useLocation()
  return (
    <p data-testid="probe">
      {location.pathname}|{JSON.stringify(location.state)}
    </p>
  )
}

function renderRoutes(initial: string) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/login" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  discardHeldToken()
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('忘記密碼頁', () => {
  it('off（旗標為假）：不顯示表單，只說請聯絡系統管理員', async () => {
    stubSupportBackend()
    renderRoutes('/forgot-password')
    expect(
      await screen.findByText(/請聯絡貴公司的系統管理員，由管理員替你重設/),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/帳號名稱或 Email/)).toBeNull()
  })

  it('on：送出後顯示固定回應，不洩漏帳號是否存在', async () => {
    enabledProfile()
    const calls = stubMailApi({
      '/auth/password-reset-requests': Response.json(
        { delivery: 'queued' },
        { status: 202 },
      ),
    })
    renderRoutes('/forgot-password')
    fireEvent.change(await screen.findByLabelText(/帳號名稱或 Email/), {
      target: { value: 'nobody' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出重設信' }))
    expect(await screen.findByText(RESET_QUEUED_MESSAGE)).toBeInTheDocument()
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toEqual({ login: 'nobody' })
  })

  it('dry-run：明說不會寄出實際郵件，不假稱已寄出', async () => {
    enabledProfile('此環境不會寄出實際郵件')
    stubMailApi({
      '/auth/password-reset-requests': Response.json(
        { delivery: 'simulated' },
        { status: 202 },
      ),
    })
    renderRoutes('/forgot-password')
    expect(
      await screen.findByText('此環境不會寄出實際郵件'),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/帳號名稱或 Email/), {
      target: { value: 'demo' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出重設信' }))
    expect(
      await screen.findByText(RESET_SIMULATED_MESSAGE),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('已寄出重設信')
  })

  it('空白不呼叫 API', async () => {
    enabledProfile()
    const calls = stubMailApi({})
    renderRoutes('/forgot-password')
    fireEvent.click(await screen.findByRole('button', { name: '寄出重設信' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '請輸入帳號名稱或 Email',
    )
    expect(calls).toHaveLength(0)
  })
})

describe('重設密碼頁', () => {
  function fill(first: string, second: string) {
    fireEvent.change(screen.getByLabelText(/^新密碼/), {
      target: { value: first },
    })
    fireEvent.change(screen.getByLabelText(/再輸入一次新密碼/), {
      target: { value: second },
    })
    fireEvent.click(screen.getByRole('button', { name: '設定新密碼' }))
  }

  it('開頁不送請求，token 已從網址移除；按鈕才送出並回登入頁', async () => {
    stubSupportBackend()
    const calls = stubMailApi({
      '/auth/password-resets': new Response(null, { status: 204 }),
    })
    window.history.replaceState(null, '', '/reset-password#token=tok-1')
    renderRoutes('/reset-password#token=tok-1')
    expect(window.location.hash).toBe('')
    expect(calls).toHaveLength(0)
    fill('a-long-new-password', 'a-long-new-password')
    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('/login|'),
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toEqual({
      token: 'tok-1',
      new_password: 'a-long-new-password',
    })
    expect(screen.getByTestId('probe').textContent).toContain(
      '密碼已重設。請用新密碼登入。',
    )
  })

  it('兩次不一致不呼叫 API', async () => {
    stubSupportBackend()
    const calls = stubMailApi({})
    window.history.replaceState(null, '', '/reset-password#token=tok-2')
    renderRoutes('/reset-password#token=tok-2')
    fill('a-long-new-password', 'another-password')
    expect(await screen.findByRole('alert')).toHaveTextContent('不一致')
    expect(calls).toHaveLength(0)
  })

  it('缺 token 或後端判定失效：都只顯示同一句失效訊息', async () => {
    stubSupportBackend()
    renderRoutes('/reset-password')
    expect(screen.getByText(INVALID_RESET_LINK_MESSAGE)).toBeInTheDocument()
  })

  it('失效／過期／已使用的 token 回同一句，並不再保留 token', async () => {
    stubSupportBackend()
    stubMailApi({
      '/auth/password-resets': Response.json(
        { error: { code: 'auth.invalid_mail_token', message: 'x' } },
        { status: 400 },
      ),
    })
    window.history.replaceState(null, '', '/reset-password#token=gone')
    renderRoutes('/reset-password#token=gone')
    fill('a-long-new-password', 'a-long-new-password')
    expect(
      await screen.findByText(INVALID_RESET_LINK_MESSAGE),
    ).toBeInTheDocument()
  })
})

describe('驗證信箱頁', () => {
  it('開頁不送請求；按「確認這是我的信箱」才送出', async () => {
    stubSupportBackend()
    const calls = stubMailApi({
      '/auth/email-verifications': new Response(null, { status: 204 }),
    })
    window.history.replaceState(null, '', '/verify-email#token=v1')
    renderRoutes('/verify-email#token=v1')
    expect(calls).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '確認這是我的信箱' }))
    expect(await screen.findByText(/信箱已驗證/)).toBeInTheDocument()
    expect(calls[0].body).toEqual({ token: 'v1' })
  })

  it('沒有 token 顯示失效訊息與登入入口', () => {
    stubSupportBackend()
    renderRoutes('/verify-email')
    expect(screen.getByText(/這個連結已失效/)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '確認這是我的信箱' }),
    ).toBeNull()
  })
})
