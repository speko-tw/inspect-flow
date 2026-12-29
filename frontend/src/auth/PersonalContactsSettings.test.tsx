import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from './useCurrentUser'
import { PersonalContactsSettings } from './PersonalContactsSettings'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { Link, Route, Routes } from 'react-router'
import { UnsavedLeaveBox, useUnsavedNavigationGuard } from '../ui/navigation'

const onDirtyChange = vi.fn()

const user = {
  id: 'u1',
  username: 'me',
  email: null,
  name_en: null,
  name_zh: '本人',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
  must_change_password: false,
  has_office_access: true,
  has_field_access: false,
  can_inspect_tasks: false,
  project_roles: [],
  has_template_access: false,
  can_create_project: false,
  has_project_access: false,
  mobile: '0912345678',
  line_id: null,
  wechat_id: null,
  extension_1: null,
  extension_2: null,
  responsibilities: null,
  management_grants: { people: false, all_projects: false, templates: false },
}
const contactFields = [
  'extension_1',
  'extension_2',
  'mobile',
  'line_id',
  'wechat_id',
  'responsibilities',
]

function responseFor(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input)
  if (url.endsWith('/api/v1/auth/me/contact')) {
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json({ ...user, ...sent })
  }
  return Response.json(user)
}

afterEach(() => vi.unstubAllGlobals())

it('PATCH 僅送契約欄位並顯示成功回饋', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) =>
    responseFor(input, init),
  )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings onDirtyChange={onDirtyChange} />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('手機'), {
    target: { value: '0987654321' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  expect(await screen.findByText('聯絡方式已儲存。')).toBeVisible()
  const [, init] = fetchMock.mock.calls.find(([input]) =>
    String(input).endsWith('/api/v1/auth/me/contact'),
  )!
  expect(init?.method).toBe('PATCH')
  expect(JSON.parse(String(init?.body))).toEqual({
    mobile: '0987654321',
    line_id: null,
    wechat_id: null,
    extension_1: null,
    extension_2: null,
    responsibilities: null,
  })
})

it.each([401, 403])('呈現 %i 未授權錯誤', async (status) => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith('/api/v1/auth/me')
        ? Response.json(user)
        : Response.json({ error: { code: 'permission.denied' } }, { status }),
    ),
  )
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings onDirtyChange={onDirtyChange} />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('手機'), {
    target: { value: '0987654321' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    status === 401
      ? '登入狀態已失效，請重新登入後再儲存聯絡方式。'
      : '目前帳號沒有修改本人聯絡資料的權限。',
  )
})

it('將空白聯絡欄位清為 null，並套用契約長度上限', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) =>
    responseFor(input, init),
  )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings onDirtyChange={onDirtyChange} />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  const mobile = screen.getByLabelText('手機')
  const responsibilities = screen.getByLabelText('職務說明')
  expect(mobile).toHaveAttribute('maxLength', '64')
  expect(screen.getByLabelText('LINE ID')).toHaveAttribute('maxLength', '64')
  expect(screen.getByLabelText('WeChat ID')).toHaveAttribute('maxLength', '64')
  expect(screen.getByLabelText('分機一')).toHaveAttribute('maxLength', '64')
  expect(screen.getByLabelText('分機二')).toHaveAttribute('maxLength', '64')
  expect(responsibilities).toHaveAttribute('maxLength', '2000')
  expect(screen.getAllByText('選填')).toHaveLength(6)
  for (const field of [
    mobile,
    screen.getByLabelText('LINE ID'),
    screen.getByLabelText('WeChat ID'),
    screen.getByLabelText('分機一'),
    screen.getByLabelText('分機二'),
    responsibilities,
  ]) {
    const describedBy = field.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)).toHaveTextContent('選填')
  }

  fireEvent.change(mobile, { target: { value: '   ' } })
  fireEvent.change(responsibilities, { target: { value: '  ' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  expect(await screen.findByText('聯絡方式已儲存。')).toBeVisible()
  const [, init] = fetchMock.mock.calls.find(([input]) =>
    String(input).endsWith('/api/v1/auth/me/contact'),
  )!
  expect(JSON.parse(String(init?.body))).toEqual({
    extension_1: null,
    extension_2: null,
    mobile: null,
    line_id: null,
    wechat_id: null,
    responsibilities: null,
  })
})

it('422 JSON pointer 錯誤標到對應欄位', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith('/api/v1/auth/me')
        ? Response.json(user)
        : Response.json(
            {
              error: {
                code: 'request.validation_failed',
                fields: [{ path: '/mobile', code: 'invalid' }],
              },
            },
            { status: 422 },
          ),
    ),
  )
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings onDirtyChange={onDirtyChange} />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('手機'), { target: { value: 'bad' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  expect(await screen.findByText('格式不正確，請修正此欄位。')).toBeVisible()
  expect(screen.getByLabelText('手機')).toHaveAttribute('aria-invalid', 'true')
})

