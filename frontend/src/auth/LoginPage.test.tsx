import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import LoginPage from './LoginPage'
import LogoutButton from './LogoutButton'
import RequireAuth from './RequireAuth'
import { resetSessionMemory } from './sessionMemory'
import { ROUTES } from '../routes'
import { deferred, expectImeEnterIgnored } from '../testing/submitGuard'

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

beforeEach(resetSessionMemory)

const GENERIC_ERROR_MESSAGE = '帳號或密碼錯誤，請再試一次。'
const BUSY_ERROR_MESSAGE = '伺服器暫時忙碌，請稍後再試。'
const NETWORK_ERROR_MESSAGE = '無法連線到伺服器，請確認網路後再試。'

/** 登入頁載入時還會讀公開的部署 profile；登入請求要另外挑出來看。 */
function loginCalls(mock: { mock: { calls: unknown[][] } }) {
  return mock.mock.calls.filter(
    ([input]) =>
      typeof input === 'string' && input.endsWith('/api/v1/auth/login'),
  )
}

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
      <Route path="/" element={<h1>首頁</h1>} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path={ROUTES.fieldTasks.path}
        element={
          <RequireAuth>
            <ProtectedPage />
          </RequireAuth>
        }
      />
    </Routes>
  )
}

function fillAndSubmit(account: string, password: string) {
  fireEvent.change(screen.getByLabelText('帳號名稱或 Email'), {
    target: { value: account },
  })
  fireEvent.change(screen.getByLabelText('密碼'), {
    target: { value: password },
  })
  fireEvent.click(screen.getByRole('button', { name: '登入' }))
}

describe.each([['登入頁', '/api/v1/auth/login']])(
  '%s 共用表單',
  (_name, endpoint) => {
    function fill() {
      fireEvent.change(screen.getByLabelText('帳號名稱或 Email'), {
        target: { value: 'user@example.com' },
      })
      fireEvent.change(screen.getByLabelText('密碼'), {
        target: { value: 'correct-password' },
      })
    }

    it('真實頁面 pending 時只送一次並停用按鈕', async () => {
      const gate = deferred<Response>()
      const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
        requestUrl(input).endsWith(endpoint)
          ? gate.promise
          : new Response(null, { status: 401 }),
      )
      vi.stubGlobal('fetch', fetchMock)
      render(
        <MemoryRouter initialEntries={['/login']}>
          <TestApp />
        </MemoryRouter>,
      )
      fill()
      const button = screen.getByRole('button', { name: '登入' })
      fireEvent.click(button)
      fireEvent.submit(button.closest('form')!)
      expect(button).toBeDisabled()
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          requestUrl(input).endsWith(endpoint),
        ),
      ).toHaveLength(1)
      gate.resolve(
        jsonResponse({ error: { code: 'auth.invalid_credentials' } }, 401),
      )
      await screen.findByRole('alert')
    })

    it('IME Enter 不送出真實登入 API', () => {
      const fetchMock = vi.fn(async () => new Response(null, { status: 401 }))
      vi.stubGlobal('fetch', fetchMock)
      render(
        <MemoryRouter initialEntries={['/login']}>
          <TestApp />
        </MemoryRouter>,
      )
      const input = screen.getByLabelText('帳號名稱或 Email')
      expectImeEnterIgnored(input)
      expect(loginCalls(fetchMock)).toHaveLength(0)
    })

    it('API 失敗後可再次送出', async () => {
      let fail = true
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        if (requestUrl(input).endsWith(endpoint)) {
          return fail
            ? jsonResponse(
                { error: { code: 'auth.invalid_credentials' } },
                401,
              )
            : jsonResponse(CURRENT_USER)
        }
        return new Response(null, { status: 401 })
      })
      vi.stubGlobal('fetch', fetchMock)
      render(
        <MemoryRouter initialEntries={['/login']}>
          <TestApp />
        </MemoryRouter>,
      )
      fill()
      const button = screen.getByRole('button', { name: '登入' })
      fireEvent.click(button)
      await screen.findByRole('alert')
      fail = false
      fireEvent.click(button)
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.filter(([input]) =>
            requestUrl(input).endsWith(endpoint),
          ),
        ).toHaveLength(2),
      )
    })
  },
)

