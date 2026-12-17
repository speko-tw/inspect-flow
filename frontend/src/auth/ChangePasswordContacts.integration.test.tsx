import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, Route, Routes } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import ChangePasswordPage from './ChangePasswordPage'
import { CurrentUserProvider } from './useCurrentUser'

const user = {
  id: 'u1',
  username: 'me',
  email: 'me@example.com',
  name_en: null,
  name_zh: '本人',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
  must_change_password: false,
  has_office_access: true,
  has_field_access: false,
  can_inspect_tasks: false,
  can_manage_project_planning_or_members: false,
  has_template_access: false,
  can_browse_templates: false,
  can_manage_template_library: false,
  can_create_project: false,
  has_project_access: false,
  is_external_collaborator: false,
  module_permissions: [],
  delegated_modules: [],
  mobile: '0912345678',
  line_id: null,
  wechat_id: null,
  extension_1: null,
  extension_2: null,
  responsibilities: null,
  management_grants: { people: false, all_projects: false, templates: false },
}

function contactsFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input)
  if (url.endsWith('/api/v1/auth/me/contact')) {
    const patch = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json({ ...user, ...patch })
  }
  return Response.json(user)
}
afterEach(() => vi.unstubAllGlobals())

function page(activeUser = user) {
  return render(
    <DataMemoryRouter initialEntries={['/settings']}>
      <CurrentUserProvider value={{ user: activeUser, clear: vi.fn() }}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <ChangePasswordPage />
                <Link to="/away">離開此頁</Link>
              </>
            }
          />
          <Route path="/away" element={<h1>已離開</h1>} />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

it.each(['contact', 'password', 'both'])(
  '%s dirty 時只有單一確認框，取消保留草稿、捨棄可離頁',
  async (kind) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input, init) => contactsFetch(input, init)),
    )
    page()
    await screen.findByRole('heading', { name: '個人設定' })
    await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
    if (kind !== 'password')
      fireEvent.change(screen.getByLabelText('手機'), {
        target: { value: '0987654321' },
      })
    if (kind !== 'contact')
      fireEvent.change(screen.getByLabelText('目前密碼'), {
        target: { value: 'draft-password' },
      })
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
    expect(screen.getAllByRole('button', { name: '捨棄變更' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    if (kind !== 'password')
      expect(screen.getByLabelText('手機')).toHaveValue('0987654321')
    if (kind !== 'contact')
      expect(screen.getByLabelText('目前密碼')).toHaveValue('draft-password')
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
    expect(
      await screen.findByRole('heading', { name: '已離開' }),
    ).toBeVisible()
  },
)

it('儲存聯絡資料後仍保護密碼草稿', async () => {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/v1/auth/me/contact'))
        return Response.json({
          ...user,
          ...(JSON.parse(String(init?.body)) as Record<string, unknown>),
        })
      return Response.json(user)
    },
  )

  vi.stubGlobal('fetch', fetchMock)
  page()
  await screen.findByRole('heading', { name: '個人設定' })
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('目前密碼'), {
    target: { value: 'draft-password' },
  })
  fireEvent.change(screen.getByLabelText('手機'), {
    target: { value: '0987654321' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  await screen.findByText('聯絡方式已儲存。')
  fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
  expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
  expect(screen.getByLabelText('目前密碼')).toHaveValue('draft-password')
  expect(screen.queryByRole('button', { name: '捨棄變更' })).toBeVisible()
})

it('聯絡方式儲存後變乾淨，密碼乾淨時可直接離頁', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input, init) => contactsFetch(input, init)),
  )
  page()
  await screen.findByRole('heading', { name: '個人設定' })
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('手機'), {
    target: { value: '0987654321' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  await screen.findByText('聯絡方式已儲存。')
  fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
  expect(await screen.findByRole('heading', { name: '已離開' })).toBeVisible()
  expect(screen.queryByText('有尚未儲存的變更')).toBeNull()
})

it('返回設定頁時重新讀取 API 持久值，不採用過期 context 聯絡欄位', async () => {
  const serverContact = { mobile: '0987654321' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/v1/auth/me/contact')) {
        Object.assign(
          serverContact,
          JSON.parse(String(init?.body)) as Record<string, unknown>,
        )
        return Response.json({ ...user, ...serverContact })
      }
      return Response.json({ ...user, ...serverContact })
    }),
  )
  render(
    <DataMemoryRouter initialEntries={['/settings']}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                <ChangePasswordPage />
                <Link to="/away">離開此頁</Link>
              </>
            }
          />
          <Route
            path="/away"
            element={
              <>
                <h1>已離開</h1>
                <Link to="/settings">返回設定</Link>
              </>
            }
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() =>
    expect(screen.getByLabelText('手機')).toHaveValue('0987654321'),
  )
  fireEvent.change(screen.getByLabelText('手機'), {
    target: { value: '0911111111' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  await screen.findByText('聯絡方式已儲存。')
  expect(serverContact.mobile).toBe('0911111111')
  fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
  await screen.findByRole('heading', { name: '已離開' })
  serverContact.mobile = '0922222222'
  fireEvent.click(screen.getByRole('link', { name: '返回設定' }))
  await waitFor(() =>
    expect(screen.getByLabelText('手機')).toHaveValue('0922222222'),
  )
})

it('forced 改密碼時不顯示聯絡設定', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({})),
  )
  page({ ...user, must_change_password: true })
  expect(
    await screen.findByRole('heading', { name: '請先設定新密碼' }),
  ).toBeVisible()
  expect(screen.queryByRole('heading', { name: '聯絡方式' })).toBeNull()
})
