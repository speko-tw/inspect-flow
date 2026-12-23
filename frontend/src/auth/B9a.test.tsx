import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import LoginPage from './LoginPage'
import ChangePasswordPage from './ChangePasswordPage'
import AppearanceSettings from './AppearanceSettings'
import { CurrentUserProvider } from './useCurrentUser'
import SetupPage from '../setup/SetupPage'
import NotFoundPage from '../NotFoundPage'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { currentUserFixture } from '../testing/contractFixtures'

// B9a 僅驗呈現契約；認證、導向及維護 API 仍由既有測試驗證。
function backend(failure?: string) {
  const me = currentUserFixture()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (
        url.endsWith('/me/mail-preferences') ||
        url.endsWith('/admin/mail-notifications')
      ) {
        return Response.json({ overdue_email_enabled: true })
      }
      if (url.endsWith('/auth/me')) return Response.json(me)
      if (url.endsWith('/setup/status')) {
        return Response.json({ setup_required: true })
      }
      if (url.endsWith('/auth/password')) {
        return Response.json({ error: { code: failure } }, { status: 422 })
      }
      return new Response(null, { status: 404 })
    }),
  )
}

function settings() {
  return (
    <CurrentUserProvider
      value={{ user: currentUserFixture(), clear: vi.fn() }}
    >
      <ChangePasswordPage />
    </CurrentUserProvider>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('B9a 登入類呈現與當欄重驗', () => {
  it('登入保留空白帳號錯誤及另一欄輸入，合法後才清除', () => {
    backend()
    render(
      <DataMemoryRouter>
        <LoginPage />
      </DataMemoryRouter>,
    )
    const account = screen.getByLabelText('帳號名稱或 Email')
    const password = screen.getByLabelText('密碼')
    for (const input of [account, password]) {
      expect(input).toBeRequired()
      expect(input).toHaveAttribute('aria-required', 'true')
    }
    fireEvent.click(screen.getByRole('button', { name: '登入' }))
    fireEvent.change(account, { target: { value: ' ' } })
    expect(account).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(password, { target: { value: 'retained' } })
    expect(account).toHaveAttribute('aria-invalid', 'true')
    expect(password).toHaveValue('retained')
    fireEvent.change(account, { target: { value: 'valid' } })
    expect(account).toHaveAttribute('aria-invalid', 'false')
    expect(screen.queryByText('請輸入帳號名稱或 Email。')).toBeNull()
    expect(screen.getByRole('link', { name: '需要協助？' })).toHaveAttribute(
      'href',
      '/support',
    )
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('首次設定的退出先於前進；短密碼改成仍短時保留錯誤', async () => {
    backend()
    render(
      <DataMemoryRouter>
        <SetupPage />
      </DataMemoryRouter>,
    )
    fireEvent.change(await screen.findByLabelText('首次登入碼'), {
      target: { value: 'setup-code' },
    })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    const password = screen.getByLabelText('新密碼', { exact: true })
    fireEvent.change(password, { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: '設定密碼' }))
    fireEvent.change(password, { target: { value: 'shorter' } })
    expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/密碼長度必須介於/)).toBeVisible()
    const confirmation = screen.getByLabelText('再次輸入新密碼')
    fireEvent.change(confirmation, { target: { value: 'other' } })
    expect(password).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(password, { target: { value: 'long-enough' } })
    expect(password).toHaveAttribute('aria-invalid', 'false')
    expect(confirmation).toHaveValue('other')
    const previous = screen.getByRole('button', { name: '上一步' })
    const actions = previous.parentElement!
    expect(actions).toHaveClass('auth-actions')
    await waitFor(() =>
      expect(
        within(actions)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['上一步', '設定密碼']),
    )
    expect(password).toHaveAttribute('aria-required', 'true')
    expect(confirmation).toHaveAttribute('aria-required', 'true')
  })

  it('變更密碼只清除相符的確認錯誤，摘要同步且保留輸入', async () => {
    backend()
    render(<DataMemoryRouter>{settings()}</DataMemoryRouter>)
    const current = await screen.findByLabelText('目前密碼', { exact: true })
    const password = screen.getByLabelText('新密碼', { exact: true })
    const confirm = screen.getByLabelText('再輸入一次新密碼')
    fireEvent.change(current, { target: { value: 'old-password' } })
    fireEvent.change(password, { target: { value: 'new-password' } })
    fireEvent.change(confirm, { target: { value: 'different' } })
    fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))
    fireEvent.change(confirm, { target: { value: 'still-different' } })
    expect(confirm).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('不一致')
    fireEvent.change(confirm, { target: { value: 'new-password' } })
    expect(confirm).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(current).toHaveValue('old-password')
    for (const input of [current, password, confirm]) {
      expect(input).toHaveAttribute('aria-required', 'true')
    }
  })

  it('伺服器密碼錯誤修改後保留待驗證提示，不預測後端結果', async () => {
    backend('auth.password_invalid')
    render(<DataMemoryRouter>{settings()}</DataMemoryRouter>)
    fireEvent.change(
      await screen.findByLabelText('目前密碼', { exact: true }),
      {
        target: { value: 'old-password' },
      },
    )
    const password = screen.getByLabelText('新密碼', { exact: true })
    fireEvent.change(password, { target: { value: 'new-password' } })
    fireEvent.change(screen.getByLabelText('再輸入一次新密碼'), {
      target: { value: 'new-password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))
    await screen.findAllByText(
      '新密碼長度不符合規定。請設定 8～128 個字元後再試一次。',
    )
    fireEvent.change(password, { target: { value: 'another-password' } })
    expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(password).toHaveValue('another-password')
    expect(
      screen.getByText(/新密碼長度不符合規定.*待驗證/, {
        selector: '#change-password-new-error',
      }),
    ).toHaveTextContent('待驗證')
  })

  it('三態單選保留原生語意，只有選中選項有勾號', () => {
    backend()
    render(
      <DataMemoryRouter>
        <CurrentUserProvider
          value={{ user: currentUserFixture(), clear: vi.fn() }}
        >
          <AppearanceSettings />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(3)
    for (const radio of radios) {
      const check = radio.parentElement!.querySelector('.appearance-check')!
      expect(check).toHaveAttribute('aria-hidden', 'true')
      expect(check.textContent).toBe(radio === radios[0] ? '✓' : '')
    }
  })

  it('404 保留嵌入層級、返回目的地與單一補救連結', () => {
    render(
      <DataMemoryRouter>
        <main>
          <h1>專案</h1>
          <NotFoundPage embedded headingLevel={2} homeTo="/tasks" />
        </main>
      </DataMemoryRouter>,
    )
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      '找不到這個頁面',
    )
    const link = screen.getByRole('link', { name: '前往我的首頁' })
    expect(link).toHaveAttribute('href', '/tasks')
    expect(link).toHaveClass('btn-text')
  })
})