describe('LoginPage 認證失敗與忙碌提示（AUT-AC29、#258）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('帳密錯誤（401）時顯示不變的通用訊息，並附聯絡窗口連結', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: { code: 'auth.invalid_credentials' } }, 401),
      ),
    )

    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    fillAndSubmit('user@example.com', 'wrong-password')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent?.startsWith(GENERIC_ERROR_MESSAGE)).toBe(true)
    expect(alert).not.toHaveTextContent('還是登入不了？')
    expect(screen.getByRole('link', { name: '需要協助？' })).toBeVisible()
  })

  it('其他失敗原因（500）當成連不上伺服器，附回報連結', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    )

    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    fillAndSubmit('user@example.com', 'anything')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent?.startsWith(NETWORK_ERROR_MESSAGE)).toBe(true)
    expect(alert).not.toHaveTextContent('回報給開發商')
    expect(screen.getByRole('link', { name: '需要協助？' })).toBeVisible()
    expect(alert).toHaveClass('shared-form-error')
    await waitFor(() => expect(alert).toHaveFocus())
  })

  it('伺服器忙碌（503）顯示稍後再試而非帳密錯誤', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: { code: 'server.temporarily_unavailable' } },
          503,
        ),
      ),
    )

    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    fillAndSubmit('user@example.com', 'anything')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent?.startsWith(BUSY_ERROR_MESSAGE)).toBe(true)
    expect(alert).not.toHaveTextContent('回報給開發商')
    expect(screen.getByRole('link', { name: '需要協助？' })).toBeVisible()
    expect(alert.textContent).not.toContain(GENERIC_ERROR_MESSAGE)
    expect(alert).toHaveClass('shared-form-error')
    await waitFor(() => expect(alert).toHaveFocus())
  })

  it('網路錯誤顯示可聚焦的表單層錯誤', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down')
      }),
    )
    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    fillAndSubmit('user@example.com', 'anything')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(NETWORK_ERROR_MESSAGE)
    expect(alert).toHaveClass('shared-form-error')
    expect(screen.getByLabelText('密碼')).toHaveAttribute(
      'aria-invalid',
      'false',
    )
    await waitFor(() => expect(alert).toHaveFocus())
  })

  it('本體不合法（422）屬非 401，顯示連不上伺服器的訊息', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: { code: 'validation_error' } }, 422),
      ),
    )

    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    fillAndSubmit('not-an-email', 'password')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent?.startsWith(NETWORK_ERROR_MESSAGE)).toBe(true)
  })

  it('密碼欄位的 type 為 password', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    expect(screen.getByLabelText('密碼')).toHaveAttribute('type', 'password')
  })

  it('登入欄位有必填標示，伺服器錯誤顯示在表單層並聚焦', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: { code: 'auth.invalid_credentials' } }, 401),
      ),
    )

    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    const account = screen.getByLabelText('帳號名稱或 Email')
    const password = screen.getByLabelText('密碼')
    expect(
      document.querySelector('label[for="login-account"] .required-mark'),
    ).toBeInTheDocument()
    expect(
      document.querySelector('label[for="login-password"] .required-mark'),
    ).toBeInTheDocument()

    fillAndSubmit('user@example.com', 'wrong-password')

    const error = await screen.findByRole('alert')
    expect(error).toHaveClass('shared-form-error')
    expect(error).toHaveAttribute('tabindex', '-1')
    await waitFor(() => expect(error).toHaveFocus())

    fireEvent.change(password, { target: { value: 'corrected-password' } })
    expect(account).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('相同的空白驗證錯誤再次送出時仍回焦帳號欄', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )
    const account = screen.getByLabelText('帳號名稱或 Email')
    const submit = screen.getByRole('button', { name: '登入' })

    fireEvent.click(submit)
    const firstError = await screen.findByRole('alert')
    await waitFor(() => expect(account).toHaveFocus())
    const focus = vi.fn()
    account.addEventListener('focus', focus)
    fireEvent.submit(account.closest('form')!)

    expect(screen.getByRole('alert')).toBe(firstError)
    await waitFor(() => expect(focus).toHaveBeenCalledOnce())
    expect(account).toHaveFocus()
    expect(loginCalls(fetchMock)).toHaveLength(0)
  })

  it('空白必填欄位會就地提示，不送出登入請求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: '登入' }))

    const account = screen.getByLabelText('帳號名稱或 Email')
    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent('請輸入帳號名稱或 Email。')
    expect(account).toHaveAttribute('aria-describedby', error.id)
    await waitFor(() => expect(account).toHaveFocus())
    expect(loginCalls(fetchMock)).toHaveLength(0)
  })
})

