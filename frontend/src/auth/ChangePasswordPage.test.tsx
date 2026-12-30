// 變更密碼頁的頁面行為（AUT-AC42）：兩次新密碼不一致時不呼叫
// API、三個錯誤碼各顯示不同訊息、三個密碼欄位的 type 都是
// password；另外驗證本頁在 `RequireAuth` 內仍可用 `LogoutButton`
// 登出（AUT-R30、AUT-R33）。頁面需要 `RequireAuth` 提供的
// `useCurrentUser` context 才能渲染 `LogoutButton`，因此這裡的
// 替身沿用 `LogoutButton.test.tsx` 的寫法，連同
// `/api/v1/auth/me` 一併模擬。

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import App from '../App'
import ChangePasswordPage from './ChangePasswordPage'
import RequireAuth from './RequireAuth'
import { preloadLazyRoutes } from '../testing/preloadRoutes'
import { deferred, expectImeEnterIgnored } from '../testing/submitGuard'
import { waitForFocus } from '../testing/focus'

const TEMP_PASSWORD_USER = {
  id: 'u1',
  username: 'user',
  email: 'user@example.com',
  name_en: 'Test User',
  name_zh: '測試使用者',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
  must_change_password: true,
  has_office_access: false,
  has_field_access: true,
  can_inspect_tasks: true,
  has_template_access: false,
  can_browse_templates: false,
  can_manage_template_library: false,
  can_create_project: false,
  has_project_access: false,
}
const NO_FEATURE_USER = {
  ...TEMP_PASSWORD_USER,
  must_change_password: false,
  has_field_access: false,
  can_inspect_tasks: false,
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

function renderPage(entries = ['/settings'], initialIndex?: number) {
  return render(
    <DataMemoryRouter initialEntries={entries} initialIndex={initialIndex}>
      <Routes>
        <Route path="/" element={<h1>首頁</h1>} />
        <Route path="/login" element={<h1>登入</h1>} />
        <Route path="/other" element={<h1>其他頁</h1>} />
        <Route
          path="/settings"
          element={
            <RequireAuth>
              <ChangePasswordPage />
            </RequireAuth>
          }
        />
        <Route path="/test-nav" element={<TestPasswordNavigation />} />
      </Routes>
      <TestPasswordNavigation />
    </DataMemoryRouter>,
  )
}

function TestPasswordNavigation() {
  const navigate = useNavigate()
  return (
    <>
      <Link to="/other">離開變更密碼</Link>
      <button onClick={() => navigate(-1)} type="button">
        密碼頁上一頁
      </button>
      <button onClick={() => navigate(1)} type="button">
        密碼頁下一頁
      </button>
    </>
  )
}

async function renderReadyPage() {
  renderPage()
  await screen.findByRole('heading', { name: '請先設定新密碼' })
  expect(screen.getByLabelText('臨時密碼')).toBeVisible()
  expect(
    screen.queryByText(
      '你用的是系統管理員提供的臨時密碼，設定自己的密碼後才能繼續使用。',
    ),
  ).toBeNull()
  expect(screen.getByRole('group', { name: '密碼資料' })).toHaveTextContent(
    '請輸入臨時密碼，再設定自己的新密碼，完成後才能繼續使用。',
  )
}

describe('全無權限帳號的設定落點（role-tasks.md）', () => {
  it('變更密碼後留在設定頁，並可返回歡迎頁', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      if (url.endsWith('/api/v1/auth/me')) return jsonResponse(NO_FEATURE_USER)
      if (url.endsWith('/api/v1/auth/password')) {
        return new Response(null, { status: 204 })
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await screen.findByRole('heading', { name: '個人設定' })
    expect(await screen.findByLabelText('目前密碼')).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).toBeNull()
    expect(screen.getByRole('link', { name: '返回歡迎使用' })).toHaveAttribute(
      'href',
      '/welcome',
    )
    fireEvent.change(screen.getByLabelText(/^(目前密碼|臨時密碼)$/), {
      target: { value: 'old-password' },
    })
    fireEvent.change(screen.getByLabelText('新密碼'), {
      target: { value: 'new-password-123' },
    })
    fireEvent.change(screen.getByLabelText('再輸入一次新密碼'), {
      target: { value: 'new-password-123' },
    })
    fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))

    expect(await screen.findByText('密碼已變更。')).toBeVisible()
    expect(screen.getByRole('heading', { name: '個人設定' })).toBeVisible()
    const form = screen
      .getByRole('button', { name: '變更密碼' })
      .closest('form') as HTMLFormElement
    expect(within(form).getByRole('status')).toHaveTextContent('密碼已變更。')
  })

  it('顯示尚未開通功能的說明並保留變更密碼表單', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          ...TEMP_PASSWORD_USER,
          has_field_access: false,
          can_inspect_tasks: false,
          has_office_access: false,
          has_template_access: false,
          can_browse_templates: false,
          can_manage_template_library: false,
          has_project_access: false,
          can_create_project: false,
        }),
      ),
    )
    renderPage()

    await screen.findByRole('heading', { name: '請先設定新密碼' })
    expect(screen.getByRole('status')).toHaveTextContent(
      '你的帳號尚未開通任何功能，請洽系統管理員開通。',
    )
    expect(screen.getByLabelText(/^(目前密碼|臨時密碼)$/)).toBeVisible()
  })

  it('顯示密碼勾選同時切換三個欄位，取消後恢復隱藏', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(TEMP_PASSWORD_USER)),
    )
    renderPage()
    const toggle = await screen.findByRole('checkbox', { name: '顯示密碼' })
    const fields = [
      'change-password-current',
      'change-password-new',
      'change-password-confirm',
    ].map((id) => document.getElementById(id)!)
    fields.forEach((field) =>
      expect(field).toHaveAttribute('type', 'password'),
    )
    fireEvent.click(toggle)
    fields.forEach((field) => expect(field).toHaveAttribute('type', 'text'))
    fireEvent.click(toggle)
    fields.forEach((field) =>
      expect(field).toHaveAttribute('type', 'password'),
    )
  })

  it('沒有功能權限的臨時密碼帳號只顯示一次密碼說明', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          ...NO_FEATURE_USER,
          must_change_password: true,
        }),
      ),
    )
    renderPage()

    await screen.findByRole('heading', { name: '請先設定新密碼' })
    expect(
      screen.queryByText(
        '你用的是系統管理員提供的臨時密碼，設定自己的密碼後才能繼續使用。',
      ),
    ).toBeNull()
    expect(screen.getByRole('group', { name: '密碼資料' })).toHaveTextContent(
      '請輸入臨時密碼，再設定自己的新密碼，完成後才能繼續使用。',
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      '你的帳號尚未開通任何功能，請洽系統管理員開通。',
    )
  })

  it('不對仍有功能權限、只是開啟設定的帳號顯示說明', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(TEMP_PASSWORD_USER)),
    )
    renderPage()

    await screen.findByRole('heading', { name: '請先設定新密碼' })
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('變更密碼草稿導覽防護', () => {
  function mockAuth() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(TEMP_PASSWORD_USER)),
    )
  }

  it('實際輸入後攔截站內導覽與 Back/Forward', async () => {
    mockAuth()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(['/other', '/settings', '/other'], 1)
    await screen.findByRole('heading', { name: '請先設定新密碼' })
    fireEvent.change(screen.getByLabelText(/^(目前密碼|臨時密碼)$/), {
      target: { value: 'private-current-password' },
    })

    fireEvent.click(screen.getByRole('link', { name: '離開變更密碼' }))
    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    fireEvent.click(screen.getByRole('button', { name: '密碼頁上一頁' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(
      screen.getByRole('heading', { name: '請先設定新密碼' }),
    ).toBeInTheDocument()

    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: '密碼頁上一頁' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    expect(
      await screen.findByRole('heading', { name: '其他頁' }),
    ).toBeInTheDocument()
  })

  it('實際輸入後攔截 beforeunload', async () => {
    mockAuth()
    renderPage()
    await screen.findByRole('heading', { name: '請先設定新密碼' })
    fireEvent.change(screen.getByLabelText(/^(目前密碼|臨時密碼)$/), {
      target: { value: 'private-current-password' },
    })
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })
})

describe.each([['變更密碼頁', '/api/v1/auth/password']])(
  '%s 共用表單',
  (_name, endpoint) => {
    function fill() {
      fireEvent.change(screen.getByLabelText(/^(目前密碼|臨時密碼)$/), {
        target: { value: 'old-password' },
      })
      fireEvent.change(screen.getByLabelText('新密碼'), {
        target: { value: 'new-password-123' },
      })
      fireEvent.change(screen.getByLabelText('再輸入一次新密碼'), {
        target: { value: 'new-password-123' },
      })
    }

    it('真實頁面 pending 時只送一次並停用按鈕', async () => {
      const gate = deferred<Response>()
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.endsWith('/api/v1/auth/me'))
          return jsonResponse(TEMP_PASSWORD_USER)
        if (url.endsWith(endpoint)) return gate.promise
        throw new Error(`unexpected fetch: ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)
      await renderReadyPage()
      fill()
      const button = screen.getByRole('button', { name: '變更密碼' })
      fireEvent.click(button)
      fireEvent.submit(button.closest('form')!)
      expect(button).toBeDisabled()
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          requestUrl(input).endsWith(endpoint),
        ),
      ).toHaveLength(1)
      gate.resolve(
        jsonResponse(
          { error: { code: 'auth.current_password_incorrect' } },
          400,
        ),
      )
      await screen.findByRole('alert')
    })

    it('IME Enter 不送出真實變更密碼 API', async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
        requestUrl(input).endsWith('/api/v1/auth/me')
          ? jsonResponse(TEMP_PASSWORD_USER)
          : new Response(null, { status: 400 }),
      )
      vi.stubGlobal('fetch', fetchMock)
      await renderReadyPage()
      expectImeEnterIgnored(screen.getByLabelText(/^(目前密碼|臨時密碼)$/))
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          requestUrl(input).endsWith(endpoint),
        ),
      ).toHaveLength(0)
    })

    it('API 失敗後可再次送出', async () => {
      let fail = true
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.endsWith('/api/v1/auth/me'))
          return jsonResponse(TEMP_PASSWORD_USER)
        if (url.endsWith(endpoint)) {
          return fail
            ? jsonResponse(
                { error: { code: 'auth.current_password_incorrect' } },
                400,
              )
            : new Response(null, { status: 204 })
        }
        throw new Error(`unexpected fetch: ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)
      await renderReadyPage()
      fill()
      const button = screen.getByRole('button', { name: '變更密碼' })
      fireEvent.click(button)
      await screen.findByRole('alert')
      fail = false
      fireEvent.click(button)
      await screen.findByRole('heading', { name: '首頁' })
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          requestUrl(input).endsWith(endpoint),
        ),
      ).toHaveLength(2)
    })
  },
)

