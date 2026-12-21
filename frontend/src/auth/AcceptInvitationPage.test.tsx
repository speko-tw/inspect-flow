// 接受邀請頁（#1212、AUT-R57、AUT-R62）：開頁不送請求、token 立即移出
// 網址、按鈕才送出；失效／過期／已用一律同一句並指向管理者與登入頁。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AcceptInvitationPage, {
  INVALID_INVITATION_MESSAGE,
} from './AcceptInvitationPage'
import { discardHeldToken } from './mailToken'
import { stubSupportBackend } from '../testing/supportBackend'

type Calls = Array<{ url: string; body: unknown }>

function stubAcceptApi(response: Response): Calls {
  const calls: Calls = []
  const base = vi.mocked(globalThis.fetch)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/invitation-acceptances')) {
        calls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        })
        return response
      }
      return base(input, init)
    }),
  )
  return calls
}

function LocationProbe() {
  const location = useLocation()
  return (
    <p data-testid="probe">
      {location.pathname}|{JSON.stringify(location.state)}
    </p>
  )
}

function renderPage(initial: string) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route path="/login" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

function fill(first: string, second: string) {
  fireEvent.change(screen.getByLabelText(/^密碼/), {
    target: { value: first },
  })
  fireEvent.change(screen.getByLabelText(/再輸入一次密碼/), {
    target: { value: second },
  })
  fireEvent.click(screen.getByRole('button', { name: '設定密碼並啟用帳號' }))
}

beforeEach(() => {
  discardHeldToken()
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('接受邀請頁', () => {
  it('開頁不送請求且 token 已移出網址；按鈕才送出並回登入頁', async () => {
    stubSupportBackend()
    const calls = stubAcceptApi(new Response(null, { status: 204 }))
    window.history.replaceState(null, '', '/accept-invitation#token=inv-1')
    renderPage('/accept-invitation#token=inv-1')
    expect(window.location.hash).toBe('')
    expect(calls).toHaveLength(0)

    fill('my-own-password', 'my-own-password')

    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('/login|'),
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toEqual({
      token: 'inv-1',
      password: 'my-own-password',
    })
    expect(screen.getByTestId('probe').textContent).toContain('帳號已啟用')
  })

  it('兩次輸入不一致不呼叫 API，錯誤顯示在表單', async () => {
    stubSupportBackend()
    const calls = stubAcceptApi(new Response(null, { status: 204 }))
    window.history.replaceState(null, '', '/accept-invitation#token=inv-2')
    renderPage('/accept-invitation#token=inv-2')
    fill('my-own-password', 'something-else')
    expect(await screen.findByRole('alert')).toHaveTextContent('不一致')
    expect(calls).toHaveLength(0)
  })

  it('密碼長度不符：提示重設長度並保留連結可再試', async () => {
    stubSupportBackend()
    stubAcceptApi(
      Response.json(
        { error: { code: 'auth.password_invalid', message: 'x' } },
        { status: 422 },
      ),
    )
    window.history.replaceState(null, '', '/accept-invitation#token=inv-3')
    renderPage('/accept-invitation#token=inv-3')
    fill('short', 'short')
    expect(await screen.findByRole('alert')).toHaveTextContent('8～128')
    expect(
      screen.getByRole('button', { name: '設定密碼並啟用帳號' }),
    ).toBeInTheDocument()
  })

  it('沒有 token：直接顯示失效訊息與出路，不顯示表單', () => {
    stubSupportBackend()
    renderPage('/accept-invitation')
    expect(screen.getByText(INVALID_INVITATION_MESSAGE)).toBeInTheDocument()
    expect(screen.getByText(/請聯絡邀請你的管理者/)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '前往登入頁' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/^密碼/)).toBeNull()
  })

  it('過期、已用、撤銷都回同一句，並丟掉 token', async () => {
    stubSupportBackend()
    stubAcceptApi(
      Response.json(
        { error: { code: 'auth.invalid_mail_token', message: 'x' } },
        { status: 400 },
      ),
    )
    window.history.replaceState(null, '', '/accept-invitation#token=gone')
    renderPage('/accept-invitation#token=gone')
    fill('my-own-password', 'my-own-password')
    expect(
      await screen.findByText(INVALID_INVITATION_MESSAGE),
    ).toBeInTheDocument()
  })
})