describe('登入欄位為「帳號名稱或 Email」（AUT-R29、AUT-AC65）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('欄位是 text 且 autocomplete 為 username', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <TestApp />
      </MemoryRouter>,
    )

    const input = screen.getByLabelText('帳號名稱或 Email')
    expect(input).toHaveAttribute('type', 'text')
    expect(input).toHaveAttribute('autocomplete', 'username')
  })

  it.each(['anna.deng', 'anna.deng@demo.example'])(
    '輸入 %s 原樣送出到登入 API',
    async (account) => {
      const fetchMock = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = requestUrl(input)
          if (url.endsWith('/api/v1/auth/login') && init?.method === 'POST') {
            return jsonResponse(CURRENT_USER)
          }
          return new Response(null, { status: 401 })
        },
      )
      vi.stubGlobal('fetch', fetchMock)

      render(
        <MemoryRouter
          initialEntries={[
            { pathname: '/login', state: { from: '/protected' } },
          ]}
        >
          <TestApp />
        </MemoryRouter>,
      )

      fillAndSubmit(account, 'correct-password')

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalled()
      })
      const loginCall = fetchMock.mock.calls.find(([input]) =>
        requestUrl(input).endsWith('/api/v1/auth/login'),
      )
      expect(JSON.parse(loginCall?.[1]?.body as string)).toEqual({
        login: account,
        password: 'correct-password',
      })
    },
  )
})

describe('登入不儲存憑證，登出會清狀態並導向 /login（AUT-AC30）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('完成登入、瀏覽、登出，只快取外觀且不自設認證標頭', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    let loggedIn = false

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input)
        const method = init?.method ?? 'GET'

        if (url.endsWith('/api/v1/auth/me')) {
          return loggedIn
            ? jsonResponse(CURRENT_USER)
            : new Response(null, { status: 401 })
        }
        if (url.endsWith('/api/v1/auth/login') && method === 'POST') {
          loggedIn = true
          return jsonResponse(CURRENT_USER)
        }
        if (url.endsWith('/api/v1/auth/logout') && method === 'POST') {
          loggedIn = false
          return new Response(null, { status: 204 })
        }

        throw new Error(`unexpected fetch: ${method} ${url}`)
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/login',
            state: { from: ROUTES.fieldTasks.path },
          },
        ]}
      >
        <TestApp />
      </MemoryRouter>,
    )

    fillAndSubmit('user@example.com', 'correct-password')

    // 瀏覽已登入的畫面。
    await screen.findByRole('heading', { name: '受保護頁面' })
    const loginCall = fetchMock.mock.calls.find(([input]) =>
      requestUrl(input).endsWith('/api/v1/auth/login'),
    )
    expect(loginCall).toBeDefined()
    expect(JSON.parse(loginCall?.[1]?.body as string)).toEqual({
      login: 'user@example.com',
      password: 'correct-password',
    })

    // 登出。
    fireEvent.click(screen.getByRole('button', { name: '登出' }))

    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { name: '受保護頁面' }),
      ).not.toBeInTheDocument()
    })
    await screen.findByRole('heading', { name: '登入' })

    // AUT-R55：僅允許非敏感三態，仍禁止任何登入資訊或 sessionStorage。
    expect(setItemSpy).toHaveBeenCalled()
    for (const [index, call] of setItemSpy.mock.calls.entries()) {
      expect(call).toEqual(['inspectflow.appearance', 'system'])
      expect(setItemSpy.mock.contexts[index]).toBe(window.localStorage)
    }

    expect(fetchMock.mock.calls.length).toBeGreaterThan(0)
    for (const call of fetchMock.mock.calls) {
      const init = call[1] as RequestInit | undefined
      expect(init?.credentials ?? 'same-origin').toBe('same-origin')

      const headers = (init?.headers ?? {}) as Record<string, string>
      for (const headerName of Object.keys(headers)) {
        const normalized = headerName.toLowerCase()
        expect(normalized).not.toBe('authorization')
        expect(normalized).not.toBe('cookie')
      }
    }

    const calledUrls = fetchMock.mock.calls.map(([input]) =>
      requestUrl(input as RequestInfo | URL),
    )
    expect(calledUrls.some((url) => url.endsWith('/api/v1/auth/logout'))).toBe(
      true,
    )
  })
})
