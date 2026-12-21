// 需要登入的確認頁（#1210、#1211；AUT-R59、AUT-R60）：
// token 先進記憶體並從網址移除，按下按鈕才送出，並帶上本人輸入的密碼。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ConfirmEmailChangePage from './ConfirmEmailChangePage'
import ConfirmPasswordChangePage from './ConfirmPasswordChangePage'
import { discardHeldToken } from './mailToken'
import { CurrentUserProvider } from './useCurrentUser'
import { currentUserFixture } from '../testing/contractFixtures'

function stub(response: Response) {
  const calls: Array<{ url: string; body: unknown }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      // 確認信箱頁會重抓 /auth/me 顯示待確認信箱，不計入被測端點。
      if (String(input).endsWith('/auth/me'))
        return new Response(null, { status: 401 })
      calls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return response.clone()
    }),
  )
  return calls
}

function Probe() {
  const location = useLocation()
  return (
    <p data-testid="probe">
      {location.pathname}|{JSON.stringify(location.state)}
    </p>
  )
}

function renderAt(path: string, page: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CurrentUserProvider
        value={{ user: currentUserFixture(), clear: vi.fn() }}
      >
        <Routes>
          <Route path="/confirm" element={page} />
          <Route path="/settings" element={<Probe />} />
        </Routes>
      </CurrentUserProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  discardHeldToken()
  window.history.replaceState(null, '', '/')
})
afterEach(() => vi.unstubAllGlobals())

describe('確認變更信箱頁', () => {
  it('帶 token 與目前密碼送出，成功回設定頁', async () => {
    const calls = stub(new Response(null, { status: 204 }))
    window.history.replaceState(null, '', '/confirm#token=c1')
    renderAt('/confirm#token=c1', <ConfirmEmailChangePage />)
    expect(window.location.hash).toBe('')
    expect(calls).toHaveLength(0)
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認變更信箱' }))
    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('/settings'),
    )
    expect(calls[0].body).toEqual({
      token: 'c1',
      current_password: 'current-pass',
    })
  })

  it('token 失效顯示同一句失效訊息', async () => {
    stub(
      Response.json(
        { error: { code: 'auth.invalid_mail_token', message: 'x' } },
        { status: 400 },
      ),
    )
    window.history.replaceState(null, '', '/confirm#token=c2')
    renderAt('/confirm#token=c2', <ConfirmEmailChangePage />)
    fireEvent.change(screen.getByLabelText(/目前密碼/), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認變更信箱' }))
    expect(await screen.findByText(/這個連結已失效/)).toBeInTheDocument()
  })
})

describe('確認變更密碼頁', () => {
  it('設定新密碼後才送出，兩次不一致時不呼叫 API', async () => {
    const calls = stub(new Response(null, { status: 204 }))
    window.history.replaceState(null, '', '/confirm#token=p1')
    renderAt('/confirm#token=p1', <ConfirmPasswordChangePage />)
    fireEvent.change(screen.getByLabelText(/^新密碼/), {
      target: { value: 'a-long-new-password' },
    })
    fireEvent.change(screen.getByLabelText(/再輸入一次新密碼/), {
      target: { value: 'different-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '設定新密碼' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('不一致')
    expect(calls).toHaveLength(0)
    fireEvent.change(screen.getByLabelText(/再輸入一次新密碼/), {
      target: { value: 'a-long-new-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '設定新密碼' }))
    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('/settings'),
    )
    expect(calls[0].body).toEqual({
      token: 'p1',
      new_password: 'a-long-new-password',
    })
  })

  it('沒有 token 時只顯示失效訊息，沒有表單', () => {
    renderAt('/confirm', <ConfirmPasswordChangePage />)
    expect(screen.getByText(/這個連結已失效/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/^新密碼/)).toBeNull()
  })
})