it('dirty 導覽可取消並保留草稿，捨棄後才離頁', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => responseFor(input, init)),
  )
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <ContactsGuardHost />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  const phone = screen.getByLabelText('手機')
  fireEvent.change(phone, { target: { value: '0987654321' } })
  fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
  expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(phone).toHaveValue('0987654321')
  fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
  fireEvent.click(await screen.findByRole('button', { name: '捨棄變更' }))
  expect(await screen.findByText('已離開')).toBeVisible()
})

it('full me 回應不污染第二次 PATCH，成功儲存後 contacts 變乾淨', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) =>
    responseFor(input, init),
  )
  vi.stubGlobal('fetch', fetchMock)
  const dirtyChanges: boolean[] = []
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings
          onDirtyChange={(dirty) => dirtyChanges.push(dirty)}
        />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  const phone = await screen.findByLabelText('手機')
  fireEvent.change(phone, { target: { value: '0987654321' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  expect(await screen.findByText('聯絡方式已儲存。')).toBeVisible()
  expect(dirtyChanges.at(-1)).toBe(false)

  fireEvent.change(phone, { target: { value: '0911111111' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  await screen.findByText('聯絡方式已儲存。')
  const patches = fetchMock.mock.calls.filter(([input]) =>
    String(input).endsWith('/api/v1/auth/me/contact'),
  )
  expect(patches).toHaveLength(2)
  for (const [, init] of patches) {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([...contactFields].sort())
    expect(body).not.toHaveProperty('id')
    expect(body).not.toHaveProperty('is_admin')
    expect(body).not.toHaveProperty('management_rights')
  }
})

it('保存失敗時保留聯絡草稿並維持 dirty', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input) =>
    String(input).endsWith('/api/v1/auth/me')
      ? Response.json(user)
      : Response.json(
          { error: { code: 'server.unavailable' } },
          { status: 503 },
        ),
  )
  vi.stubGlobal('fetch', fetchMock)
  const dirtyChanges: boolean[] = []
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings
          onDirtyChange={(dirty) => dirtyChanges.push(dirty)}
        />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
  const phone = await screen.findByLabelText('手機')
  fireEvent.change(phone, { target: { value: '0987654321' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存聯絡方式' }))
  expect(await screen.findByText(/聯絡方式儲存失敗/)).toBeVisible()
  expect(phone).toHaveValue('0987654321')
  expect(dirtyChanges.at(-1)).toBe(true)
})

function ContactsGuardHost() {
  const [dirty, setDirty] = useState(false)
  const guard = useUnsavedNavigationGuard(dirty)
  return (
    <Routes>
      <Route
        path="/"
        element={
          <>
            <PersonalContactsSettings onDirtyChange={setDirty} />
            <UnsavedLeaveBox guard={guard} />
            <Link to="/away">離開此頁</Link>
          </>
        }
      />
      <Route path="/away" element={<p>已離開</p>} />
    </Routes>
  )
}

it('讀取失敗時按鈕叫「重新載入」，按下後重讀並恢復表單', async () => {
  let failing = true
  const fetchMock = vi.fn<typeof fetch>(async (input, init) =>
    failing
      ? Promise.reject(new TypeError('network'))
      : responseFor(input, init),
  )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <DataMemoryRouter>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <PersonalContactsSettings onDirtyChange={onDirtyChange} />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  expect(await screen.findByText(/聯絡方式載入失敗/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /重試/ })).toBeNull()
  failing = false
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  await waitFor(() => expect(screen.getByLabelText('手機')).toBeEnabled())
})
