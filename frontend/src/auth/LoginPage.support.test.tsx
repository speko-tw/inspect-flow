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
        <Route element={<h1>登入後首頁</h1>} path="/tasks" />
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
    renderLogin()
    const help = screen.getByText('忘記密碼或無法登入？', { exact: false })
    expect(help.closest('p')).toHaveTextContent(
      '忘記密碼或無法登入？請聯絡貴公司的系統管理員。',
    )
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

  it('401：通用訊息不變，錯誤框內有「查看聯絡窗口」連到 #contact', async () => {
    stubSupportBackend()
    stubLogin(401)
    renderLogin()
    submit()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('帳號或密碼錯誤，請再試一次。')
    expect(alert.textContent).toContain(
      '還是登入不了？可能是密碼不對、帳號被停用或暫時鎖定。請聯絡貴公司的系統管理員，查看聯絡窗口。',
    )
    expect(alert.textContent).not.toMatch(/demo|回報給開發商/)
    fireEvent.click(screen.getByRole('link', { name: '查看聯絡窗口' }))
    const probe = await screen.findByTestId('support-probe')
    expect(JSON.parse(probe.textContent!)).toEqual({
      hash: '#contact',
      state: { from: '/login' },
    })
  })

  it.each([
    ['503', 503 as const, '伺服器暫時忙碌，請稍後再試。'],
    ['網路錯誤', 'network' as const, '無法連線到伺服器，請確認網路後再試。'],
    ['500', 500 as const, '無法連線到伺服器，請確認網路後再試。'],
  ])(
    '%s：各自文案加「回報給開發商」連到 #report，沒有聯絡窗口連結',
    async (_n, status, message) => {
      stubSupportBackend()
      stubLogin(status)
      renderLogin()
      submit()
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toContain(message)
      expect(alert.textContent).toContain(
        '如果一直出現這個訊息（這不是帳號或密碼的問題），回報給開發商。',
      )
      expect(screen.queryByRole('link', { name: '查看聯絡窗口' })).toBeNull()
      fireEvent.click(screen.getByRole('link', { name: '回報給開發商' }))
      const probe = await screen.findByTestId('support-probe')
      expect(JSON.parse(probe.textContent!)).toEqual({
        hash: '#report',
        state: { from: '/login' },
      })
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

  it('off：只說請聯絡系統管理員，沒有重設連結，也不預告之後會有', () => {
    stubSupportBackend()
    renderLogin()
    expect(document.body.textContent).toContain('請聯絡貴公司的系統管理員')
    expect(
      screen.queryByRole('link', { name: '用 Email 重設密碼' }),
    ).toBeNull()
    expect(document.body.textContent).not.toMatch(/即將|之後會|敬請期待/)
  })

  it.each([
    ['on', null, null],
    ['dry-run', '此環境不會寄出實際郵件', '此環境不會寄出實際郵件'],
  ])(
    '%s：公開旗標為真時出現重設入口，並保留聯絡管理員的退路',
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
      const link = await screen.findByRole('link', {
        name: '用 Email 重設密碼',
      })
      expect(link).toHaveAttribute('href', '/forgot-password')
      expect(document.body.textContent).toContain('請聯絡貴公司的系統管理員')
      if (expectedNotice) {
        expect(document.body.textContent).toContain(expectedNotice)
      } else {
        expect(document.body.textContent).not.toContain('不會寄出實際郵件')
      }
    },
  )
})

describe('SUP-AC12：登入頁不依賴新增 API', () => {
  it('profile 失敗時登入照常、沒有錯誤訊息', async () => {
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
