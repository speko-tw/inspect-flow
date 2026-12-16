import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { useLocation, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import PeoplePage, { AccountCreationProvider } from './PeoplePage'

const person = {
  id: 'new-person',
  username: 'new.person',
  email: 'new.person@example.test',
  name_zh: '新進人員',
  name_en: null,
  company_id: null,
  company_name: null,
  department: null,
  location: null,
  employee_no: null,
  extension_1: null,
  extension_2: null,
  mobile: null,
  line_id: null,
  wechat_id: null,
  responsibilities: null,
  auth_source: 'local',
  is_active: true,
  is_admin: false,
  is_system: false,
  is_external_collaborator: false,
  account_expires_on: null,
  deleted_at: null,
}

function LocationOutput() {
  const location = useLocation()
  return (
    <output data-testid="current-location">
      {location.pathname}
      {location.search}
    </output>
  )
}

function LeavePeoplePageButton() {
  const navigate = useNavigate()
  return (
    <button onClick={() => navigate('/companies')} type="button">
      前往公司管理
    </button>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('PeoplePage create, join, and delete lifecycle', () => {
  it('管理權草稿會觸發頁面導覽防護，儲存後可離開', async () => {
    let rights = {
      people: false,
      all_projects: false,
      templates: false,
    }
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://testserver')
        const method = init?.method ?? 'GET'
        if (url.pathname === '/api/v1/companies')
          return Response.json({ items: [], next_cursor: null })
        if (url.pathname === '/api/v1/users')
          return Response.json({
            items: [person],
            next_cursor: null,
            counts: { all: 1, active: 1, inactive: 0, deleted: 0 },
          })
        if (url.pathname === '/api/v1/users/new-person' && method === 'GET')
          return Response.json(person)
        if (
          url.pathname === '/api/v1/users/new-person/management-rights' &&
          method === 'GET'
        )
          return Response.json({
            user_id: person.id,
            management_rights: rights,
          })
        if (
          url.pathname === '/api/v1/users/new-person/management-rights' &&
          method === 'PUT'
        ) {
          rights = JSON.parse(String(init?.body)) as typeof rights
          return Response.json({
            user_id: person.id,
            management_rights: rights,
          })
        }
        if (url.pathname === '/api/v1/users/new-person/participating-projects')
          return Response.json({ items: [] })
        if (
          url.pathname === '/api/v1/admin/users/external-without-project' ||
          url.pathname === '/api/v1/admin/projects/unmanaged'
        )
          return Response.json({ items: [], next_cursor: null })
        return Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <DataMemoryRouter initialEntries={['/accounts']}>
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ is_admin: true }),
            clear: vi.fn(),
          }}
        >
          <AccountCreationProvider>
            <PeoplePage onTemporaryPassword={vi.fn()} />
            <LocationOutput />
            <LeavePeoplePageButton />
          </AccountCreationProvider>
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('link', { name: '新進人員' }))
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /跨專案管理/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '前往公司管理' }))

    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeVisible()
    expect(screen.getByTestId('current-location')).toHaveTextContent(
      '/accounts/new-person',
    )
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByRole('checkbox', { name: /跨專案管理/ })).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: '儲存管理權' }))
    expect(await screen.findByText('管理權已儲存。')).toBeVisible()
    expect(rights.all_projects).toBe(true)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    })
    fireEvent.click(screen.getByRole('button', { name: '前往公司管理' }))
    await waitFor(() =>
      expect(screen.getByTestId('current-location')).toHaveTextContent(
        '/companies',
      ),
    )
    expect(
      screen.queryByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeNull()
  })

  it('保留一次性密碼完成真加入，再從dirty詳情刪除並清除帳號資料', async () => {
    let active = true
    let joined = false
    let deleted = false
    let created = false
    const calls: Array<{
      path: string
      method: string
      body?: unknown
    }> = []
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://testserver')
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        calls.push({ path: url.pathname, method, body })

        if (url.pathname === '/api/v1/companies')
          return Response.json({ items: [], next_cursor: null })
        if (url.pathname === '/api/v1/users' && method === 'POST') {
          created = true
          return Response.json(
            { ...person, temporary_password: 'one-time-secret' },
            { status: 201 },
          )
        }
        if (url.pathname === '/api/v1/users') {
          const item = deleted
            ? {
                ...person,
                username: '',
                email: null,
                name_zh: null,
                company_name: null,
                is_active: false,
                deleted_at: '2026-12-16T00:00:00Z',
              }
            : { ...person, is_active: active }
          return Response.json({
            items: created ? [item] : [],
            next_cursor: null,
            counts: {
              all: created ? 1 : 0,
              active: created && active && !deleted ? 1 : 0,
              inactive: created && !active && !deleted ? 1 : 0,
              deleted: deleted ? 1 : 0,
            },
          })
        }
        if (url.pathname === '/api/v1/users/new-person' && method === 'GET')
          return Response.json({ ...person, is_active: active })
        if (url.pathname === '/api/v1/users/new-person/management-rights')
          return Response.json({
            user_id: person.id,
            management_rights: {
              people: false,
              all_projects: false,
              templates: false,
            },
          })
        if (url.pathname === '/api/v1/users/new-person/participating-projects')
          return Response.json({
            items: joined
              ? [
                  {
                    id: 'project-1',
                    project_code: 'DEMO-A',
                    name: '示範專案',
                    roles: [{ id: 'role-1', name: '專案查閱人員' }],
                  },
                ]
              : [],
          })
        if (url.pathname === '/api/v1/projects')
          return Response.json({
            items: [
              {
                id: 'project-1',
                project_code: 'DEMO-A',
                name: '示範專案',
                client_name: '',
                site_location: '示範地點',
                company_role: 'contractor',
                planned_start_date: null,
                planned_completion_date: null,
                warnings: [],
                member_count: 0,
              },
            ],
            next_cursor: null,
          })
        if (url.pathname === '/api/v1/projects/project-1/assignable-roles')
          return Response.json({
            items: [
              {
                id: 'role-1',
                name: '專案查閱人員',
                permission_codes: ['project.read'],
                is_external_allowed: true,
              },
            ],
            next_cursor: null,
          })
        if (
          url.pathname === '/api/v1/projects/project-1/members' &&
          method === 'POST'
        ) {
          joined = true
          return Response.json({
            id: 'member-1',
            user_id: person.id,
            username: person.username,
            role_ids: ['role-1'],
          })
        }
        if (url.pathname === '/api/v1/users/new-person/deactivation-check')
          return Response.json({
            user_id: person.id,
            last_manager_projects: [],
          })
        if (
          url.pathname === '/api/v1/users/new-person/active' &&
          method === 'PUT'
        ) {
          active = Boolean((body as { is_active: boolean }).is_active)
          return Response.json({ ...person, is_active: active })
        }
        if (url.pathname === '/api/v1/users/new-person/delete-impact')
          return Response.json({
            referenced_project_count: joined ? 1 : 0,
            incomplete_assignment_count: 0,
            sole_project_manager: false,
            visible_projects: joined
              ? [{ id: 'project-1', name: '示範專案' }]
              : [],
          })
        if (
          url.pathname === '/api/v1/users/new-person' &&
          method === 'DELETE'
        ) {
          expect(body).toEqual({ confirmation_name: person.username })
          deleted = true
          return Response.json({
            id: person.id,
            deleted: true,
            permanently_disabled: true,
            display_name: '已刪除人員',
            physically_deleted: false,
          })
        }
        if (url.pathname === '/api/v1/users/external-without-project')
          return Response.json({ items: [], next_cursor: null })
        if (url.pathname === '/api/v1/projects/unmanaged')
          return Response.json({ items: [], next_cursor: null })
        return Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    render(
      <DataMemoryRouter initialEntries={['/accounts/new']}>
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ is_admin: true }),
            clear: vi.fn(),
          }}
        >
          <AccountCreationProvider>
            <PeoplePage onTemporaryPassword={vi.fn()} />
            <LocationOutput />
          </AccountCreationProvider>
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
      target: { value: person.name_zh },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
      target: { value: person.username },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
      target: { value: person.email },
    })
    const createButton = screen.getByRole('button', { name: '新增人員' })
    await waitFor(() => expect(createButton).toBeEnabled())
    fireEvent.click(createButton)

    expect(
      await screen.findByRole('heading', { name: '已新增人員：新進人員' }),
    ).toBeVisible()
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'one-time-secret',
    )
    expect(screen.getByTestId('current-location')).toHaveTextContent(
      '/accounts/new-person',
    )

    fireEvent.click(
      await screen.findByRole('button', { name: '修改基本資料' }),
    )
    fireEvent.change(screen.getByLabelText('中文姓名'), {
      target: { value: '加入時保留草稿' },
    })
    fireEvent.change(await screen.findByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '專案查閱人員' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '加入專案' }))
    expect(await screen.findByText('已加入「示範專案」。')).toBeVisible()
    expect(
      await screen.findByText(/DEMO-A／示範專案：專案查閱人員/),
    ).toBeVisible()
    expect(screen.getByDisplayValue('加入時保留草稿')).toBeVisible()
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'one-time-secret',
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    fireEvent.click(await screen.findByRole('button', { name: '停用帳號' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '確認停用帳號' }),
    )
    await waitFor(() => expect(active).toBe(false))
    await screen.findByRole('button', { name: '刪除人員…' })

    fireEvent.click(screen.getByRole('button', { name: '修改基本資料' }))
    fireEvent.change(screen.getByLabelText('中文姓名'), {
      target: { value: '未儲存草稿' },
    })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: person.username },
    })
    fireEvent.click(screen.getByRole('button', { name: '永久刪除人員' }))

    expect(await screen.findByText('已刪除人員')).toBeVisible()
    expect(screen.getByTestId('current-location')).toHaveTextContent(
      '/accounts',
    )
    expect(screen.queryByText(/已新增人員：/)).toBeNull()
    expect(screen.queryByLabelText('臨時密碼')).toBeNull()
    expect(screen.queryByDisplayValue('未儲存草稿')).toBeNull()
    expect(screen.queryByText(person.username)).toBeNull()
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index)
        if (key) expect(storage.getItem(key)).not.toContain('one-time-secret')
      }
    }
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(
      calls.some(
        (call) =>
          call.path === '/api/v1/users/new-person' && call.method === 'DELETE',
      ),
    ).toBe(true)
  })
})