function fillAndSubmit(current: string, next: string, confirm: string) {
  fireEvent.change(screen.getByLabelText(/^(目前密碼|臨時密碼)$/), {
    target: { value: current },
  })
  fireEvent.change(screen.getByLabelText('新密碼'), {
    target: { value: next },
  })
  fireEvent.change(screen.getByLabelText('再輸入一次新密碼'), {
    target: { value: confirm },
  })
  fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))
}

// 拆包模組的首次載入成本放在 hook，不佔各測試斷言的 1 秒（#295）。
beforeAll(preloadLazyRoutes)

describe('變更密碼頁：不一致、三種錯誤碼、欄位型別（AUT-AC42）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('同一次渲染依序測試不一致、三種錯誤碼與欄位型別', async () => {
    const codesByCall: Array<[number, string]> = [
      [400, 'auth.current_password_incorrect'],
      [422, 'auth.password_invalid'],
      [422, 'auth.password_unchanged'],
    ]
    let postCallCount = 0

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input)
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse(TEMP_PASSWORD_USER)
        }
        if (url.endsWith('/api/v1/auth/password') && init?.method === 'POST') {
          const [status, code] = codesByCall[postCallCount]
          postCallCount += 1
          return jsonResponse({ error: { code } }, status)
        }
        throw new Error(`unexpected fetch: ${url}`)
      }),
    )

    await renderReadyPage()

    expect(screen.getByLabelText(/^(目前密碼|臨時密碼)$/)).toHaveAttribute(
      'type',
      'password',
    )
    expect(screen.getByLabelText('新密碼')).toHaveAttribute('type', 'password')
    expect(screen.getByLabelText('再輸入一次新密碼')).toHaveAttribute(
      'type',
      'password',
    )
    for (const id of [
      'change-password-current',
      'change-password-new',
      'change-password-confirm',
    ]) {
      expect(
        document.querySelector(`label[for="${id}"] .required-mark`),
      ).toBeInTheDocument()
    }

    // 事先顯示密碼規則（#487），並連到新密碼欄位。
    expect(screen.getByLabelText('新密碼')).toHaveAccessibleDescription(
      /8～128 個字元/,
    )

    // 第一次：兩次新密碼不一致，不呼叫變更密碼 API。
    fillAndSubmit('current-pw', 'new-password-1', 'new-password-2')
    let alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      '新密碼與確認密碼不一致。請重新輸入新密碼。',
    )
    const confirmation = screen.getByLabelText('再輸入一次新密碼')
    expect(alert).toHaveClass('form-pattern-error-summary')
    expect(
      document.getElementById('change-password-confirm-error'),
    ).toHaveClass('form-pattern-field-error')
    expect(confirmation).toHaveAttribute(
      'aria-describedby',
      'change-password-confirm-error',
    )
    expect(confirmation).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(confirmation).toHaveFocus())
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    const focus = vi.fn()
    screen.getByLabelText(/^(目前密碼|臨時密碼)$/).focus()
    confirmation.addEventListener('focus', focus)
    fireEvent.submit(confirmation.closest('form')!)
    await waitFor(() => expect(focus).toHaveBeenCalledOnce())
    expect(confirmation).toHaveFocus()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(postCallCount).toBe(0)
    const messages = [alert.textContent]

    // 第二次：兩次新密碼一致，API 回 400 目前密碼錯誤。
    fillAndSubmit(
      'wrong-current-password',
      'same-new-password',
      'same-new-password',
    )
    alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      '臨時密碼錯誤。請確認臨時密碼後再試一次。',
    )
    const currentPassword = screen.getByLabelText(/^(目前密碼|臨時密碼)$/)
    expect(currentPassword).toHaveAttribute(
      'aria-describedby',
      'change-password-current-error',
    )
    await waitFor(() => expect(currentPassword).toHaveFocus())
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(postCallCount).toBe(1)
    messages.push(alert.textContent)

    // 第三次：API 回 422 新密碼不符規則。
    fillAndSubmit(
      'same-current-password',
      'same-new-password',
      'same-new-password',
    )
    alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      '新密碼長度不符合規定。請設定 8～128 個字元後再試一次。',
    )
    const newPassword = screen.getByLabelText('新密碼')
    expect(newPassword.getAttribute('aria-describedby')).toContain(
      'change-password-new-error',
    )
    await waitFor(() => expect(newPassword).toHaveFocus())
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(postCallCount).toBe(2)
    messages.push(alert.textContent)

    // 第四次：API 回 422 新密碼與目前密碼相同。
    fillAndSubmit(
      'same-current-password',
      'same-new-password',
      'same-new-password',
    )
    alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      '新密碼與臨時密碼相同。請改用不同的新密碼。',
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(postCallCount).toBe(3)
    messages.push(alert.textContent)

    expect(new Set(messages).size).toBe(messages.length)
  })
})

