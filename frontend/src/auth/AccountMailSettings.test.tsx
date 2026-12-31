// 設定頁的信箱與郵件確認版變更密碼（#1210、#1211；AUT-R59～R61）：
// 驗證措辭依伺服器回應（dry-run 不說已寄出）、新密碼不在這一頁收、
// 錯誤碼各有白話訊息。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HttpTimeoutError } from '../http'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AccountEmailSection from './AccountEmailSection'
import MailPasswordChange from './MailPasswordChange'
import { CurrentUserProvider } from './useCurrentUser'
import type { CurrentUser } from './api'
import { currentUserFixture } from '../testing/contractFixtures'
import { waitForFocus } from '../testing/focus'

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

  it('變更信箱預設收合；展開後聚焦第一欄，取消後回到觸發鈕', async () => {
    renderWith(unverified, <AccountEmailSection />)
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    const emailSection = screen.getByRole('region', { name: '登入信箱' })
    expect(emailSection.querySelector('h2')).toHaveTextContent('登入信箱')
    expect(screen.getByText('尚未驗證')).toBeVisible()
    expect(emailSection.querySelectorAll('button.btn-primary')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '寄驗證信' })).toHaveClass(
      'btn-primary',
    )

    const trigger = screen.getByRole('button', { name: '變更登入信箱' })
    fireEvent.click(trigger)
    const emailField = screen.getByLabelText('新信箱')
    await waitForFocus(emailField)
    expect(emailField).toBeRequired()
    expect(emailField).toHaveAttribute('autocomplete', 'email')
    const passwordField = screen.getByLabelText('目前密碼')
    expect(passwordField).toBeRequired()
    expect(passwordField).toHaveAttribute('autocomplete', 'current-password')
    expect(emailSection.querySelectorAll('button.btn-primary')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '寄出確認信' })).toHaveClass(
      'btn-primary',
    )
    expect(screen.getByRole('button', { name: '取消變更信箱' })).toHaveClass(
      'btn-secondary',
    )

    fireEvent.click(screen.getByRole('button', { name: '取消變更信箱' }))
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    expect(screen.getByRole('button', { name: '變更登入信箱' })).toHaveFocus()
  })

  it('dirty變更信箱取消時先確認；繼續編輯保留草稿，確認捨棄才收合', async () => {
    renderWith(unverified, <AccountEmailSection />)
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    fireEvent.change(screen.getByLabelText('新信箱'), {
      target: { value: 'next@example.com' },
    })
    fireEvent.change(screen.getByLabelText('目前密碼'), {
      target: { value: 'current-pass' },
    })

    fireEvent.click(screen.getByRole('button', { name: '取消變更信箱' }))
    expect(
      await screen.findByRole('heading', {
        name: '捨棄未儲存的信箱變更？',
      }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('新信箱')).toHaveValue('next@example.com')
    expect(screen.getByLabelText('目前密碼')).toHaveValue('current-pass')

    fireEvent.click(screen.getByRole('button', { name: '取消變更信箱' }))
    fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    expect(screen.getByRole('button', { name: '變更登入信箱' })).toHaveFocus()
  })

  it('乾跑說明保留完整句子且標點間沒有額外空格', () => {
    renderWith(unverified, <AccountEmailSection simulated />)
    expect(
      screen.getByText(/此環境不會寄出實際郵件：下面的操作/).textContent,
    ).toBe(
      '此環境不會寄出實際郵件：下面的操作只會記錄模擬結果，不會收到信，' +
        '信箱也不會真的變更。需要處理請找系統管理員。',
    )
  })

  it('寄出確認信等待回應時停用按鈕並阻止重複送出', async () => {
    let release!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => {
      release = resolve
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/email-change-requests')) return pending
      return Response.json(unverified)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderWith(unverified, <AccountEmailSection simulated />)
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    fireEvent.change(screen.getByLabelText('新信箱'), {
      target: { value: 'next@example.com' },
    })
    fireEvent.change(screen.getByLabelText('目前密碼'), {
      target: { value: 'current-pass' },
    })

    const submit = screen.getByRole('button', { name: '寄出確認信' })
    fireEvent.click(submit)
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/email-change-requests'),
      ),
    ).toHaveLength(1)

    release(Response.json({ delivery: 'simulated' }, { status: 202 }))
    const simulatedMessage = await screen.findByText(/信箱不會變更/)
    expect(simulatedMessage).toBeVisible()
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    expect(screen.queryByText(/待確認的新信箱/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    expect(screen.getByLabelText('新信箱')).toHaveValue('')
    expect(screen.getByLabelText('目前密碼')).toHaveValue('')
    expect(simulatedMessage).toBeVisible()
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/email-change-requests'),
      ),
    ).toHaveLength(1)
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
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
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

  it('queued成功後收合、顯示待確認新信箱並保留訊息，重開為空草稿', async () => {
    const dirty = vi.fn()
    const calls = stubApi({
      '/auth/email-change-requests': Response.json(
        { delivery: 'queued' },
        { status: 202 },
      ),
    })
    renderWith(unverified, <AccountEmailSection onDirtyChange={dirty} />)
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    fireEvent.change(screen.getByLabelText('新信箱'), {
      target: { value: 'next@example.com' },
    })
    fireEvent.change(screen.getByLabelText('目前密碼'), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認信' }))

    const result = await screen.findByText(/已寄確認連結到新信箱/)
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    expect(result.closest('form')).toBeNull()
    expect(screen.getByText(/待確認的新信箱：next@example\.com/)).toBeVisible()
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toEqual({
      current_password: 'current-pass',
      email: 'next@example.com',
    })
    // 結果文字先上畫面，未存狀態由之後的 effect 通知，須等它送達。
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false))

    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    expect(screen.getByLabelText('新信箱')).toHaveValue('')
    expect(screen.getByLabelText('目前密碼')).toHaveValue('')
    expect(screen.getByText(/已寄確認連結到新信箱/)).toBeVisible()
    expect(calls).toHaveLength(1)
  })

  it('結果逾時後可收合，保留不確定說明並鎖住再次寄送', async () => {
    const requests: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/auth/email-change-requests')) {
          requests.push(url)
          throw new HttpTimeoutError('POST')
        }
        if (url.endsWith('/auth/me')) return Response.json(unverified)
        return Response.json({}, { status: 404 })
      }),
    )
    renderWith(unverified, <AccountEmailSection />)
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    fireEvent.change(screen.getByLabelText('新信箱'), {
      target: { value: 'next@example.com' },
    })
    fireEvent.change(screen.getByLabelText('目前密碼'), {
      target: { value: 'current-pass' },
    })
    fireEvent.click(screen.getByRole('button', { name: '寄出確認信' }))
    const message = await screen.findByText(/還不確定是否已完成/)
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    expect(screen.getByRole('button', { name: '變更登入信箱' })).toBeVisible()
    expect(message).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
    expect(screen.getByLabelText('新信箱')).toHaveValue('')
    expect(screen.getByLabelText('目前密碼')).toHaveValue('')
    expect(screen.getByRole('button', { name: '寄出確認信' })).toBeDisabled()
    const email = screen.getByLabelText('新信箱')
    const password = screen.getByLabelText('目前密碼')
    expect(email).not.toHaveAttribute('aria-invalid', 'true')
    expect(password).not.toHaveAttribute('aria-invalid', 'true')
    expect(message).toBeVisible()
    expect(requests).toHaveLength(1)

    const cancel = screen.getByRole('button', { name: '取消變更信箱' })
    expect(cancel).toBeEnabled()
    fireEvent.click(cancel)
    expect(screen.queryByLabelText('新信箱')).toBeNull()
    expect(message).toBeVisible()
    expect(requests).toHaveLength(1)
  })

  it('現密碼錯誤顯示白話訊息', async () => {
    stubApi({
      '/auth/email-change-requests': Response.json(
        { error: { code: 'auth.current_password_incorrect', message: 'x' } },
        { status: 400 },
      ),
    })
    renderWith(unverified, <AccountEmailSection />)
    fireEvent.click(screen.getByRole('button', { name: '變更登入信箱' }))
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
    await waitForFocus(field)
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
