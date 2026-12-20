// 登出 API 失敗時，`LogoutButton` 不應清掉前端狀態或導向
// `/login`（見 `LogoutButton.tsx` 與 `api.ts` 的 `logout`）。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import LogoutButton from './LogoutButton'
import RequireAuth from './RequireAuth'
import { NAV_LABELS } from '../layout/navigationLabels'
import { projectItemDraftKey } from '../shared/projectItemDraftStorage'

const CURRENT_USER = {
  id: 'u1',
  username: 'user',
  email: 'user@example.com',
  name_en: 'Test User',
  name_zh: '測試使用者',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
  must_change_password: false,
  has_office_access: false,
  has_field_access: true,
  can_inspect_tasks: true,
  has_template_access: false,
}

const ERROR_MESSAGE = '登出失敗，請再試一次。'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input
  }
  if (input instanceof URL) {
    return input.toString()
  }
  return input.url
}

function ProtectedPage() {
  return (
    <main>
      <h1>受保護頁面</h1>
      <LogoutButton />
    </main>
  )
}

function TestApp() {
  return (
    <Routes>
      <Route path="/login" element={<h1>登入</h1>} />
      <Route
        path="/protected"
        element={
          <RequireAuth>
            <ProtectedPage />
          </RequireAuth>
        }
      />
    </Routes>
  )
}

describe('登出失敗時保留登入狀態（PR #164 review）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('登出 API 回 500 時不導向 /login，顯示錯誤訊息且可再按', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input)
        const method = init?.method ?? 'GET'

        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse(CURRENT_USER)
        }
        if (url.endsWith('/api/v1/auth/logout') && method === 'POST') {
          return new Response(null, { status: 500 })
        }

        throw new Error(`unexpected fetch: ${method} ${url}`)
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter initialEntries={['/protected']}>
        <TestApp />
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: '受保護頁面' })

    const button = screen.getByRole('button', { name: NAV_LABELS.logout })
    fireEvent.click(button)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(ERROR_MESSAGE)

    expect(
      screen.queryByRole('heading', { name: '登入' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '受保護頁面' })).toBeVisible()

    await waitFor(() => {
      expect(button).not.toBeDisabled()
    })
  })

  it('fetch 拋網路錯誤時不導向 /login，顯示錯誤訊息且可再按', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input)
        const method = init?.method ?? 'GET'

        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse(CURRENT_USER)
        }
        if (url.endsWith('/api/v1/auth/logout') && method === 'POST') {
          throw new TypeError('Failed to fetch')
        }

        throw new Error(`unexpected fetch: ${method} ${url}`)
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter initialEntries={['/protected']}>
        <TestApp />
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: '受保護頁面' })

    const button = screen.getByRole('button', { name: NAV_LABELS.logout })
    fireEvent.click(button)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(ERROR_MESSAGE)

    expect(
      screen.queryByRole('heading', { name: '登入' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '受保護頁面' })).toBeVisible()

    await waitFor(() => {
      expect(button).not.toBeDisabled()
    })
  })

  it('登出成功才清除專案項目草稿，並保留其他本機資料', async () => {
    localStorage.setItem(projectItemDraftKey('p1', 'u1'), '{"savedAt":1}')
    localStorage.setItem('unrelated-setting', 'keep')
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      if (url.endsWith('/api/v1/auth/me')) return jsonResponse(CURRENT_USER)
      if (url.endsWith('/api/v1/auth/logout'))
        return new Response(null, { status: 204 })
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter initialEntries={['/protected']}>
        <TestApp />
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: '受保護頁面' })
    fireEvent.click(screen.getByRole('button', { name: NAV_LABELS.logout }))

    await screen.findByRole('heading', { name: '登入' })
    expect(localStorage.getItem(projectItemDraftKey('p1', 'u1'))).toBeNull()
    expect(localStorage.getItem('unrelated-setting')).toBe('keep')
  })

  it('成功登出時本機草稿清理失敗不阻止清除登入狀態', async () => {
    localStorage.setItem(projectItemDraftKey('p1', 'u1'), '{"savedAt":1}')
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      if (url.endsWith('/api/v1/auth/me')) return jsonResponse(CURRENT_USER)
      if (url.endsWith('/api/v1/auth/logout'))
        return new Response(null, { status: 204 })
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter initialEntries={['/protected']}>
        <TestApp />
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: '受保護頁面' })
    fireEvent.click(screen.getByRole('button', { name: NAV_LABELS.logout }))

    expect(await screen.findByRole('heading', { name: '登入' })).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