// 補充：AUT-AC42 只列了上面三個錯誤碼，但 AUT-R34 另外定義外部帳號
// 的 403 permission.denied，且任何呼叫端都可能遇到未登記的錯誤
// 碼；這兩個案例不在 AC42 的條列範圍內，屬本任務「要做的」範圍
// （見 issue #191 工作單），一併驗證避免遺漏。
describe('變更密碼頁：外部帳號與未知錯誤（補充，非 AUT-AC42 條列範圍）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('外部帳號（403 permission.denied）顯示對應訊息', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse(TEMP_PASSWORD_USER)
        }
        return jsonResponse({ error: { code: 'permission.denied' } }, 403)
      }),
    )

    await renderReadyPage()
    fillAndSubmit('current-pw', 'new-password', 'new-password')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      '此帳號沒有變更密碼的權限。請洽系統管理員。',
    )
  })

  it('未知錯誤碼顯示通用訊息', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse(TEMP_PASSWORD_USER)
        }
        return new Response(null, { status: 500 })
      }),
    )

    await renderReadyPage()
    fillAndSubmit('current-pw', 'new-password', 'new-password')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      '變更密碼失敗。請稍後再試，或聯絡系統管理員。',
    )
  })
})

describe('變更密碼頁可登出（AUT-R30、AUT-R33）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('臨時密碼帳號在本頁按登出，回到 /login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input)
        const method = init?.method ?? 'GET'
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse(TEMP_PASSWORD_USER)
        }
        if (url.endsWith('/api/v1/auth/logout') && method === 'POST') {
          return new Response(null, { status: 204 })
        }
        throw new Error(`unexpected fetch: ${method} ${url}`)
      }),
    )

    await renderReadyPage()

    fireEvent.click(screen.getByRole('button', { name: '登出' }))

    await screen.findByRole('heading', { name: '登入' })
  })
})

