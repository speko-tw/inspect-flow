// 登入頁的求助入口與失敗分流（SUP-AC11、AC12）。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import LoginPage from './LoginPage'
import { currentUserFixture } from '../testing/contractFixtures'
import {
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'

function SupportProbe() {
  const location = useLocation()
  return (
    <p data-testid="support-probe">
      {JSON.stringify({ hash: location.hash, state: location.state })}
    </p>
  )
}

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route element={<LoginPage />} path="/login" />
        <Route element={<SupportProbe />} path="/support" />
        <Route element={<h1>登入後首頁</h1>} path="/sheets" />
      </Routes>
    </MemoryRouter>,
  )
}

function submit(password = 'wrong') {
  fireEvent.change(screen.getByLabelText('帳號名稱或 Email'), {
    target: { value: 'demo' },
  })
  fireEvent.change(screen.getByLabelText('密碼'), {
    target: { value: password },
  })
  fireEvent.click(screen.getByRole('button', { name: '登入' }))
}

function stubLogin(status: number | 'network') {
  const base = vi.mocked(globalThis.fetch)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/auth/login')) {
        if (status === 'network') throw new TypeError('offline')
        return new Response(JSON.stringify({ error: { code: 'x' } }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return base(input, init)
    }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SUP-AC11：求助列', () => {
  it('在密碼欄下方、登入鈕上方，連到 /support 並帶 from=/login', async () => {
    stubSupportBackend()
    const firstView = renderLogin()
    const help = screen.getByRole('link', { name: '忘記密碼？' })
    expect(help).toHaveAttribute('href', '/support#contact')
    expect(help).toHaveClass('auth-help__link')
    expect(screen.getAllByRole('link')).toHaveLength(2)
    expect(screen.queryByText(/請聯絡貴公司的系統管理員/)).toBeNull()
    fireEvent.click(help)
    const forgotProbe = await screen.findByTestId('support-probe')
    expect(JSON.parse(forgotProbe.textContent!)).toEqual({
      hash: '#contact',
      state: { from: '/login' },
    })
    firstView.unmount()
    renderLogin()
    const assistance = screen.getByRole('link', { name: '需要協助？' })
    expect(assistance).toHaveAttribute('href', '/support')
    expect(assistance).toHaveClass('auth-help__link')
    const password = screen.getByLabelText('密碼')
    const button = screen.getByRole('button', { name: '登入' })
    expect(
      password.compareDocumentPosition(help) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      help.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: '需要協助？' }))
    const probe = await screen.findByTestId('support-probe')
    expect(JSON.parse(probe.textContent!)).toEqual({
      hash: '',
      state: { from: '/login' },
    })
  })

  it('401：只顯示 AUT-R06 通用訊息，不揭露狀態或重複求助說明', async () => {
    stubSupportBackend()
    stubLogin(401)
    renderLogin()
    submit()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('帳號或密碼錯誤，請再試一次。')
    expect(alert.textContent).not.toMatch(/demo|聯絡窗口|暫時鎖定|帳號被停用/)
    expect(alert.querySelector('a')).toBeNull()
  })

  it.each([
    ['503', 503 as const, '伺服器暫時忙碌，請稍後再試。'],
    ['網路錯誤', 'network' as const, '無法連線到伺服器，請確認網路後再試。'],
    ['500', 500 as const, '無法連線到伺服器，請確認網路後再試。'],
  ])(
    '%s：各自保留簡短狀態訊息，不在錯誤框重複求助文字',
    async (_n, status, message) => {
      stubSupportBackend()
      stubLogin(status)
      renderLogin()
      submit()
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toContain(message)
      expect(alert.querySelector('a')).toBeNull()
    },
  )

  it('欄位空白的錯誤沒有任何連結', async () => {
    stubSupportBackend()
    renderLogin()
    fireEvent.click(screen.getByRole('button', { name: '登入' }))
    const alert = await screen.findByRole('alert')
    expect(alert.querySelector('a')).toBeNull()
    expect(screen.queryByRole('link', { name: '查看聯絡窗口' })).toBeNull()
    expect(screen.queryByRole('link', { name: '回報給開發商' })).toBeNull()
  })

  it('off：忘記密碼連到支援頁聯絡窗口，不預告之後會有', () => {
    stubSupportBackend()
    renderLogin()
    expect(screen.getByRole('link', { name: '忘記密碼？' })).toHaveAttribute(
      'href',
      '/support#contact',
    )
    expect(document.body.textContent).not.toMatch(/即將|之後會|敬請期待/)
  })

  it.each([
    ['on', null, null],
    ['dry-run', '此環境不會寄出實際郵件', null],
  ])(
    '%s：公開旗標為真時忘記密碼連到重設頁',
    async (_mode, notice, expectedNotice) => {
      stubSupportBackend({
        profile: {
          ...GENERIC_PROFILE_BODY,
          auth: {
            password_reset_enabled: true,
            mail_delivery_notice: notice,
          },
        },
      })
      renderLogin()
      const link = await screen.findByRole('link', { name: '忘記密碼？' })
      expect(link).toHaveAttribute('href', '/forgot-password')
      expect(document.body.textContent).not.toContain(
        '請聯絡貴公司的系統管理員',
      )
      if (expectedNotice) {
        expect(document.body.textContent).toContain(expectedNotice)
      } else {
        expect(document.body.textContent).not.toContain('不會寄出實際郵件')
      }
    },
  )
})

describe('SUP-AC12：登入頁不依賴新增 API', () => {
  it('profile 失敗時忘記密碼連到聯絡窗口，登入照常、沒有錯誤訊息', async () => {
    stubSupportBackend({ profile: 'server-error' })
    const base = vi.mocked(globalThis.fetch)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).endsWith('/auth/login')
          ? Response.json(currentUserFixture({ can_inspect_tasks: true }))
          : base(input, init),
      ),
    )
    renderLogin()
    expect(screen.queryByRole('alert')).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole('link', { name: '忘記密碼？' })).toHaveAttribute(
        'href',
        '/support#contact',
      ),
    )
    submit('right')
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: '登入後首頁' }),
      ).toBeInTheDocument(),
    )
  })

  it('LoginPage、SetupPage 沒有 import 支援頁本體', () => {
    for (const file of ['src/auth/LoginPage.tsx', 'src/setup/SetupPage.tsx']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(
        /from\s+['"](\.\.?\/)+support\//,
      )
    }
  })
})