describe('變更密碼成功後帶提示到落點頁（#289）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubFetch(user: typeof TEMP_PASSWORD_USER, passwordStatus = 204) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input)
        const method = init?.method ?? 'GET'
        if (url.endsWith('/api/v1/auth/me')) {
          return jsonResponse({ ...user, must_change_password: false })
        }
        if (url.endsWith('/api/v1/auth/password') && method === 'POST') {
          return passwordStatus === 204
            ? new Response(null, { status: 204 })
            : jsonResponse(
                { error: { code: 'auth.current_password_incorrect' } },
                passwordStatus,
              )
        }
        if (url.includes('/field/inspection-tasks?')) {
          return jsonResponse({
            items: [],
            next_cursor: null,
            header: {
              counts: { WAITING: 0, INCOMPLETE: 0, DONE: 0 },
              floors: [],
              needs_after_photos: 0,
            },
          })
        }
        if (url.includes('/overview/projects?')) {
          return jsonResponse({ items: [], next_cursor: null })
        }
        if (url.includes('/overview/engineers?')) {
          return jsonResponse({ items: [], next_cursor: null })
        }
        if (url.includes('/overview/summary')) {
          return jsonResponse({
            pending_count: 0,
            in_progress_count: 0,
            completed_count: 0,
            completion_rate: 0,
          })
        }
        if (
          url.includes('/api/v1/users?') ||
          url.includes('/api/v1/companies?') ||
          url.includes('/api/v1/admin/users/external-without-project?') ||
          url.includes('/api/v1/admin/projects/unmanaged?')
        ) {
          return jsonResponse({ items: [], next_cursor: null })
        }
        return jsonResponse([])
      }),
    )
  }

  function LocationProbe() {
    const location = useLocation()
    return (
      <span data-testid="location">
        {location.pathname}
        {location.search}
      </span>
    )
  }

  function renderAt(entry: { pathname: string; state?: unknown }) {
    render(
      <DataMemoryRouter initialEntries={[entry]}>
        <App />
        <LocationProbe />
      </DataMemoryRouter>,
    )
  }

  async function submitChange() {
    await screen.findByRole('heading', { name: '個人設定' })
    await screen.findByLabelText(/^(目前密碼|臨時密碼)$/)
    fillAndSubmit('current-pw', 'new-password', 'new-password')
  }

  it('一般使用者直接進變更密碼頁：落在工作台並顯示提示', async () => {
    stubFetch(TEMP_PASSWORD_USER)
    renderAt({ pathname: '/settings' })

    await submitChange()

    await screen.findByRole('heading', { name: '全部查驗單' })
    expect((await screen.findByRole('status')).textContent).toBe(
      '密碼已變更。',
    )
  })

  it('管理者直接進變更密碼頁：落在管理頁並顯示提示', async () => {
    stubFetch({ ...TEMP_PASSWORD_USER, is_admin: true })
    renderAt({ pathname: '/settings' })

    await submitChange()

    await screen.findByRole('heading', { name: 'Admin' })
    expect((await screen.findByRole('status')).textContent).toBe(
      '密碼已變更。',
    )
  })

  it('改密碼後返回人員管理頁時也顯示提示', async () => {
    stubFetch({ ...TEMP_PASSWORD_USER, is_admin: true })
    renderAt({
      pathname: '/settings',
      state: { from: '/accounts' },
    })

    await submitChange()

    await screen.findByRole('heading', { name: '人員與公司', level: 1 })
    await screen.findByText(
      (_, element) => element?.textContent === '目前沒有人員。',
    )
    // 人員頁會把網址補成預設篩選；等這次導覽完成後，提示仍必須在。
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/accounts?is_active=true',
      ),
    )
    expect(screen.getByRole('status').textContent).toBe('密碼已變更。')
  })

  it('變更失敗時維持錯誤訊息，不顯示成功提示', async () => {
    stubFetch(TEMP_PASSWORD_USER, 403)
    renderAt({ pathname: '/settings' })

    await submitChange()

    expect((await screen.findByRole('alert')).textContent).toContain(
      '目前密碼錯誤。請確認目前密碼後再試一次。',
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

it('無功能權限帳號完成強制改密碼後切回一般設定文案', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (requestUrl(input).endsWith('/auth/password'))
        return new Response(null, { status: 204 })
      return jsonResponse({ ...NO_FEATURE_USER, must_change_password: true })
    }),
  )
  renderPage()
  await screen.findByRole('heading', { name: '請先設定新密碼' })
  fireEvent.click(await screen.findByRole('checkbox', { name: '顯示密碼' }))
  fireEvent.change(screen.getByLabelText('臨時密碼'), {
    target: { value: 'temporary' },
  })
  fireEvent.change(screen.getByLabelText('新密碼'), {
    target: { value: 'new-password' },
  })
  fireEvent.change(screen.getByLabelText('再輸入一次新密碼'), {
    target: { value: 'new-password' },
  })
  fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))
  expect(await screen.findByText('密碼已變更。')).toBeVisible()
  for (const id of [
    'change-password-current',
    'change-password-new',
    'change-password-confirm',
  ]) {
    expect(document.getElementById(id)).toHaveAttribute('type', 'password')
  }
  expect(screen.getByRole('heading', { name: '個人設定' })).toBeVisible()
  await waitForFocus(() => screen.getByRole('heading', { name: '個人設定' }))
  expect(screen.getByLabelText('目前密碼')).toBeVisible()
  expect(screen.queryByText(/你用的是系統管理員提供的臨時密碼/)).toBeNull()
})

it('強制模式的必填錯誤、摘要與表單說明使用臨時密碼', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(TEMP_PASSWORD_USER)),
  )
  await renderReadyPage()
  fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))
  expect(screen.getByRole('link', { name: /臨時密碼/ })).toBeVisible()
  expect(
    screen.getAllByText('臨時密碼尚未填寫。請輸入臨時密碼。').length,
  ).toBeGreaterThan(0)
  expect(screen.getByRole('group', { name: '密碼資料' })).toBeVisible()
  expect(
    screen.getByText(
      '請輸入臨時密碼，再設定自己的新密碼，完成後才能繼續使用。',
    ),
  ).toBeVisible()
})
