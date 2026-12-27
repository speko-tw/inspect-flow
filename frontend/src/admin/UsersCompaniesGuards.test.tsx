// 使用者與公司管理操作的確認框防護測試（#507）。

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { flushEffects } from '../testing/focus'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RequestTimeoutError } from '../http'
import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import {
  deferred,
  expectImeEnterIgnored,
  type Deferred,
} from '../testing/submitGuard'
import CompaniesPage from './CompaniesPage'
import UsersPage from './UsersPage'
import type { Company, RestorePreview, User, UserListCounts } from './api'
import type { ParticipatingProject } from './api'

const company: Company = {
  id: 'company-1',
  name: '示範公司',
  is_active: true,
  deleted_at: null,
}

const regularUser: User = {
  id: 'user-1',
  username: 'anna.deng',
  email: 'anna@example.com',
  name_zh: '鄧安娜',
  name_en: null,
  company_id: company.id,
  company_name: company.name,
  department: '工程部',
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
}

const currentUser: CurrentUser = {
  id: 'admin-id',
  username: 'admin',
  email: null,
  name_en: null,
  name_zh: null,
  is_admin: true,
  management_rights: {
    people: false,
    all_projects: false,
    templates: false,
  },
  must_change_password: false,
  has_office_access: true,
  project_roles: ['manager'],
  has_field_access: true,
  can_inspect_tasks: true,
  has_template_access: true,
  can_create_project: true,
  has_project_access: true,
  extension_1: null,
  extension_2: null,
  mobile: null,
  line_id: null,
  wechat_id: null,
  responsibilities: null,
  management_grants: { people: false, all_projects: false, templates: false },
}

type Call = {
  method: string
  path: string
  body: string
  q: string
  cursor: string
}

/**
 * 列表請求立刻回應；`hold` 回傳 Deferred 時，該請求等到它完成才回應
 * （模擬「請求還沒回來」）。`fail` 預設回 500，也可指定 API 錯誤。
 */
function stubBackend(
  options: {
    hold?: (call: Call) => Deferred<void> | undefined
    fail?: (call: Call) => boolean
    throwFor?: (call: Call) => unknown
    failureCode?: string
    failureStatus?: number
    failureDetails?: unknown
    users?: User[]
    usersByQuery?: Record<string, User[]>
    usersByCursor?: Record<string, User[]>
    nextCursor?: string | null
    counts?: UserListCounts
    detailUser?: User
    companies?: Company[]
    activeCompanyUsers?: Record<
      string,
      Array<{ id: string; username: string; name_zh: string | null }>
    >
    preview?: Partial<RestorePreview>
    previews?: Record<string, Partial<RestorePreview>>
    participatingProjects?: Record<string, ParticipatingProject[]>
    lastManagerProjects?: Array<{
      id: string
      project_code: string
      name: string
    }>
    temporaryPassword?: string
    externalNoProject?: Array<{
      id: string
      username: string
      name_zh: string | null
      account_expires_on: string | null
    }>
    unmanagedProjects?: Array<{
      id: string
      project_code: string
      name: string
      member_count: number
    }>
  } = {},
) {
  const users = (options.users ?? [regularUser]).map((user) => ({ ...user }))
  const companies = (options.companies ?? [company]).map((item) => ({
    ...item,
  }))
  const calls: Call[] = []
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://testserver')
      const call = {
        method: init?.method ?? 'GET',
        path: url.pathname,
        body: String(init?.body ?? ''),
        q: url.searchParams.get('q') ?? '',
        cursor: url.searchParams.get('cursor') ?? '',
      }
      calls.push(call)
      const gate = options.hold?.(call)
      if (gate) await gate.promise
      const thrown = options.throwFor?.(call)
      if (thrown) throw thrown
      if (options.fail?.(call)) {
        return Response.json(
          {
            error: {
              code: options.failureCode ?? 'x',
              ...(options.failureDetails === undefined
                ? {}
                : { details: options.failureDetails }),
            },
          },
          { status: options.failureStatus ?? 500 },
        )
      }
      if (call.method === 'GET') {
        if (call.path === '/api/v1/users') {
          const pageItems =
            options.usersByCursor?.[call.cursor] ??
            options.usersByQuery?.[call.q] ??
            users
          const counts = options.counts ?? {
            all: users.length,
            active: users.filter((user) => user.is_active && !user.deleted_at)
              .length,
            inactive: users.filter(
              (user) => !user.is_active && !user.deleted_at,
            ).length,
            deleted: users.filter((user) => Boolean(user.deleted_at)).length,
          }
          return Response.json({
            items: pageItems,
            next_cursor: call.cursor ? null : (options.nextCursor ?? null),
            counts,
          })
        }
        if (call.path === '/api/v1/companies') {
          return Response.json({ items: companies, next_cursor: null })
        }
        if (call.path.endsWith('/participating-projects')) {
          const userId = call.path.split('/')[4]
          return Response.json({
            items: options.participatingProjects?.[userId] ?? [],
          })
        }
        if (call.path.endsWith('/management-rights')) {
          const userId = call.path.split('/')[4]
          return Response.json({
            user_id: userId,
            management_rights: {
              people: true,
              all_projects: false,
              templates: false,
            },
          })
        }
        if (call.path.endsWith('/deactivation-check')) {
          return Response.json({
            user_id: 'user-1',
            last_manager_projects: options.lastManagerProjects ?? [],
          })
        }
        if (call.path.endsWith('/delete-impact')) {
          return Response.json({
            referenced_project_count: 3,
            incomplete_assignment_count: 2,
            sole_project_manager: true,
          })
        }
        if (call.path.endsWith('/reactivation-preview')) {
          const userId = call.path.split('/')[4]
          const previewUser = users.find((user) => user.id === userId)
          return Response.json({
            user_id: userId,
            username: previewUser?.username ?? 'anna.deng',
            management_rights: {
              people: false,
              all_projects: false,
              templates: false,
            },
            is_admin: false,
            manager_project_count: 0,
            project_memberships: [],
            tasks: [],
            ...options.preview,
            ...options.previews?.[userId],
          })
        }
        if (call.path.endsWith('/users')) {
          return Response.json({ items: [] })
        }
        if (call.path.includes('/external-without-project')) {
          return Response.json({
            items: options.externalNoProject ?? [],
            next_cursor: null,
          })
        }
        if (call.path.includes('/projects/unmanaged')) {
          return Response.json({
            items: options.unmanagedProjects ?? [],
            next_cursor: null,
          })
        }
        if (call.path.endsWith('/active-users')) {
          const companyId = call.path.split('/')[4]
          const companyUsers = options.activeCompanyUsers?.[companyId] ?? [
            { id: 'user-1', username: 'anna.deng', name_zh: '鄧安娜' },
          ]
          return Response.json({
            count: companyUsers.length,
            users: companyUsers,
          })
        }
      }
      if (
        call.method === 'POST' &&
        call.path === '/api/v1/companies:batch-status'
      ) {
        const body = JSON.parse(call.body) as {
          items: Array<{ company_id: string; is_active: boolean }>
        }
        const updated = body.items.map((item) => {
          const target = companies.find(
            (entry) => entry.id === item.company_id,
          )
          if (target) target.is_active = item.is_active
          return target
        })
        return Response.json({ items: updated })
      }
      if (
        call.method === 'POST' &&
        call.path === '/api/v1/users:batch-active-status'
      ) {
        const body = JSON.parse(call.body) as {
          user_ids: string[]
          is_active: boolean
        }
        for (const user of users) {
          if (body.user_ids.includes(user.id)) user.is_active = body.is_active
        }
        return Response.json({
          items: users.filter((user) => body.user_ids.includes(user.id)),
        })
      }
      if (call.method === 'PUT' && call.path.endsWith('/management-rights')) {
        return Response.json({
          user_id: call.path.split('/')[4],
          management_rights: JSON.parse(call.body),
        })
      }
      if (call.path === '/api/v1/companies' && call.method === 'POST') {
        const created = {
          id: `company-new-${companies.length}`,
          name: JSON.parse(call.body).name as string,
          is_active: true,
          deleted_at: null,
        }
        companies.push(created)
        return Response.json(created, { status: 201 })
      }
      const companyMatch = /^\/api\/v1\/companies\/([^/]+)(?:\/active)?$/.exec(
        call.path,
      )
      if (companyMatch) {
        const target = companies.find((item) => item.id === companyMatch[1])
        if (!target)
          return Response.json(
            { error: { code: 'resource.not_found' } },
            { status: 404 },
          )
        if (call.method === 'PATCH') target.name = JSON.parse(call.body).name
        if (call.method === 'PUT')
          target.is_active = JSON.parse(call.body).is_active
        return Response.json(target)
      }
      if (call.path.startsWith('/api/v1/users/')) {
        const id = call.path.split('/')[4]
        const target = users.find((user) => user.id === id)
        if (
          call.method === 'POST' &&
          call.path.endsWith('/temporary-password')
        ) {
          return Response.json({
            user_id: id,
            username: target?.username ?? regularUser.username,
            temporary_password: options.temporaryPassword ?? 'Temp-Pass-123',
            must_change_password: true,
          })
        }
        if (target && call.method === 'PUT' && call.path.endsWith('/active')) {
          // 讓列表重新載入後反映新狀態（#527：停用後再啟用）。
          target.is_active = (
            JSON.parse(String(init?.body)) as { is_active: boolean }
          ).is_active
        }
        if (
          target &&
          call.method === 'POST' &&
          call.path.endsWith(':reactivate')
        ) {
          target.is_active = true
        }
        return Response.json(target ?? options.detailUser ?? regularUser)
      }
      return Response.json(company)
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  const count = (method: string, path: string | RegExp) =>
    calls.filter(
      (item) =>
        item.method === method &&
        (typeof path === 'string' ? item.path === path : path.test(item.path)),
    ).length
  return { calls, count }
}

function renderUsers(
  pageProps: {
    detailUserId?: string | null
    initialQuery?: string
    viewer?: CurrentUser
    onQueryApplied?: (query: string) => void
    onTemporaryPassword?: (
      username: string,
      password: string,
      source?: 'created' | 'reset' | 'invitation',
    ) => void
    onFilterChange?: (key: string, value: string) => void
  } = {},
) {
  const onTemporaryPassword = pageProps.onTemporaryPassword ?? vi.fn()
  return render(
    <DataMemoryRouter>
      <CurrentUserProvider
        value={{ user: pageProps.viewer ?? currentUser, clear: vi.fn() }}
      >
        <UsersPage
          onTemporaryPassword={onTemporaryPassword}
          detailUserId={pageProps.detailUserId}
          initialQuery={pageProps.initialQuery}
          onFilterChange={pageProps.onFilterChange}
          onQueryApplied={pageProps.onQueryApplied}
        />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('UsersPage 帳號詳情', () => {
  it('人員手機列顯示名稱、公司或帳號、狀態與查看操作', async () => {
    stubBackend()
    renderUsers()

    await screen.findByRole('link', { name: '鄧安娜' })
    const row = document.querySelector('.users-mobile-card-row')
    expect(row).not.toBeNull()
    expect(within(row as HTMLElement).getByText('鄧安娜')).toBeVisible()
    expect(
      row?.querySelector('.users-mobile-company, .users-company-shared'),
    ).toBeVisible()
    expect(
      row?.querySelector('.users-mobile-company, .users-company-shared'),
    ).toHaveTextContent('示範公司／工程部')
    expect(
      within(row as HTMLElement).getByRole('checkbox', {
        name: '選取 anna.deng',
      }),
    ).toBeEnabled()
    expect(
      within(row as HTMLElement).getByRole('link', { name: '查看' }),
    ).toBeVisible()
  })

  it('沒有專案篩選整列可點選', async () => {
    stubBackend()
    const onFilterChange = vi.fn()
    renderUsers({ onFilterChange })

    await screen.findByRole('checkbox', { name: '沒有專案的人員' })
    fireEvent.click(screen.getByText('沒有專案的人員'))
    expect(onFilterChange).toHaveBeenCalledWith('without_projects', 'true')
  })

  it('counts 載入中停用狀態分段且不顯示假計數', async () => {
    const listGate = deferred<void>()
    stubBackend({
      hold: (call) => (call.path === '/api/v1/users' ? listGate : undefined),
    })
    renderUsers()

    const active = screen.getByRole('button', { name: '啟用中' })
    const inactive = screen.getByRole('button', { name: '已停用' })
    expect(active).toBeDisabled()
    expect(inactive).toBeDisabled()
    expect(screen.queryByRole('button', { name: /（0）/ })).toBeNull()

    await act(async () => listGate.resolve())
    expect(
      await screen.findByRole('button', { name: '啟用中（1）' }),
    ).toBeEnabled()
    expect(screen.getByRole('button', { name: '已停用（0）' })).toBeEnabled()
  })

  it('uses server-wide counts across pages and redacts deleted rows', async () => {
    const deleted = {
      ...regularUser,
      id: 'deleted-user',
      username: 'former.private',
      email: 'former@example.test',
      name_zh: '已刪除者私名',
      is_active: false,
      deleted_at: '2026-12-01T00:00:00Z',
    }
    const nextPageUser = {
      ...regularUser,
      id: 'user-page-2',
      username: 'page.two',
      name_zh: '第二頁人員',
    }
    const counts = { all: 243, active: 102, inactive: 121, deleted: 20 }
    const backend = stubBackend({
      users: [regularUser, deleted],
      usersByCursor: { 'cursor-2': [nextPageUser] },
      nextCursor: 'cursor-2',
      counts,
    })
    renderUsers()

    expect(
      await screen.findByRole('button', { name: '啟用中（102）' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('button', { name: '已停用（121）' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^全部/ })).toBeNull()
    expect(screen.getByText('已刪除人員：20')).toBeInTheDocument()

    const row = screen.getByRole('row', { name: /已刪除人員/ })
    expect(row).not.toHaveTextContent('former.private')
    expect(row).not.toHaveTextContent('former@example.test')
    expect(row).not.toHaveTextContent('已刪除者私名')
    expect(row).not.toHaveTextContent('示範公司')
    expect(within(row).queryByRole('link')).toBeNull()
    expect(within(row).queryByRole('checkbox')).toBeNull()
    expect(within(row).getByText('已刪除')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    expect(
      await screen.findByRole('row', { name: /第二頁人員/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '啟用中（102）' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '已停用（121）' }),
    ).toBeInTheDocument()
    expect(screen.getByText('已刪除人員：20')).toBeInTheDocument()
    expect(
      backend.calls.filter((call) => call.path === '/api/v1/users'),
    ).toHaveLength(2)
  })

  it('人員管理者走 /users 且不讀專案/管理權、不顯示重設密碼', async () => {
    const backend = stubBackend()
    const viewer = {
      ...currentUser,
      id: 'manager-1',
      is_admin: false,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    renderUsers({ detailUserId: 'user-1', viewer })

    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(backend.count('GET', '/api/v1/users')).toBeGreaterThan(0)
    expect(backend.count('GET', /\/module-delegate\/users/)).toBe(0)
    expect(backend.count('GET', /\/participating-projects$/)).toBe(0)
    expect(backend.count('GET', /\/management-rights$/)).toBe(0)
    expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: '儲存管理權' })).toBeNull()
  })

  it('人員管理者清單只顯示兩段 server 計數狀態', async () => {
    const backend = stubBackend({
      counts: { all: 30, active: 12, inactive: 15, deleted: 3 },
    })
    const viewer = {
      ...currentUser,
      id: 'manager-1',
      is_admin: false,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    renderUsers({ viewer })

    expect(
      await screen.findByRole('button', { name: '啟用中（12）' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('button', { name: '已停用（15）' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^全部/ })).toBeNull()
    expect(backend.count('GET', '/api/v1/users')).toBeGreaterThan(0)
    expect(backend.count('GET', /\/management-rights$/)).toBe(0)
    expect(backend.count('GET', /\/participating-projects$/)).toBe(0)
  })

  it('欄位不全的管理權摘要在手機卡片仍明確可見', async () => {
    const incomplete = {
      ...regularUser,
      management_rights: { people: false } as unknown as NonNullable<
        User['management_rights']
      >,
    }
    stubBackend({ users: [incomplete] })
    renderUsers()

    await screen.findByRole('link', { name: '鄧安娜' })
    const row = document.querySelector('.users-mobile-card-row')
    const rightsCell = row?.querySelector('td[data-label="管理權"]')
    expect(rightsCell).toHaveAttribute('data-has-management', 'true')
    expect(
      within(rightsCell as HTMLElement).getByText('管理權摘要暫時無法取得'),
    ).toBeVisible()
  })

  it('管理權摘要保留在手機卡片底列，且查看仍為獨立操作', async () => {
    const manager = {
      ...regularUser,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    stubBackend({ users: [manager] })
    renderUsers()

    await screen.findByRole('link', { name: '鄧安娜' })
    const row = document.querySelector('.users-mobile-card-row')
    expect(row).not.toBeNull()
    const rightsCell = row?.querySelector('td[data-label="管理權"]')
    expect(rightsCell).toHaveAttribute('data-has-management', 'true')
    expect(
      within(rightsCell as HTMLElement).getByText('人員管理'),
    ).toBeVisible()
    expect(
      within(row as HTMLElement).getByRole('link', { name: '查看' }),
    ).toHaveAttribute('href', '/accounts/user-1')
  })

  it('人員管理者看摘要預覽並全部還原／全部不還原，沒有批次啟用入口', async () => {
    const inactive = { ...regularUser, is_active: false }
    const backend = stubBackend({
      users: [inactive],
      detailUser: inactive,
      preview: {
        management_rights: {
          people: false,
          all_projects: false,
          templates: false,
        },
        is_admin: false,
        manager_project_count: 1,
        // 摘要預覽沒有逐項內容。
        project_memberships: undefined,
        tasks: undefined,
        project_count: 2,
        task_count: 1,
        role_summary: [
          { role_id: 'manager', role_name: '專案經理', count: 1 },
          { role_id: 'inspector', role_name: '專案查核人員', count: 1 },
        ],
      } as unknown as Partial<RestorePreview>,
    })
    const viewer = {
      ...currentUser,
      id: 'manager-1',
      is_admin: false,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    const rendered = renderUsers({ detailUserId: inactive.id, viewer })
    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(screen.queryByRole('button', { name: '批次啟用帳號' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
    expect(await screen.findByText('專案經理：1 個專案')).toBeVisible()
    expect(screen.getByText('擔任專案經理的專案數：1')).toBeVisible()
    expect(screen.getByText('將恢復的管理權：無')).toBeVisible()
    // 摘要沒有專案與任務名稱，也沒有逐項勾選。
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByLabelText('全部還原'))
    fireEvent.click(screen.getByRole('button', { name: '確認啟用帳號' }))
    await waitFor(() => expect(backend.count('POST', /:reactivate$/)).toBe(1))
    const sent = backend.calls.find((call) => /:reactivate$/.test(call.path))
    expect(JSON.parse(sent?.body ?? '{}')).toEqual({
      restore: { project_ids: [], task_ids: [], restore_all: true },
    })
    expect(backend.count('GET', /deactivation-check$/)).toBe(0)

    rendered.unmount()
    const active = { ...regularUser, is_active: true }
    const activeBackend = stubBackend({ users: [active], detailUser: active })
    renderUsers({ detailUserId: active.id, viewer })
    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(screen.getByRole('region', { name: '基本資料' })).toHaveTextContent(
      '啟用中',
    )
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    expect(await screen.findByText('引用專案數：3')).toBeVisible()
    expect(screen.getByText('未完成指派數：2')).toBeVisible()
    expect(screen.getByText(/唯一專案經理/)).toBeVisible()
    expect(activeBackend.count('GET', /delete-impact$/)).toBe(1)
    expect(activeBackend.count('GET', /deactivation-check$/)).toBe(0)
    expect(
      activeBackend.calls.some((call) => /projects|tasks/i.test(call.body)),
    ).toBe(false)
    expect(activeBackend.count('GET', /participating-projects$/)).toBe(0)
    expect(activeBackend.count('GET', /reactivation-preview$/)).toBe(0)
  })

  describe('人員管理者重新啟用擔任經理的人', () => {
    const peopleManager = {
      ...currentUser,
      id: 'manager-1',
      is_admin: false,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    const summary = (managerCount: number) =>
      ({
        management_rights: {
          people: false,
          all_projects: false,
          templates: false,
        },
        is_admin: false,
        manager_project_count: managerCount,
        project_memberships: undefined,
        tasks: undefined,
        project_count: 2,
        task_count: 0,
        role_summary: [
          { role_id: 'engineer', role_name: '專案工程師', count: 2 },
        ],
      }) as unknown as Partial<RestorePreview>

    it('預設全部還原，「全部不還原」停用並說明原因', async () => {
      const inactive = { ...regularUser, is_active: false }
      const backend = stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: summary(1),
      })
      renderUsers({ detailUserId: inactive.id, viewer: peopleManager })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      await screen.findByText('擔任專案經理的專案數：1')
      expect(screen.getByLabelText('全部還原')).toBeChecked()
      expect(screen.getByLabelText(/全部不還原/)).toBeDisabled()
      expect(
        screen.getByText(/此人是專案經理，移出經理須由系統管理員處理/),
      ).toBeVisible()
      // 不必動任何選項，直接確認就是全部還原。
      fireEvent.click(screen.getByRole('button', { name: '確認啟用帳號' }))
      await waitFor(() =>
        expect(backend.count('POST', /:reactivate$/)).toBe(1),
      )
      const sent = backend.calls.find((call) => /:reactivate$/.test(call.path))
      expect(JSON.parse(sent?.body ?? '{}')).toEqual({
        restore: { project_ids: [], task_ids: [], restore_all: true },
      })
    })

    it('不是經理的人仍預設全部不還原，兩個選項都可選', async () => {
      const inactive = { ...regularUser, is_active: false }
      stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: summary(0),
      })
      renderUsers({ detailUserId: inactive.id, viewer: peopleManager })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      await screen.findByText('擔任專案經理的專案數：0')
      expect(screen.getByLabelText(/全部不還原/)).toBeChecked()
      expect(screen.getByLabelText(/全部不還原/)).toBeEnabled()
      expect(screen.queryByText(/移出經理須由系統管理員處理/)).toBeNull()
    })

    it('後端回 422 時顯示白話原因，而不是通用的「項目已變動」', async () => {
      const inactive = { ...regularUser, is_active: false }
      stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: summary(0),
        fail: (call) => /:reactivate$/.test(call.path),
        failureStatus: 422,
        failureCode: 'user.restore_selection_invalid',
        failureDetails: ['此人是專案經理，移出經理須由系統管理員處理'],
      })
      renderUsers({ detailUserId: inactive.id, viewer: peopleManager })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      await screen.findByText('擔任專案經理的專案數：0')
      fireEvent.click(screen.getByRole('button', { name: '確認啟用帳號' }))
      expect(
        await screen.findByText('此人是專案經理，移出經理須由系統管理員處理'),
      ).toBeVisible()
      expect(screen.queryByText('恢復項目已變動，請重新載入預覽。')).toBeNull()
    })

    it('後端 details 只有英文時不外露，維持通用的「項目已變動」', async () => {
      const inactive = { ...regularUser, is_active: false }
      stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: summary(0),
        fail: (call) => /:reactivate$/.test(call.path),
        failureStatus: 422,
        failureCode: 'user.restore_selection_invalid',
        failureDetails: ['membership 7 is a manager'],
      })
      renderUsers({ detailUserId: inactive.id, viewer: peopleManager })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      await screen.findByText('擔任專案經理的專案數：0')
      fireEvent.click(screen.getByRole('button', { name: '確認啟用帳號' }))
      expect(
        await screen.findByText('恢復項目已變動，請重新載入預覽。'),
      ).toBeVisible()
      expect(screen.queryByText(/membership 7/)).toBeNull()
    })
  })

  describe('重新啟用預覽顯示回去後的角色（#1071 裁定）', () => {
    const rights = { people: false, all_projects: false, templates: false }

    it('人員管理者摘要只顯示已有其他經理的專案數，不含專案名稱', async () => {
      const inactive = { ...regularUser, is_active: false }
      stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: {
          management_rights: rights,
          is_admin: false,
          manager_project_count: 2,
          manager_demoted_count: 1,
          project_memberships: undefined,
          tasks: undefined,
          project_count: 2,
          task_count: 0,
          role_summary: [
            { role_id: 'manager', role_name: '專案經理', count: 2 },
          ],
        } as unknown as Partial<RestorePreview>,
      })
      renderUsers({
        detailUserId: inactive.id,
        viewer: {
          ...currentUser,
          id: 'manager-1',
          is_admin: false,
          management_rights: { ...rights, people: true },
        },
      })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      expect(
        await screen.findByText('其中 1 個專案已有其他經理，回去後改為工程師'),
      ).toBeVisible()
      // 原規則不變：擔任經理的人仍只能全部還原。
      expect(screen.getByLabelText(/全部不還原/)).toBeDisabled()
    })

    it('沒有專案要降級時摘要不顯示這一句', async () => {
      const inactive = { ...regularUser, is_active: false }
      stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: {
          management_rights: rights,
          is_admin: false,
          manager_project_count: 1,
          manager_demoted_count: 0,
          project_memberships: undefined,
          tasks: undefined,
          project_count: 1,
          task_count: 0,
          role_summary: [
            { role_id: 'manager', role_name: '專案經理', count: 1 },
          ],
        } as unknown as Partial<RestorePreview>,
      })
      renderUsers({
        detailUserId: inactive.id,
        viewer: {
          ...currentUser,
          id: 'manager-1',
          is_admin: false,
          management_rights: { ...rights, people: true },
        },
      })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      await screen.findByText('擔任專案經理的專案數：1')
      expect(screen.queryByText(/已有其他經理/)).toBeNull()
    })

    it('Admin 逐項清單在每個專案旁寫出回去後的角色', async () => {
      const inactive = { ...regularUser, is_active: false }
      stubBackend({
        users: [inactive],
        detailUser: inactive,
        preview: {
          management_rights: rights,
          is_admin: false,
          manager_project_count: 2,
          project_memberships: [
            {
              project_id: 'p1',
              project_code: 'P-1',
              project_name: '已有接任經理',
              role_id: 'manager',
              role_name: '專案經理',
              restored_role_id: 'engineer',
              restored_role_name: '專案工程師',
            },
            {
              project_id: 'p2',
              project_code: 'P-2',
              project_name: '無人接任',
              role_id: 'manager',
              role_name: '專案經理',
              restored_role_id: 'manager',
              restored_role_name: '專案經理',
            },
          ],
          tasks: [],
        },
      })
      renderUsers({ detailUserId: inactive.id })
      await screen.findByRole('heading', { name: '鄧安娜' })
      fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
      const demoted = await screen.findByLabelText(/P-1／已有接任經理/)
      expect(demoted.closest('label')).toHaveTextContent(
        '回去後的角色：專案工程師（已有其他專案經理）',
      )
      const kept = screen.getByLabelText(/P-2／無人接任/)
      expect(kept.closest('label')).toHaveTextContent('回去後的角色：專案經理')
      expect(kept.closest('label')).not.toHaveTextContent('已有其他專案經理')
    })
  })

  it('人員管理者直開系統管理員詳情時不顯示識別資料或管理操作', async () => {
    const systemAdmin = {
      ...regularUser,
      username: 'private-admin',
      email: 'private-admin@example.test',
      name_zh: '不應曝光的管理員',
      is_admin: true,
      is_system: true,
    }
    const backend = stubBackend({
      users: [systemAdmin],
      detailUser: systemAdmin,
    })
    const viewer = {
      ...currentUser,
      id: 'manager-1',
      is_admin: false,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    renderUsers({ detailUserId: systemAdmin.id, viewer })

    expect(
      await screen.findByText('你沒有權限查看系統管理員帳號。'),
    ).toBeVisible()
    expect(document.body).not.toHaveTextContent('private-admin')
    expect(document.body).not.toHaveTextContent('private-admin@example.test')
    expect(document.body).not.toHaveTextContent('不應曝光的管理員')
    expect(backend.count('GET', /\/management-rights$/)).toBe(0)
    expect(backend.count('GET', /\/participating-projects$/)).toBe(0)
    expect(backend.count('POST', /\/temporary-password$/)).toBe(0)
  })

  it('初始搜尋只發一次過濾請求，顯示符合條件的帳號', async () => {
    const other = {
      ...regularUser,
      id: 'user-2',
      username: 'bob.lin',
      name_zh: '林鮑伯',
    }
    const backend = stubBackend({
      users: [other],
      usersByQuery: { 鄧: [regularUser] },
    })
    renderUsers({ initialQuery: '  鄧  ' })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '搜尋' })).toBeEnabled(),
    )
    const requests = backend.calls.filter(
      (call) => call.path === '/api/v1/users',
    )
    expect(requests).toHaveLength(1)
    expect(requests[0].q).toBe('鄧')
    expect(screen.getByRole('row', { name: /anna\.deng/ })).toBeVisible()
    expect(screen.queryByRole('row', { name: /bob\.lin/ })).toBeNull()
  })

  it('掛載後 initialQuery 改變仍會重新搜尋', async () => {
    const other = {
      ...regularUser,
      id: 'user-2',
      username: 'bob.lin',
      name_zh: '林鮑伯',
    }
    const backend = stubBackend({
      usersByQuery: { '': [regularUser], 林: [other] },
    })
    const view = renderUsers({ initialQuery: '' })
    await screen.findByRole('row', { name: /anna\.deng/ })
    view.rerender(
      <DataMemoryRouter>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <UsersPage initialQuery=" 林 " onTemporaryPassword={vi.fn()} />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    expect(await screen.findByRole('row', { name: /bob\.lin/ })).toBeVisible()
    expect(screen.queryByRole('row', { name: /anna\.deng/ })).toBeNull()
    expect(
      backend.calls
        .filter((call) => call.path === '/api/v1/users')
        .map((call) => call.q),
    ).toEqual(['', '林'])
  })

  it('帳號詳情第一次失敗後可重新載入成功', async () => {
    let attempts = 0
    const backend = stubBackend({
      users: [],
      detailUser: regularUser,
      fail: (call) => call.path === '/api/v1/users/user-1' && ++attempts === 1,
    })
    renderUsers({ detailUserId: 'user-1' })
    expect(await screen.findByRole('alert')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))

    expect(
      await screen.findByRole('heading', { name: '鄧安娜' }),
    ).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(backend.count('GET', '/api/v1/users/user-1')).toBe(2)
  })

  it('帳號詳情重試仍失敗時，警示承接焦點；初次失敗不搶焦點', async () => {
    let attempts = 0
    stubBackend({
      users: [],
      detailUser: regularUser,
      fail: (call) => call.path === '/api/v1/users/user-1' && ++attempts <= 2,
    })
    renderUsers({ detailUserId: 'user-1' })
    const first = await screen.findByRole('alert')
    await flushEffects()
    expect(first).not.toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus(), {
      timeout: 5000,
    })
  })

  it('空清單晚到不清除詳情錯誤，按重新載入才重試', async () => {
    const listGate = deferred<void>()
    let attempts = 0
    const backend = stubBackend({
      users: [],
      detailUser: regularUser,
      hold: (call) => (call.path === '/api/v1/users' ? listGate : undefined),
      fail: (call) => call.path === '/api/v1/users/user-1' && ++attempts === 1,
    })
    renderUsers({ detailUserId: 'user-1' })
    const alert = await screen.findByRole('alert')
    expect(alert).toBeVisible()

    // 詳情先失敗、空清單後完成；背景回應不能代替使用者按重試。
    await act(async () => listGate.resolve())
    expect(backend.count('GET', '/api/v1/users/user-1')).toBe(1)
    expect(alert).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))

    expect(
      await screen.findByRole('heading', { name: '鄧安娜' }),
    ).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(backend.count('GET', '/api/v1/users/user-1')).toBe(2)
  })

  it('列表使用 User.company_name 且不載入全公司清單', async () => {
    const backend = stubBackend()
    renderUsers({
      initialQuery: '',
    })

    const row = await screen.findByRole('row', { name: /anna\.deng/ })
    const company = row.querySelector(
      '.users-mobile-company, .users-company-shared',
    )
    expect(company).toBeVisible()
    expect(company).toHaveTextContent('示範公司／工程部')
    expect(backend.count('GET', '/api/v1/companies')).toBe(0)
  })

  it('開啟公司連結表單時才載入公司選項', async () => {
    const backend = stubBackend()
    renderUsers({ detailUserId: 'user-1' })

    const row = (
      await screen.findByRole('heading', { name: '鄧安娜' })
    ).closest('section')!
    expect(backend.count('GET', '/api/v1/companies')).toBe(0)
    fireEvent.click(within(row).getByRole('button', { name: '修改公司連結' }))

    await waitFor(() => {
      expect(backend.count('GET', '/api/v1/companies')).toBe(1)
    })
    expect(
      await within(
        screen.getByRole('heading', { name: '連結公司' }).closest('form')!,
      ).findByRole('option', { name: '示範公司' }),
    ).toBeVisible()
  })

  it('shows basic account data without the list or create form', async () => {
    stubBackend()
    renderUsers({ detailUserId: 'user-1' })

    expect(
      await screen.findByRole('heading', { name: '鄧安娜' }),
    ).toBeVisible()
    expect(screen.getByText('anna.deng', { selector: 'dd' })).toBeVisible()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: '新增人員' })).toBeNull()
  })

  it('詳情分開一般編輯與危險操作並保留臨時密碼重設', async () => {
    stubBackend()
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })

    expect(screen.queryByText('更多')).not.toBeInTheDocument()
    const editActions = screen.getByRole('button', {
      name: '修改基本資料',
    }).parentElement!
    expect(
      within(editActions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['修改基本資料', '修改公司連結'])
    // 觸發鈕只用外框紅，實心紅留給確認框裡的最終確認鈕。
    const actions = screen.getByRole('region', { name: '危險操作' })
    const labels = within(actions)
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toEqual(['停用帳號', '重設臨時密碼'])
    const trigger = within(actions).getByRole('button', { name: '停用帳號' })
    expect(trigger).toHaveClass('btn-danger-outline')
    expect(trigger).not.toHaveClass('btn-danger')
  })

  it('deactivation uses the name and shows a success notice', async () => {
    const backend = stubBackend()
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))

    const box = await screen.findByRole('region', { name: '操作確認' })
    expect(box).toHaveTextContent(
      '要停用的帳號：鄧安娜（anna.deng）他會立刻被登出，之後不能再登入。',
    )
    expect(box).toHaveTextContent(
      '他的管理權與專案成員關係會先留著，重新啟用前會先顯示將恢復的專案角色與管理權，再由你確認。',
    )
    const confirm = within(box).getByRole('button', { name: '確認停用帳號' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(1),
    )
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent('鄧安娜 已停用。')
    // UDS-R18：停用確認框已消失，成功結果承接焦點（effect 交接，需等待）。
    await waitFor(() => expect(notice).toHaveFocus())
  })

  it('keeps success notices with the changed account', async () => {
    const secondUser = {
      ...regularUser,
      id: 'user-2',
      username: 'lin.chen',
      name_zh: '林陳美',
    }
    const backend = stubBackend({ users: [regularUser, secondUser] })
    const view = renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    const box = await screen.findByRole('region', { name: '操作確認' })
    const confirm = within(box).getByRole('button', { name: '確認停用帳號' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(1),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      '鄧安娜 已停用。',
    )

    view.rerender(
      <DataMemoryRouter>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <UsersPage detailUserId="user-2" onTemporaryPassword={vi.fn()} />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    expect(
      await screen.findByRole('heading', { name: '林陳美' }),
    ).toBeVisible()
    expect(screen.queryByText('鄧安娜 已停用。')).toBeNull()
  })

  it('keeps system and non-local account edits disabled and hides status actions', async () => {
    const protectedAccount = {
      ...regularUser,
      is_system: true,
      auth_source: 'external',
    }
    stubBackend({ users: [protectedAccount] })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(screen.getByRole('button', { name: '修改基本資料' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '修改公司連結' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '設為系統管理員' })).toBeNull()
    expect(screen.queryByRole('button', { name: '停用帳號' })).toBeNull()
  })

  it('由帳號詳情重設臨時密碼並只回報這次結果', async () => {
    const onTemporaryPassword = vi.fn()
    const backend = stubBackend({ temporaryPassword: 'One-Time-123' })
    renderUsers({ detailUserId: 'user-1', onTemporaryPassword })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))

    await waitFor(() => {
      expect(
        backend.count('POST', '/api/v1/users/user-1/temporary-password'),
      ).toBe(1)
      expect(onTemporaryPassword).toHaveBeenCalledWith(
        'anna.deng',
        'One-Time-123',
        'reset',
        '鄧安娜',
      )
    })
  })

  it('重設逾時後只讀取新狀態，讀取成功前不解鎖且不重送', async () => {
    let resetAttempts = 0
    let detailReads = 0
    const backend = stubBackend({
      throwFor: (call) => {
        if (
          call.method === 'POST' &&
          call.path.endsWith('/temporary-password')
        ) {
          resetAttempts += 1
          if (resetAttempts === 1) return new RequestTimeoutError('POST')
        }
        if (call.method === 'GET' && call.path === '/api/v1/users/user-1') {
          detailReads += 1
          if (detailReads === 2) throw new Error('status unavailable')
        }
        return null
      },
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })

    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))
    expect(await screen.findByText(/還不確定有沒有重設密碼/)).toBeVisible()
    expect(backend.count('POST', /temporary-password$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/目前無法讀取最新帳號狀態/)).toBeVisible()
    expect(backend.count('POST', /temporary-password$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/已重新讀取最新帳號狀態/)).toBeVisible()
    expect(backend.count('POST', /temporary-password$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))
    await waitFor(() =>
      expect(backend.count('POST', /temporary-password$/)).toBe(2),
    )
  })

  it('邀請逾時後只讀最新狀態，失敗讀取不解鎖且不自動重寄', async () => {
    let sends = 0
    let detailReads = 0
    const invitedUser = {
      ...regularUser,
      account_activation: 'pending_invitation' as const,
      invitation: { state: 'sent' as const },
    }
    const backend = stubBackend({
      users: [invitedUser],
      throwFor: (call) => {
        if (call.method === 'POST' && call.path.endsWith('/invitations')) {
          sends += 1
          if (sends === 1) return new RequestTimeoutError('POST')
        }
        if (call.method === 'GET' && call.path === '/api/v1/users/user-1') {
          detailReads += 1
          if (detailReads === 2) throw new Error('status unavailable')
        }
        return null
      },
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })

    fireEvent.click(screen.getByRole('button', { name: '重寄邀請' }))
    expect(await screen.findByText(/這項帳號操作結果還不確定/)).toBeVisible()
    expect(backend.count('POST', /\/invitations$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/目前無法讀取最新帳號狀態/)).toBeVisible()
    expect(backend.count('POST', /\/invitations$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/已重新讀取最新帳號狀態/)).toBeVisible()
    expect(backend.count('POST', /\/invitations$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重寄邀請' }))
    await waitFor(() =>
      expect(backend.count('POST', /\/invitations$/)).toBe(2),
    )
  })

  it.each([
    { label: '撤銷邀請', method: 'DELETE' },
    { label: '改用臨時密碼', method: 'POST' },
  ])('$label 逾時後重新讀取成功前不再寫入', async ({ label, method }) => {
    let writes = 0
    let detailReads = 0
    const invitedUser = {
      ...regularUser,
      account_activation: 'pending_invitation' as const,
      invitation: { state: 'sent' as const },
    }
    const backend = stubBackend({
      users: [invitedUser],
      temporaryPassword: 'Invitation-Once-123',
      throwFor: (call) => {
        if (
          call.method === method &&
          ((method === 'DELETE' && call.path.endsWith('/invitations')) ||
            (method === 'POST' && call.path.endsWith('/invitation-fallback')))
        ) {
          writes += 1
          if (writes === 1) return new RequestTimeoutError(method)
        }
        if (call.method === 'GET' && call.path === '/api/v1/users/user-1') {
          detailReads += 1
          if (detailReads === 2) throw new Error('status unavailable')
        }
        return null
      },
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })

    fireEvent.click(screen.getByRole('button', { name: label }))
    fireEvent.click(
      await screen
        .findAllByRole('button', { name: label })
        .then((buttons) => buttons[1]),
    )
    expect(await screen.findByText(/這項帳號操作結果還不確定/)).toBeVisible()
    expect(backend.count(method, /\/(invitations|invitation-fallback)$/)).toBe(
      1,
    )
    expect(screen.getByRole('button', { name: label })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/目前無法讀取最新帳號狀態/)).toBeVisible()
    expect(backend.count(method, /\/(invitations|invitation-fallback)$/)).toBe(
      1,
    )
    expect(screen.getByRole('button', { name: label })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/已重新讀取最新帳號狀態/)).toBeVisible()
    expect(backend.count(method, /\/(invitations|invitation-fallback)$/)).toBe(
      1,
    )
    expect(screen.getByRole('button', { name: label })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: label }))
    fireEvent.click(
      await screen
        .findAllByRole('button', { name: label })
        .then((buttons) => buttons[1]),
    )
    await waitFor(() =>
      expect(
        backend.count(method, /\/(invitations|invitation-fallback)$/),
      ).toBe(2),
    )
  })

  it('強制更正 Email 逾時後重新 GET 才能再次操作', async () => {
    let overrides = 0
    let detailReads = 0
    const backend = stubBackend({
      throwFor: (call) => {
        if (call.method === 'POST' && call.path.endsWith('/email-overrides')) {
          overrides += 1
          if (overrides === 1) return new RequestTimeoutError('POST')
        }
        if (call.method === 'GET' && call.path === '/api/v1/users/user-1') {
          detailReads += 1
          if (detailReads === 2) throw new Error('status unavailable')
        }
        return null
      },
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '修改基本資料' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '強制更正 Email' }),
    )
    fireEvent.change(screen.getByLabelText('更正後的 Email'), {
      target: { value: 'fixed@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    expect(await screen.findByText(/還不確定 Email 是否已更正/)).toBeVisible()
    expect(backend.count('POST', /email-overrides$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/目前無法讀取最新帳號狀態/)).toBeVisible()
    expect(screen.getByRole('button', { name: '確認更正' })).toBeDisabled()
    expect(backend.count('POST', /email-overrides$/)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號狀態' }))
    expect(await screen.findByText(/已重新讀取最新帳號狀態/)).toBeVisible()
    expect(detailReads).toBeGreaterThan(2)
    expect(backend.count('POST', /email-overrides$/)).toBe(1)
    expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await waitFor(() =>
      expect(backend.count('POST', /email-overrides$/)).toBe(2),
    )
  })

  it('重設臨時密碼失敗時顯示錯誤且不送第二次或清除帳號', async () => {
    const onTemporaryPassword = vi.fn()
    const backend = stubBackend({
      fail: (call) => call.path.endsWith('/temporary-password'),
    })
    renderUsers({ detailUserId: 'user-1', onTemporaryPassword })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByRole('heading', { name: '鄧安娜' })).toBeVisible()
    expect(onTemporaryPassword).not.toHaveBeenCalled()
    expect(
      backend.count('POST', '/api/v1/users/user-1/temporary-password'),
    ).toBe(1)
  })

  it('帳號詳情停用前必須在頁內確認', async () => {
    const backend = stubBackend({ users: [{ ...regularUser }] })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))

    const panel = await screen.findByRole('region', { name: '操作確認' })
    expect(panel).toHaveClass('confirm-box-danger')
    expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(0)
    fireEvent.click(within(panel).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('region', { name: '操作確認' })).toBeNull()
    expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    const confirmed = await screen.findByRole('region', { name: '操作確認' })
    await waitFor(() =>
      expect(
        within(confirmed).getByRole('button', { name: '確認停用帳號' }),
      ).toBeEnabled(),
    )
    fireEvent.click(
      within(confirmed).getByRole('button', { name: '確認停用帳號' }),
    )
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(1),
    )
  })
})

describe('UsersPage 帳號清單導覽', () => {
  it('renders the account name as an unbordered detail link', async () => {
    stubBackend()
    renderUsers({})

    const accountLink = await screen.findByRole('link', { name: '鄧安娜' })
    expect(accountLink).toHaveAttribute('href', '/accounts/user-1')
    expect(accountLink).toHaveClass('users-account-name-link')
    expect(
      screen.queryByRole('button', { name: '鄧安娜' }),
    ).not.toBeInTheDocument()
  })
})

describe('自己的帳號保護（#414）', () => {
  const self = { ...regularUser, id: currentUser.id, username: 'me.admin' }
  it('不可勾選自己，並顯示原因', async () => {
    stubBackend({ users: [self] })
    renderUsers()
    expect(
      await screen.findByRole('checkbox', {
        name: '選取 me.admin',
      }),
    ).toBeDisabled()
    expect(screen.getByText('不能批次停用自己。')).toBeVisible()
  })
  it('原因放在姓名欄，選取欄只留勾選框，不被長句撐寬', async () => {
    stubBackend({ users: [self] })
    renderUsers()
    const box = await screen.findByRole('checkbox', { name: '選取 me.admin' })
    const reason = screen.getByText('不能批次停用自己。')

    expect(box).toHaveAttribute('title', '不能批次停用自己。')
    expect(box).toHaveAccessibleDescription('不能批次停用自己。')
    expect(box.closest('td')).not.toContainElement(reason)
    expect(reason.closest('th')).toBeInTheDocument()
  })
  it('詳情不可重設自己的臨時密碼，並顯示原因', async () => {
    stubBackend({ users: [self] })
    renderUsers({ detailUserId: self.id })
    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
    expect(screen.getByText('請到設定變更自己的密碼。')).toBeVisible()
  })
})

describe('UsersPage 批次停用帳號（#414）', () => {
  it('只送出已選帳號並在請求完成前顯示停用中狀態', async () => {
    const secondUser = { ...regularUser, id: 'user-2', username: 'bob.lin' }
    const gate = deferred()
    const backend = stubBackend({
      users: [regularUser, secondUser],
      hold: (call) =>
        call.path.endsWith(':batch-active-status') ? gate : undefined,
    })
    renderUsers({})
    await screen.findByRole('row', { name: /anna\.deng/ })
    fireEvent.click(screen.getByRole('checkbox', { name: '選取 anna.deng' }))
    const batchTrigger = screen.getByRole('button', { name: '批次停用帳號' })
    expect(batchTrigger).toHaveClass('btn-danger-outline')
    fireEvent.click(batchTrigger)
    fireEvent.click(
      await screen.findByRole('button', { name: '確認停用帳號' }),
    )

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: '正在停用帳號…' }),
      ).toBeDisabled()
    })
    expect(
      backend.calls.find((call) => call.path.endsWith(':batch-active-status')),
    ).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ user_ids: ['user-1'], is_active: false }),
    })
    gate.resolve()
    expect(await screen.findByRole('status')).toHaveTextContent(
      '已停用 1 個帳號',
    )
  })

  it('整批失敗時保留原狀態與勾選，並顯示可讀錯誤', async () => {
    const backend = stubBackend({
      fail: (call) => call.path.endsWith(':batch-active-status'),
    })
    renderUsers({})
    const row = await screen.findByRole('row', { name: /anna\.deng/ })
    fireEvent.click(screen.getByRole('checkbox', { name: '選取 anna.deng' }))
    fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '確認停用帳號' }),
    )

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(within(row).getByText('啟用')).toBeVisible()
    expect(
      screen.getByRole('checkbox', { name: '選取 anna.deng' }),
    ).toBeChecked()
    expect(backend.count('POST', /:batch-active-status$/)).toBe(1)
  })

  it('批次啟用整批失敗時保留原狀態與選取', async () => {
    const backend = stubBackend({
      users: [{ ...regularUser, is_active: false }],
      fail: (call) => call.path.endsWith(':batch-active-status'),
    })
    renderUsers({})
    const row = await screen.findByRole('row', { name: /anna\.deng/ })
    fireEvent.click(screen.getByRole('checkbox', { name: '選取 anna.deng' }))
    fireEvent.click(screen.getByRole('button', { name: '批次啟用帳號' }))
    const box = await screen.findByRole('region', { name: '批次啟用確認' })
    fireEvent.click(within(box).getByRole('button', { name: '確認啟用帳號' }))

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(within(row).getByText('停用')).toBeVisible()
    expect(
      screen.getByRole('checkbox', { name: '選取 anna.deng' }),
    ).toBeChecked()
    expect(backend.count('POST', /:batch-active-status$/)).toBe(1)
  })
})

const userFormCases = [
  {
    name: '使用者資料編輯',
    open: '修改基本資料',
    button: '儲存資料',
    input: '帳號名稱',
    method: 'PATCH',
    path: '/api/v1/users/user-1',
    prepare: (input: HTMLElement) =>
      fireEvent.change(input, { target: { value: 'changed' } }),
  },
  {
    name: '使用者公司連結',
    open: '修改公司連結',
    button: '儲存公司連結',
    input: '公司',
    method: 'PUT',
    path: '/api/v1/users/user-1/company',
    prepare: (input: HTMLElement) =>
      fireEvent.change(input, { target: { value: '' } }),
  },
] as const

describe.each(userFormCases)('$name 共用表單', (formCase) => {
  async function openForm(options: Parameters<typeof stubBackend>[0] = {}) {
    const backend = stubBackend(options)
    renderUsers({ detailUserId: 'user-1' })
    const row = (
      await screen.findByRole('heading', { name: '鄧安娜' })
    ).closest('section')!
    fireEvent.click(within(row).getByRole('button', { name: formCase.open }))
    const button = await screen.findByRole('button', { name: formCase.button })
    return {
      backend,
      button,
      form: button.closest('form')!,
      input: within(button.closest('form')!).getByLabelText(formCase.input),
    }
  }

  it('存檔失敗後取消再開表單會清除舊錯誤', async () => {
    const backend = stubBackend({
      fail: (call) =>
        call.method === formCase.method && call.path === formCase.path,
    })
    renderUsers({ detailUserId: 'user-1' })
    const section = (
      await screen.findByRole('heading', { name: '鄧安娜' })
    ).closest('section')!
    fireEvent.click(
      within(section).getByRole('button', { name: formCase.open }),
    )
    const button = await screen.findByRole('button', { name: formCase.button })
    const form = button.closest('form')!
    formCase.prepare(within(form).getByLabelText(formCase.input))
    fireEvent.click(button)
    await screen.findByRole('alert')
    fireEvent.click(within(form).getByRole('button', { name: '取消' }))
    fireEvent.click(
      within(section).getByRole('button', { name: formCase.open }),
    )
    await screen.findByRole('button', { name: formCase.button })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(backend.count(formCase.method, formCase.path)).toBe(1)
  })

  it('實際修改欄位會攔截 beforeunload', async () => {
    const { form, input } = await openForm()
    formCase.prepare(input)
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(form).toBeInTheDocument()
    expect(event.defaultPrevented).toBe(true)
  })

  it('pending 期間只呼叫一次 API，並停用送出按鈕', async () => {
    const gate = deferred()
    const { backend, button, form } = await openForm({
      hold: (call) =>
        call.method === formCase.method && call.path === formCase.path
          ? gate
          : undefined,
    })

    formCase.prepare(within(form).getByLabelText(formCase.input))
    fireEvent.click(button)
    fireEvent.submit(form)
    expect(button).toBeDisabled()
    expect(backend.count(formCase.method, formCase.path)).toBe(1)
    gate.resolve()
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: formCase.button }),
      ).toBeNull(),
    )
  })

  it('IME Enter 不送出真實 API', async () => {
    const { backend, input } = await openForm()
    formCase.prepare(input)
    expectImeEnterIgnored(input)
    expect(backend.count(formCase.method, formCase.path)).toBe(0)
  })

  it('API 失敗後可再次送出', async () => {
    const backend = stubBackend({
      fail: (call) =>
        call.method === formCase.method && call.path === formCase.path,
    })
    renderUsers({ detailUserId: 'user-1' })
    const row = (
      await screen.findByRole('heading', { name: '鄧安娜' })
    ).closest('section')!
    fireEvent.click(within(row).getByRole('button', { name: formCase.open }))
    const button = await screen.findByRole('button', { name: formCase.button })
    formCase.prepare(
      within(button.closest('form')!).getByLabelText(formCase.input),
    )
    fireEvent.click(button)
    await waitFor(() =>
      expect(backend.count(formCase.method, formCase.path)).toBe(1),
    )
    fireEvent.click(button)
    await waitFor(() =>
      expect(backend.count(formCase.method, formCase.path)).toBe(2),
    )
  })
})

describe('使用者公司連結錯誤', () => {
  it('工號衝突時說明如何修正後重試', async () => {
    const unlinkedUser = {
      ...regularUser,
      company_id: null,
      department: null,
      employee_no: null,
      location: null,
    }
    const backend = stubBackend({
      users: [unlinkedUser],
      fail: (call) =>
        call.method === 'PUT' && call.path === '/api/v1/users/user-1/company',
      failureCode: 'user.employee_no_conflict',
      failureStatus: 409,
    })
    renderUsers({ detailUserId: 'user-1' })
    const row = (
      await screen.findByRole('heading', { name: '鄧安娜' })
    ).closest('section')!
    fireEvent.click(within(row).getByRole('button', { name: '修改公司連結' }))
    const form = within(
      screen.getByRole('heading', { name: '連結公司' }).closest('form')!,
    )
    await form.findByRole('option', { name: '示範公司' })
    fireEvent.change(form.getByLabelText('公司'), {
      target: { value: company.id },
    })
    fireEvent.change(form.getByLabelText('工號'), {
      target: { value: 'A001' },
    })
    fireEvent.click(form.getByRole('button', { name: '儲存公司連結' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '這家公司已有相同工號。請修改工號，讓它在該公司內唯一後再試一次。',
    )
    expect(backend.count('PUT', '/api/v1/users/user-1/company')).toBe(1)
  })
})

describe('使用者管理搜尋共用表單', () => {
  it('實際 UsersPage 搜尋維持輸入焦點且同一查詢只送一次 GET', async () => {
    const backend = stubBackend()
    renderUsers()
    await screen.findByRole('row', { name: /anna\.deng/ })
    const input = screen.getByLabelText('搜尋人員')
    input.focus()
    fireEvent.change(input, { target: { value: 'anna' } })
    expect(input).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await screen.findByRole('row', { name: /anna\.deng/ })
    await waitFor(() => {
      expect(
        backend.calls.filter(
          (call) =>
            call.method === 'GET' &&
            call.path === '/api/v1/users' &&
            call.q === 'anna',
        ),
      ).toHaveLength(1)
    })
    expect(input).toHaveFocus()
  })

  it('搜尋 pending 鎖送出，IME 略過，失敗後可重試', async () => {
    const gate = deferred()
    let holding = false
    let failing = false
    const backend = stubBackend({
      hold: (call) =>
        holding && call.method === 'GET' && call.path === '/api/v1/users'
          ? gate
          : undefined,
      fail: (call) =>
        failing && call.method === 'GET' && call.path === '/api/v1/users',
    })
    renderUsers()
    await screen.findByRole('row', { name: /anna\.deng/ })
    const input = screen.getByLabelText('搜尋人員')
    const button = screen.getByRole('button', { name: '搜尋' })
    const form = button.closest('form')!

    const initialCount = backend.count('GET', '/api/v1/users')
    expectImeEnterIgnored(input)
    expect(backend.count('GET', '/api/v1/users')).toBe(initialCount)

    holding = true
    const before = initialCount
    fireEvent.change(input, { target: { value: 'anna' } })
    fireEvent.click(button)
    fireEvent.submit(form)
    expect(button).toBeDisabled()
    expect(backend.count('GET', '/api/v1/users')).toBe(before + 1)
    gate.resolve()
    await waitFor(() => expect(button).toBeEnabled())

    failing = true
    fireEvent.click(button)
    await waitFor(() =>
      expect(backend.count('GET', '/api/v1/users')).toBe(before + 2),
    )
    failing = false
    fireEvent.click(button)
    await waitFor(() =>
      expect(backend.count('GET', '/api/v1/users')).toBe(before + 3),
    )
  })
})

const companyFormCases = [
  {
    name: '公司管理搜尋',
    button: '搜尋',
    field: '搜尋公司',
    method: 'GET',
    path: '/api/v1/companies',
  },
  {
    name: '公司管理新增',
    button: '新增公司',
    field: '公司名稱',
    method: 'POST',
    path: '/api/v1/companies',
  },
] as const

describe.each(companyFormCases)('$name 共用表單', (formCase) => {
  async function setup() {
    const gate = deferred()
    let hold = false
    let fail = false
    const backend = stubBackend({
      hold: (call) =>
        hold && call.method === formCase.method && call.path === formCase.path
          ? gate
          : undefined,
      fail: (call) =>
        fail && call.method === formCase.method && call.path === formCase.path,
    })
    render(
      <DataMemoryRouter
        initialEntries={[
          formCase.method === 'POST' ? '/companies/new' : '/companies',
        ]}
      >
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    if (formCase.method === 'GET') await screen.findByText('示範公司')
    const button = screen.getByRole('button', { name: formCase.button })
    const form = button.closest('form')!
    const field = within(form).getByLabelText(formCase.field)
    if (formCase.method === 'POST') {
      fireEvent.change(field, { target: { value: '第二示範公司' } })
    } else {
      fireEvent.change(field, { target: { value: '示範' } })
    }
    return {
      backend,
      button,
      field,
      form,
      baseline: backend.count(formCase.method, formCase.path),
      gate,
      hold: () => {
        hold = true
      },
      fail: (value: boolean) => {
        fail = value
      },
    }
  }

  it('真實頁面 API pending 時只送一次，並停用按鈕', async () => {
    const test = await setup()
    test.hold()
    fireEvent.click(test.button)
    fireEvent.submit(test.form)
    expect(
      screen.getByRole('button', { name: formCase.button }),
    ).toBeDisabled()
    const expected = test.baseline + 1
    if (formCase.method === 'POST') {
      expect(test.backend.count(formCase.method, formCase.path)).toBe(expected)
    } else {
      await waitFor(() =>
        expect(test.backend.count(formCase.method, formCase.path)).toBe(
          expected,
        ),
      )
    }
    test.gate.resolve()
    if (formCase.method === 'POST') {
      expect(
        await screen.findByRole('heading', { name: '第二示範公司' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('button', { name: formCase.button }),
      ).not.toBeInTheDocument()
    } else {
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: formCase.button }),
        ).toBeEnabled(),
      )
    }
  })

  it('IME Enter 不送出真實 API', async () => {
    const test = await setup()
    expectImeEnterIgnored(test.field)
    expect(test.backend.count(formCase.method, formCase.path)).toBe(
      test.baseline,
    )
  })

  it('API 失敗後可以再次送出', async () => {
    const test = await setup()
    const expected = test.baseline + 1
    test.fail(true)
    fireEvent.click(test.button)
    if (formCase.method === 'POST') {
      expect(test.backend.count(formCase.method, formCase.path)).toBe(expected)
    } else {
      await waitFor(() =>
        expect(test.backend.count(formCase.method, formCase.path)).toBe(
          expected,
        ),
      )
    }
    await screen.findByRole('alert')
    test.fail(false)
    fireEvent.click(screen.getByRole('button', { name: formCase.button }))
    await waitFor(() =>
      expect(test.backend.count(formCase.method, formCase.path)).toBe(
        expected + 1,
      ),
    )
  })
})

describe('UsersPage 操作確認框（#507）', () => {
  it('確認控制不在表單內，也不提交外層表單', async () => {
    const gate = deferred()
    const backend = stubBackend({
      hold: (call) =>
        call.path.endsWith('/deactivation-check') ? gate : undefined,
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    const box = await screen.findByRole('region', { name: '操作確認' })
    const confirm = within(box).getByRole('button', { name: '確認停用帳號' })
    expect(confirm.closest('form')).toBeNull()
    // 停用檢查非同步完成前按鈕不可用，避免把未就緒點擊當成實際操作。
    expect(confirm).toBeDisabled()
    gate.resolve()
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(1),
    )
  })

  it('停用失敗後同一確認操作可重試成功', async () => {
    let fail = true
    const backend = stubBackend({
      fail: (call) =>
        fail && call.method === 'PUT' && call.path.endsWith('/active'),
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    const box = await screen.findByRole('region', { name: '操作確認' })
    const confirm = within(box).getByRole('button', { name: '確認停用帳號' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await screen.findByRole('alert')
    expect(screen.getByRole('region', { name: '操作確認' })).toBeVisible()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: '確認停用帳號' }))
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(2),
    )
  })

  it('停用確認連點只送出一次', async () => {
    const gate = deferred()
    const backend = stubBackend({
      hold: (call) => (call.method === 'PUT' ? gate : undefined),
    })
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    const confirm = await screen.findByRole('button', { name: '確認停用帳號' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    gate.resolve()
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(1),
    )
  })

  it('帳號詳情停用確認使用明確標籤與四項後果', async () => {
    const backend = stubBackend()
    renderUsers({ detailUserId: 'user-1' })
    const row = (
      await screen.findByRole('heading', { name: '鄧安娜' })
    ).closest('section')!
    const rowTrigger = within(row).getByRole('button', { name: '停用帳號' })
    expect(rowTrigger).toHaveClass('btn-danger-outline')
    fireEvent.click(rowTrigger)
    const box = await screen.findByRole('region', { name: '操作確認' })
    expect(within(box).getAllByRole('listitem')).toHaveLength(4)
    const confirm = within(box).getByRole('button', {
      name: '確認停用帳號',
    })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(0)
  })

  it('詳情不提供舊系統管理員切換操作', async () => {
    stubBackend()
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(screen.queryByRole('button', { name: /系統管理員/ })).toBeNull()
  })
})

describe('UsersPage 確認框顏色依動作效果（#527）', () => {
  const adminUser: User = {
    ...regularUser,
    id: 'user-9',
    username: 'amy.admin',
    email: 'amy@example.com',
    is_admin: true,
  }

  async function openFor(
    username: RegExp,
    button: string,
  ): Promise<HTMLElement> {
    await screen.findByText(username, { selector: 'dd' })
    fireEvent.click(
      screen.getByRole('button', {
        name:
          button === '停用'
            ? '停用帳號'
            : button === '啟用'
              ? '啟用帳號'
              : button,
      }),
    )
    return screen.getByRole('region', { name: '操作確認' })
  }

  function confirmButton(box: HTMLElement) {
    return within(box).getByRole('button', { name: '確認啟用帳號' })
  }

  it('停用依矩陣使用危險樣式', async () => {
    stubBackend()
    renderUsers({ detailUserId: 'user-1' })
    const box = await openFor(/anna\.deng/, '停用')

    expect(box).toHaveClass('confirm-box-danger')
    expect(
      within(box).getByRole('button', { name: '確認停用帳號' }),
    ).toHaveClass('btn-danger')
  })

  it('啟用是一般主色，確認前不送出，確認後才送出', async () => {
    const backend = stubBackend({
      users: [{ ...regularUser, is_active: false }],
    })
    renderUsers({ detailUserId: 'user-1' })
    const box = await openFor(/anna\.deng/, '啟用')

    expect(box).toHaveClass('confirm-box-neutral')
    expect(confirmButton(box)).toHaveClass('btn-primary')
    expect(box).toHaveTextContent('可以再次登入')
    expect(backend.count('PUT', '/api/v1/users/user-1/active')).toBe(0)

    await waitFor(() => expect(confirmButton(box)).toBeEnabled())
    fireEvent.click(confirmButton(box))

    const restoreRequestCount = () =>
      backend.count('POST', '/api/v1/users/user-1:reactivate')
    await waitFor(() => expect(restoreRequestCount()).toBe(1))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '操作確認' })).toBeNull(),
    )
  })

  it('詳情不再提供系統管理員切換', async () => {
    stubBackend()
    renderUsers({ detailUserId: 'user-1' })
    await screen.findByRole('heading', { name: '鄧安娜' })
    expect(screen.queryByRole('button', { name: /系統管理員/ })).toBeNull()
  })

  it('停用使用危險樣式，啟用使用一般主色', async () => {
    const backend = stubBackend({ users: [{ ...adminUser }] })
    renderUsers({ detailUserId: 'user-9' })
    const deactivation = await openFor(/amy\.admin/, '停用')
    expect(deactivation).toHaveClass('confirm-box-danger')

    const confirm = within(deactivation).getByRole('button', {
      name: '確認停用帳號',
    })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(backend.count('PUT', '/api/v1/users/user-9/active')).toBe(1),
    )
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '操作確認' })).toBeNull(),
    )

    const activation = await openFor(/amy\.admin/, '啟用')
    expect(activation).toHaveClass('confirm-box-neutral')
    expect(confirmButton(activation)).toHaveClass('btn-primary')
    expect(confirmButton(activation)).not.toHaveClass('btn-danger')
  })
})

describe('CompaniesPage 停用公司（#507）', () => {
  it('連點「停用公司」只查一次啟用中的人員', async () => {
    const gate = deferred()
    const backend = stubBackend({
      hold: (call) => (call.path.endsWith('/active-users') ? gate : undefined),
    })
    render(
      <DataMemoryRouter initialEntries={['/companies/company-1']}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    await screen.findByText('示範公司')
    const button = screen.getByRole('button', { name: '停用公司' })
    expect(
      screen.getByText(
        '停用後不能再被新專案或新人員選用；既有專案仍顯示「（已停用）」。停用可恢復，既有工程紀錄不變。',
      ),
    ).toBeVisible()

    fireEvent.click(button)
    fireEvent.click(button)
    gate.resolve()

    await screen.findByText(
      '這家公司還有 1 個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。',
    )
    expect(
      screen.getByText('只有勾選的帳號會一併停用；未選取的帳號會維持啟用。'),
    ).toBeVisible()
    expect(backend.count('GET', /active-users$/)).toBe(1)
  })

  it('連點確認停用只送出一次', async () => {
    const gate = deferred()
    const backend = stubBackend({
      hold: (call) => (call.method === 'PUT' ? gate : undefined),
    })
    render(
      <DataMemoryRouter initialEntries={['/companies/company-1']}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    await screen.findByText('示範公司')
    fireEvent.click(screen.getByRole('button', { name: '停用公司' }))
    const confirm = await screen.findByRole('button', {
      name: '確認停用公司',
    })

    fireEvent.click(confirm)
    fireEvent.click(confirm)
    gate.resolve()

    await waitFor(() =>
      expect(
        screen.queryByText(
          '這家公司還有 1 個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。',
        ),
      ).toBeNull(),
    )
    expect(backend.count('PUT', '/api/v1/companies/company-1/active')).toBe(1)
  })
})

describe('CompaniesPage 批次狀態（#414）', () => {
  it('一併停用帳號時不能選自己，並說明原因', async () => {
    stubBackend({
      activeCompanyUsers: {
        'company-1': [
          { id: currentUser.id, username: 'me.admin', name_zh: '我' },
        ],
      },
    })
    render(
      <DataMemoryRouter initialEntries={['/companies']}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    await screen.findByText('示範公司')
    fireEvent.click(
      screen.getByRole('checkbox', { name: '選取公司 示範公司' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次停用公司' }))
    expect(
      await screen.findByRole('checkbox', { name: /我（me.admin）/ }),
    ).toBeDisabled()
    expect(screen.getByText('不能批次停用自己的帳號。')).toBeVisible()
  })

  it('停用前逐公司確認並送出原子批次本體', async () => {
    const gate = deferred()
    const backend = stubBackend({
      hold: (call) => (call.path.endsWith(':batch-status') ? gate : undefined),
    })
    render(
      <DataMemoryRouter initialEntries={['/companies']}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    await screen.findByText('示範公司')
    fireEvent.click(
      screen.getByRole('checkbox', { name: '選取公司 示範公司' }),
    )
    const deactivate = screen.getByRole('button', { name: '批次停用公司' })
    expect(deactivate).toHaveClass('btn-danger-outline')
    fireEvent.click(deactivate)

    const confirm = await screen.findByRole('button', {
      name: '確認批次停用公司',
    })
    expect(confirm).toHaveClass('btn-danger')
    expect(await screen.findByText('選擇要一併停用的帳號')).toBeVisible()
    fireEvent.click(screen.getByRole('checkbox', { name: /鄧安娜/ }))
    fireEvent.click(confirm)

    await waitFor(() => expect(confirm).toBeDisabled())
    expect(confirm).toHaveTextContent('正在更新公司…')
    expect(backend.count('POST', '/api/v1/companies:batch-status')).toBe(1)
    expect(
      backend.calls.find((call) => call.path.endsWith(':batch-status'))?.body,
    ).toBe(
      JSON.stringify({
        items: [
          {
            company_id: 'company-1',
            is_active: false,
            disable_user_ids: ['user-1'],
          },
        ],
      }),
    )
    gate.resolve()
    expect(await screen.findByRole('status')).toHaveTextContent(
      '已停用 1 間公司',
    )
  })

  it('批次失敗時保留公司狀態與勾選，顯示錯誤', async () => {
    const backend = stubBackend({
      fail: (call) => call.path.endsWith(':batch-status'),
    })
    render(
      <DataMemoryRouter initialEntries={['/companies']}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    const row = await screen.findByRole('row', { name: /示範公司/ })
    fireEvent.click(
      screen.getByRole('checkbox', { name: '選取公司 示範公司' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次停用公司' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '確認批次停用公司' }),
    )

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(within(row).getByText('啟用')).toBeVisible()
    expect(
      screen.getByRole('checkbox', { name: '選取公司 示範公司' }),
    ).toBeChecked()
    expect(backend.count('POST', '/api/v1/companies:batch-status')).toBe(1)
  })
})

describe('帳號詳情與批次的審查修正（#414）', () => {
  it('自己的密碼提示顯示在五顆按鈕列之後', async () => {
    const self = { ...regularUser, id: currentUser.id }
    stubBackend({ users: [self] })
    renderUsers({ detailUserId: self.id })
    const hint = await screen.findByText('請到設定變更自己的密碼。')
    expect(hint.closest('.person-detail-heading__actions')).toBeNull()
    const row = screen.getByRole('button', {
      name: '修改基本資料',
    }).parentElement!
    expect(
      row.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('重設臨時密碼錯誤顯示在按鈕列之後', async () => {
    stubBackend({ fail: (c) => c.path.endsWith('/temporary-password') })
    renderUsers({ detailUserId: regularUser.id })
    fireEvent.click(
      await screen.findByRole('button', { name: '重設臨時密碼' }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))
    const alert = await screen.findByRole('alert')
    expect(alert.closest('.account-detail-actions')).toBeNull()
  })

  it('詳情的公司選項載入失敗時顯示原因並可重試', async () => {
    let fail = true
    const backend = stubBackend({
      fail: (c) => c.path === '/api/v1/companies' && fail,
    })
    renderUsers({ detailUserId: regularUser.id })
    fireEvent.click(
      await screen.findByRole('button', { name: '修改公司連結' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '公司清單載入失敗',
    )
    fail = false
    fireEvent.click(screen.getByRole('button', { name: '重新載入公司清單' }))
    expect(
      await screen.findByRole('option', { name: '示範公司' }),
    ).toBeInTheDocument()
    expect(backend.count('GET', '/api/v1/companies')).toBe(2)
    expect(screen.queryByText(/公司清單載入失敗/)).toBeNull()
  })

  it('公司清單重試仍失敗時，警示承接焦點；初次失敗不搶焦點', async () => {
    stubBackend({ fail: (c) => c.path === '/api/v1/companies' })
    renderUsers({ detailUserId: regularUser.id })
    fireEvent.click(
      await screen.findByRole('button', { name: '修改公司連結' }),
    )
    const first = await screen.findByRole('alert')
    expect(first).toHaveTextContent('公司清單載入失敗')
    // 第一次失敗的 effect 要先跑完：它若拖到按下重試才跑，會把重試旗標
    // 用在舊警示上，第二次失敗就不再聚焦，測試只能等到逾時。
    await flushEffects()
    expect(first).not.toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: '重新載入公司清單' }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('公司清單載入失敗'),
    )
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus(), {
      timeout: 5000,
    })
  })
})

describe('第二輪審查的帳號錯誤隔離（#414）', () => {
  it('切換詳情帳號後不顯示上一個帳號的重設密碼錯誤', async () => {
    const second = { ...regularUser, id: 'user-2', name_zh: '另一個帳號' }
    stubBackend({
      users: [regularUser, second],
      fail: (c) => c.path.endsWith('/temporary-password'),
    })
    const view = renderUsers({ detailUserId: regularUser.id })
    fireEvent.click(
      await screen.findByRole('button', {
        name: '重設臨時密碼',
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))
    await screen.findByRole('alert')
    view.rerender(
      <DataMemoryRouter>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <UsersPage detailUserId="user-2" onTemporaryPassword={vi.fn()} />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    await screen.findByRole('heading', { name: '另一個帳號' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('#727 帳號操作保護', () => {
  it('重設密碼先確認後果，取消不發請求', async () => {
    const backend = stubBackend()
    renderUsers({ detailUserId: regularUser.id })
    fireEvent.click(
      await screen.findByRole('button', { name: '重設臨時密碼' }),
    )
    const box = screen.getByRole('region', { name: '操作確認' })
    expect(box).toHaveTextContent('他目前的密碼與登入狀態會立刻失效')
    expect(within(box).getByRole('button', { name: '確認重設' })).toHaveClass(
      'btn-danger',
    )
    expect(backend.count('POST', /temporary-password$/)).toBe(0)
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(backend.count('POST', /temporary-password$/)).toBe(0)
  })

  it('批次停用後準備啟用及取消，清除兩種舊訊息', async () => {
    stubBackend()
    renderUsers({})
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '確認停用帳號' }),
    )
    await screen.findByText('已停用 1 個帳號。')
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次啟用帳號' }))
    const box = await screen.findByRole('region', { name: '批次啟用確認' })
    expect(screen.queryByText('已停用 1 個帳號。')).toBeNull()
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('region', { name: '批次啟用確認' })).toBeNull()
    expect(
      screen.getByRole('checkbox', { name: '選取 anna.deng' }),
    ).toBeChecked()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('#727 批次錯誤清除', () => {
  it.each([true, false])(
    '取消與搜尋清除批次錯誤（啟用狀態 %s）',
    async (active) => {
      stubBackend({
        users: [{ ...regularUser, is_active: active }],
        fail: (call) => call.path.endsWith(':batch-active-status'),
      })
      renderUsers({})
      const select = await screen.findByRole('checkbox', {
        name: '選取 anna.deng',
      })
      fireEvent.click(select)
      const action = active ? '停用' : '啟用'
      fireEvent.click(
        screen.getByRole('button', { name: `批次${action}帳號` }),
      )
      const box = await screen.findByRole('region', {
        name: `批次${action}確認`,
      })
      fireEvent.click(
        within(box).getByRole('button', { name: `確認${action}帳號` }),
      )
      await screen.findByRole('alert')
      fireEvent.click(within(box).getByRole('button', { name: '取消' }))
      expect(screen.queryByRole('alert')).toBeNull()
      fireEvent.click(
        screen.getByRole('button', { name: `批次${action}帳號` }),
      )
      const retry = await screen.findByRole('region', {
        name: `批次${action}確認`,
      })
      fireEvent.click(
        within(retry).getByRole('button', { name: `確認${action}帳號` }),
      )
      await screen.findByRole('alert')
      fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    },
  )
})

describe('#727 重設確認的預覽錯誤隔離', () => {
  it('停用預覽失敗後改重設，不沿用停用錯誤', async () => {
    stubBackend({ fail: (call) => call.path.endsWith('/deactivation-check') })
    renderUsers({ detailUserId: regularUser.id })
    fireEvent.click(await screen.findByRole('button', { name: '停用帳號' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: '確認重設' })).toBeEnabled()
  })
})

describe('#727c 反向批次訊息清除', () => {
  it('啟用成功後準備停用即清除舊訊息，取消不再寫入', async () => {
    const backend = stubBackend({
      users: [{ ...regularUser, is_active: false }],
    })
    renderUsers({})
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次啟用帳號' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '確認啟用帳號' }),
    )
    await screen.findByText('已啟用 1 個帳號。')
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
    const box = await screen.findByRole('region', { name: '批次停用確認' })
    expect(screen.queryByText('已啟用 1 個帳號。')).toBeNull()
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(backend.count('POST', /:batch-active-status$/)).toBe(1)
    expect(screen.queryByRole('region', { name: '批次停用確認' })).toBeNull()
  })
})

describe('#734 T1/T2/T3 帳號批次回饋', () => {
  it.each([true, false])(
    '啟用狀態 %s 的確認與結果在觸發處同一容器',
    async (active) => {
      stubBackend({ users: [{ ...regularUser, is_active: active }] })
      renderUsers({})
      fireEvent.click(
        await screen.findByRole('checkbox', {
          name: '選取 anna.deng',
        }),
      )
      const area = screen.getByRole('region', { name: '批次帳號操作' })
      const action = active ? '停用' : '啟用'
      fireEvent.click(
        within(area).getByRole('button', {
          name: `批次${action}帳號`,
        }),
      )
      const box = await within(area).findByRole('region', {
        name: `批次${action}確認`,
      })
      if (active) {
        expect(
          within(box).getByRole('heading', { name: '停用 1 個帳號？' }),
        ).toBeVisible()
        expect(
          within(box).getByRole('list', { name: '要停用的帳號' }),
        ).toHaveTextContent('anna.deng')
        expect(box).toHaveTextContent('會立刻被登出，之後不能再登入')
        expect(box).toHaveTextContent('管理權與專案成員關係會先留著')
        expect(box).toHaveTextContent(
          '已派出但沒做完的任務不會自動轉走，請通知內業改派',
        )
      }
      fireEvent.click(
        within(box).getByRole('button', {
          name: `確認${action}帳號`,
        }),
      )
      expect(await within(area).findByRole('status')).toHaveTextContent(
        `已${action} 1 個帳號。`,
      )
    },
  )

  it('共用頁面進詳情再回清單，不會帶回舊批次訊息', async () => {
    stubBackend()
    function KeptUsersPage() {
      const [detail, setDetail] = useState<string | undefined>()
      return (
        <>
          <button onClick={() => setDetail('user-1')}>查看詳情</button>
          <button onClick={() => setDetail(undefined)}>返回清單</button>
          <UsersPage detailUserId={detail} onTemporaryPassword={vi.fn()} />
        </>
      )
    }
    render(
      <DataMemoryRouter>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <KeptUsersPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: '選取 anna.deng',
      }),
    )
    const area = screen.getByRole('region', { name: '批次帳號操作' })
    fireEvent.click(
      within(area).getByRole('button', {
        name: '批次停用帳號',
      }),
    )
    fireEvent.click(
      await within(area).findByRole('button', {
        name: '確認停用帳號',
      }),
    )
    await within(area).findByText('已停用 1 個帳號。')
    fireEvent.click(screen.getByRole('button', { name: '查看詳情' }))
    expect(screen.queryByText('已停用 1 個帳號。')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '返回清單' }))
    await screen.findByRole('region', { name: '批次帳號操作' })
    expect(screen.queryByText('已停用 1 個帳號。')).toBeNull()
  })
})

describe('#734 T7 公司操作回饋位置', () => {
  function renderCompanies(
    entry: string | { pathname: string; state: unknown } = '/companies',
  ) {
    return render(
      <DataMemoryRouter initialEntries={[entry]}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
  }

  it('公司手機列保留統編、計數與查看操作', async () => {
    const listedCompany = {
      ...company,
      report_name: '示範公司報告名稱',
      tax_id: '12345678',
      work_scope: '設備安裝',
      people_count: 0,
      contact_count: 2,
    }
    stubBackend({ companies: [listedCompany] })
    renderCompanies()

    await screen.findByRole('link', { name: '示範公司' })
    const row = document.querySelector('.company-list-card-row')
    expect(row).not.toBeNull()
    expect(within(row as HTMLElement).getByText('示範公司')).toBeVisible()
    expect(
      within(row as HTMLElement).getByText('統一編號 12345678 · 設備安裝'),
    ).toBeVisible()
    expect(
      within(row as HTMLElement).getByText('旗下人員 0 · 聯絡窗口 2'),
    ).toBeVisible()
    expect(
      within(row as HTMLElement).getByRole('checkbox', {
        name: '選取公司 示範公司',
      }),
    ).toBeEnabled()
    expect(
      within(row as HTMLElement).getByRole('link', {
        name: '查看公司 示範公司',
      }),
    ).toBeVisible()
  })

  it('新增公司逾時後先提示回清單確認，不誤報為已刪除', async () => {
    let creates = 0
    const backend = stubBackend({
      throwFor: (call) => {
        if (call.method === 'POST' && call.path === '/api/v1/companies') {
          creates += 1
          return new RequestTimeoutError('POST')
        }
        return null
      },
    })
    renderCompanies({ pathname: '/companies/new', state: null })
    fireEvent.change(await screen.findByLabelText('公司名稱'), {
      target: { value: '新公司' },
    })
    const submit = screen.getByRole('button', { name: '新增公司' })
    fireEvent.click(submit)
    expect(await screen.findByText(/還不確定公司是否已新增/)).toBeVisible()
    expect(screen.queryByText(/已刪除公司/)).toBeNull()
    expect(backend.count('POST', '/api/v1/companies')).toBe(1)

    fireEvent.click(submit)
    expect(backend.count('POST', '/api/v1/companies')).toBe(1)
    expect(creates).toBe(1)
  })

  it('公司停用確認與結果留在該公司的操作列', async () => {
    stubBackend({ activeCompanyUsers: { 'company-1': [regularUser] } })
    renderCompanies()
    fireEvent.click(await screen.findByRole('link', { name: '示範公司' }))
    const row = await screen.findByRole('region', { name: '公司詳情' })
    fireEvent.click(within(row).getByRole('button', { name: '停用公司' }))
    const box = await within(row).findByRole('region', {
      name: '停用「示範公司」',
    })
    fireEvent.click(within(box).getByRole('button', { name: '確認停用公司' }))
    expect(await within(row).findByRole('status')).toHaveTextContent(
      '已停用公司「示範公司」。',
    )
  })

  it.each(['/companies', '/companies/company-1'])(
    '新增或刪除公司後導回 %s，成功提示承接焦點',
    async (pathname) => {
      stubBackend()
      renderCompanies({
        pathname,
        state: { managementNotice: '已新增公司「示範公司」。' },
      })

      const notice = await screen.findByText('已新增公司「示範公司」。')

      await waitFor(() =>
        expect(notice.closest('[role="status"]')).toHaveFocus(),
      )
    },
  )

  it('修改基本資料的成功提示留在送出處', async () => {
    stubBackend()
    renderCompanies()
    fireEvent.click(await screen.findByRole('link', { name: '示範公司' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '修改基本資料' }),
    )
    const input = screen.getByLabelText(/^簡稱/)
    const form = input.closest('form') as HTMLElement
    fireEvent.change(input, { target: { value: '新公司名稱' } })
    fireEvent.click(within(form).getByRole('button', { name: '儲存基本資料' }))
    expect(await screen.findByText('基本資料已儲存。')).toBeVisible()
  })

  it('公司批次的確認與結果同屬工具列容器', async () => {
    stubBackend()
    renderCompanies()
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: '選取公司 示範公司',
      }),
    )
    const area = screen.getByRole('region', { name: '批次公司操作' })
    fireEvent.click(within(area).getByRole('button', { name: '批次停用公司' }))
    const box = await within(area).findByRole('region', {
      name: '批次停用確認',
    })
    fireEvent.click(
      within(box).getByRole('button', { name: '確認批次停用公司' }),
    )
    expect(await within(area).findByRole('status')).toHaveTextContent(
      '已停用 1 間公司。',
    )
  })
})

it('詳情停用確認也顯示最後管理者專案警告，四項後果各自條列', async () => {
  stubBackend({
    lastManagerProjects: [
      {
        id: 'project-1',
        project_code: 'P-1',
        name: '待接手專案',
      },
    ],
  })
  renderUsers({ detailUserId: 'user-1' })
  fireEvent.click(await screen.findByRole('button', { name: '停用帳號' }))
  const box = await screen.findByRole('region', { name: '操作確認' })
  expect(await within(box).findByText(/停用後下列專案/)).toBeVisible()
  expect(
    within(box).getByRole('link', { name: 'P-1／待接手專案' }),
  ).toHaveAttribute('href', '/projects/project-1/sheets/planning')
  const consequences = within(box)
    .getByText(/他會立刻被登出/)
    .closest('ul')!
  expect(within(consequences).getAllByRole('listitem')).toHaveLength(4)
  expect(consequences).toHaveTextContent('過去的查核紀錄與專案資料都會保留')
  expect(consequences).toHaveTextContent('請通知內業改派')
})

it.each(['詳情', '批次'])(
  '一般成員的%s停用確認提供改派連結，取消不寫入',
  async (entry) => {
    const backend = stubBackend({
      participatingProjects: {
        'user-1': [
          {
            id: 'project-1',
            project_code: 'P-1',
            name: '示範工地',
            roles: [{ id: 'field', name: '現場工程師' }],
          },
        ],
      },
    })
    renderUsers(entry === '詳情' ? { detailUserId: 'user-1' } : {})
    if (entry === '批次') {
      fireEvent.click(
        await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
      )
      fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
    } else {
      fireEvent.click(
        await screen.findByRole('button', {
          name: entry === '詳情' ? '停用帳號' : '停用',
        }),
      )
    }
    const box = await screen.findByRole('region', {
      name: entry === '批次' ? '批次停用確認' : '操作確認',
    })
    expect(
      await within(box).findByRole('link', {
        name: '查核計畫：P-1／示範工地',
      }),
    ).toHaveAttribute('href', '/projects/project-1/sheets/planning')
    expect(box).not.toHaveTextContent('將沒有啟用中的管理成員')
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(backend.calls.filter((call) => call.method !== 'GET')).toEqual([])
  },
)

it('改派專案載入失敗時保留確認，禁止在影響資料未齊時停用', async () => {
  const backend = stubBackend({
    fail: (call) => call.path.endsWith('/participating-projects'),
  })
  renderUsers({ detailUserId: 'user-1' })
  fireEvent.click(await screen.findByRole('button', { name: '停用帳號' }))
  const box = await screen.findByRole('region', { name: '操作確認' })
  await within(box).findByRole('alert')
  const confirm = within(box).getByRole('button', { name: '確認停用帳號' })
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(backend.calls.filter((call) => call.method !== 'GET')).toEqual([])
  fireEvent.click(within(box).getByRole('button', { name: '取消' }))
  expect(screen.queryByRole('region', { name: '操作確認' })).toBeNull()
})

it('批次兩個帳號共用專案只顯示一個改派連結', async () => {
  const other = { ...regularUser, id: 'user-2', username: 'other' }
  const project = {
    id: 'project-1',
    project_code: 'P-1',
    name: '共同工地',
    roles: [{ id: 'field', name: '現場工程師' }],
  }
  stubBackend({
    users: [regularUser, other],
    participatingProjects: {
      'user-1': [project],
      'user-2': [project],
    },
  })
  renderUsers()
  for (const username of ['anna.deng', 'other'])
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: `選取 ${username}`,
      }),
    )
  fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
  const box = await screen.findByRole('region', { name: '批次停用確認' })
  expect(
    within(box).getAllByRole('link', {
      name: '查核計畫：P-1／共同工地',
    }),
  ).toHaveLength(1)
})

it.each(['詳情', '批次'])(
  '%s參與專案查詢失敗時禁止停用且顯示錯誤',
  async (entry) => {
    const backend = stubBackend({
      fail: (call) => call.path.endsWith('/participating-projects'),
    })
    renderUsers(entry === '詳情' ? { detailUserId: 'user-1' } : {})
    if (entry === '批次') {
      fireEvent.click(
        await screen.findByRole('checkbox', {
          name: '選取 anna.deng',
        }),
      )
      fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
      const area = screen.getByRole('region', { name: '批次帳號操作' })
      expect(await within(area).findByRole('alert')).toBeVisible()
      expect(
        screen.queryByRole('region', {
          name: '批次停用確認',
        }),
      ).toBeNull()
    } else {
      fireEvent.click(await screen.findByRole('button', { name: '停用帳號' }))
      const box = await screen.findByRole('region', { name: '操作確認' })
      expect(await within(box).findByRole('alert')).toBeVisible()
      expect(
        within(box).getByRole('button', {
          name: '確認停用帳號',
        }),
      ).toBeDisabled()
    }
    expect(backend.calls.filter((call) => call.method !== 'GET')).toEqual([])
  },
)

it('批次預覽同時最多六個帳號、十二個 GET 在途', async () => {
  const users = Array.from({ length: 8 }, (_, index) => ({
    ...regularUser,
    id: `user-${index + 1}`,
    username: `person-${index + 1}`,
  }))
  const gates = users.map(() => deferred<void>())
  stubBackend({
    users,
    hold: (call) => {
      if (!/\/(deactivation-check|participating-projects)$/.test(call.path))
        return undefined
      return gates[Number(call.path.split('/')[4].split('-')[1]) - 1]
    },
  })
  const original = globalThis.fetch
  let inFlight = 0
  let maximum = 0
  const accounts = new Map<string, number>()
  let maximumAccounts = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (...args: Parameters<typeof fetch>) => {
      const path = new URL(String(args[0]), 'http://localhost').pathname
      if (!/\/(deactivation-check|participating-projects)$/.test(path))
        return original(...args)
      const id = path.split('/')[4]
      accounts.set(id, (accounts.get(id) ?? 0) + 1)
      maximumAccounts = Math.max(maximumAccounts, accounts.size)
      maximum = Math.max(maximum, ++inFlight)
      try {
        return await original(...args)
      } finally {
        inFlight--
        const count = accounts.get(id)! - 1
        if (count) accounts.set(id, count)
        else accounts.delete(id)
      }
    }),
  )
  renderUsers()
  // 一次核對全部帳號，避免每次選取都重掃整個清單（#744）。
  const checkboxes = await screen.findAllByRole('checkbox', {
    name: /^選取 person-/,
  })
  expect(checkboxes.map((box) => box.getAttribute('aria-label'))).toEqual(
    users.map((user) => `選取 ${user.username}`),
  )
  for (const checkbox of checkboxes) fireEvent.click(checkbox)
  fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
  try {
    await waitFor(() => expect(inFlight).toBeGreaterThanOrEqual(12))
    expect(maximumAccounts).toBe(6)
    expect(maximum).toBe(12)
    await act(async () => {
      gates[0].resolve()
    })
    await waitFor(() => expect(accounts.has('user-7')).toBe(true))
    expect(maximumAccounts).toBe(6)
    expect(maximum).toBe(12)
  } finally {
    await act(async () => {
      gates.forEach((gate) => gate.resolve())
    })
  }
  expect(
    await screen.findByRole('region', {
      name: '批次停用確認',
    }),
  ).toBeVisible()
})

describe('W-741 R4 回歸', () => {
  it.each(['修改基本資料', '修改公司連結'])(
    '詳情%s取消後返回清單不再攔截未儲存變更',
    async (action) => {
      stubBackend({
        companies: [company, { ...company, id: 'company-2', name: '示範二' }],
      })
      function RoutedUsers() {
        const location = useLocation()
        const navigate = useNavigate()
        return (
          <>
            <button onClick={() => navigate('/accounts')}>測試返回清單</button>
            <UsersPage
              detailUserId={
                location.pathname === '/accounts/user-1' ? 'user-1' : null
              }
              onTemporaryPassword={vi.fn()}
            />
          </>
        )
      }
      render(
        <DataMemoryRouter initialEntries={['/accounts/user-1']}>
          <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
            <RoutedUsers />
          </CurrentUserProvider>
        </DataMemoryRouter>,
      )
      fireEvent.click(await screen.findByRole('button', { name: action }))
      const form = (
        await screen.findByRole('heading', {
          name: action === '修改基本資料' ? '修改人員資料' : '連結公司',
        })
      ).closest('form')!
      if (action === '修改基本資料') {
        fireEvent.change(within(form).getByLabelText(/中文姓名/), {
          target: { value: '未儲存姓名' },
        })
      } else {
        await within(form).findByRole('option', { name: '示範二' })
        fireEvent.change(within(form).getByLabelText('公司'), {
          target: { value: 'company-2' },
        })
      }
      fireEvent.click(screen.getByRole('button', { name: '測試返回清單' }))
      fireEvent.click(await screen.findByRole('button', { name: '繼續編輯' }))
      expect(form).toBeInTheDocument()
      fireEvent.click(within(form).getByRole('button', { name: '取消' }))
      fireEvent.click(screen.getByRole('button', { name: '測試返回清單' }))
      expect(
        await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('button', { name: '繼續編輯' }),
      ).not.toBeInTheDocument()
    },
  )

  it('多筆預覽依序失敗時保留第一個錯誤', async () => {
    stubBackend({
      users: [
        regularUser,
        { ...regularUser, id: 'user-2', username: 'other' },
      ],
    })
    const original = globalThis.fetch
    const gates = [deferred(), deferred()]
    const started: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        const path = new URL(String(args[0]), 'http://localhost').pathname
        if (!path.endsWith('/deactivation-check')) return original(...args)
        const index = path.includes('/user-1/') ? 0 : 1
        started.push(path)
        await gates[index].promise
        return Response.json(
          {
            error: {
              code: index === 0 ? 'user.last_admin' : 'user.builtin_protected',
            },
          },
          { status: 400 },
        )
      }),
    )
    const view = renderUsers()
    try {
      for (const checkbox of await screen.findAllByRole('checkbox', {
        name: /^選取 /,
      }))
        fireEvent.click(checkbox)
      fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
      await waitFor(() => expect(started).toHaveLength(2))
      await act(async () => gates[0].resolve())
      await act(async () => gates[1].resolve())
      expect(await screen.findByRole('alert')).toHaveTextContent(
        '系統至少要保留一位啟用中的系統管理員。',
      )
      expect(screen.queryByRole('region', { name: '批次停用確認' })).toBeNull()
    } finally {
      view.unmount()
      gates.forEach((gate) => gate.resolve())
    }
  })

  it.each(
    ['搜尋', '相同搜尋', '切換詳情'].flatMap((transition) =>
      [false, true].map((fail) => ({ transition, fail })),
    ),
  )(
    '$transition 後丟棄舊預覽（失敗 $fail），不覆蓋新請求',
    async ({ transition, fail }) => {
      const gates = [deferred(), deferred()]
      const backend = stubBackend({
        users: [
          regularUser,
          { ...regularUser, id: 'user-2', username: 'other' },
        ],
        hold: (call) =>
          /\/(deactivation-check|participating-projects)$/.test(call.path)
            ? gates[call.path.includes('/user-1/') ? 0 : 1]
            : undefined,
        fail: (call) =>
          fail && call.path.endsWith('/user-1/deactivation-check'),
      })
      function KeptUsers() {
        const [detail, setDetail] = useState<string | null>(null)
        return (
          <>
            <button onClick={() => setDetail('user-1')}>測試詳情</button>
            <button onClick={() => setDetail(null)}>測試清單</button>
            <UsersPage detailUserId={detail} onTemporaryPassword={vi.fn()} />
          </>
        )
      }
      const view = render(
        <DataMemoryRouter>
          <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
            <KeptUsers />
          </CurrentUserProvider>
        </DataMemoryRouter>,
      )
      try {
        fireEvent.click(
          await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
        )
        fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
        await waitFor(() =>
          expect(backend.count('GET', /user-1\/deactivation-check$/)).toBe(1),
        )
        if (transition === '切換詳情') {
          fireEvent.click(screen.getByRole('button', { name: '測試詳情' }))
          await screen.findByRole('heading', { name: '鄧安娜' })
          fireEvent.click(screen.getByRole('button', { name: '測試清單' }))
        } else {
          fireEvent.change(screen.getByLabelText('搜尋人員'), {
            target: { value: transition === '搜尋' ? '新查詢' : '' },
          })
          fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
          await waitFor(() =>
            expect(backend.count('GET', '/api/v1/users')).toBe(2),
          )
        }
        fireEvent.click(
          await screen.findByRole('checkbox', { name: '選取 other' }),
        )
        const button = screen.getByRole('button', { name: '批次停用帳號' })
        expect(button).toBeEnabled()
        fireEvent.click(button)
        await waitFor(() =>
          expect(backend.count('GET', /user-2\/deactivation-check$/)).toBe(1),
        )
        await act(async () => gates[0].resolve())
        expect(button).toBeDisabled()
        expect(
          screen.queryByRole('region', { name: '批次停用確認' }),
        ).toBeNull()
        expect(screen.queryByRole('alert')).toBeNull()
        await act(async () => gates[1].resolve())
        const box = await screen.findByRole('region', { name: '批次停用確認' })
        expect(
          within(box).getByRole('list', { name: '要停用的帳號' }),
        ).toHaveTextContent('other')
        expect(
          within(box).getByRole('list', { name: '要停用的帳號' }),
        ).not.toHaveTextContent('anna.deng')
      } finally {
        view.unmount()
        gates.forEach((gate) => gate.resolve())
      }
    },
  )

  it('批次改派連結排在名單與專案警告之後', async () => {
    const project = { id: 'project-1', project_code: 'P-1', name: '示範工地' }
    stubBackend({
      lastManagerProjects: [project],
      participatingProjects: { 'user-1': [{ ...project, roles: [] }] },
    })
    renderUsers()
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '選取 anna.deng' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
    const box = await screen.findByRole('region', { name: '批次停用確認' })
    const names = within(box).getByRole('list', { name: '要停用的帳號' })
    const warning =
      within(box).getByText(/停用後下列專案將沒有啟用中的管理成員/)
    const links = within(box).getByRole('region', { name: '改派未完成任務' })
    expect(
      names.compareDocumentPosition(warning) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      warning.compareDocumentPosition(links) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})

describe('#732 批次預覽的並行請求上限', () => {
  const SELECTED = 8
  const LIMIT = 6

  /** 每個預覽請求稍後才回應，並記錄同時未完成的最大請求數。 */
  function trackPeak(pathPattern: RegExp) {
    const state = { inFlight: 0, peak: 0 }
    const hold = (call: Call) => {
      if (call.method !== 'GET' || !pathPattern.test(call.path)) {
        return undefined
      }
      state.inFlight += 1
      state.peak = Math.max(state.peak, state.inFlight)
      const gate = deferred()
      setTimeout(() => {
        state.inFlight -= 1
        gate.resolve()
      }, 2)
      return gate
    }
    return { state, hold }
  }

  const manyUsers = (isActive: boolean): User[] =>
    Array.from({ length: SELECTED }, (_, index) => ({
      ...regularUser,
      id: `user-${index + 1}`,
      username: `batch.user${index + 1}`,
      is_active: isActive,
    }))

  /** 逐一勾選目前列表的核取方塊；用 DOM 查詢避免逐列的角色查詢拖慢。 */
  function checkAll(labelPrefix: string) {
    const boxes = document.querySelectorAll<HTMLInputElement>(
      `input[type="checkbox"][aria-label^="${labelPrefix}"]`,
    )
    expect(boxes).toHaveLength(SELECTED)
    boxes.forEach((box) => fireEvent.click(box))
  }

  async function selectAllUsers() {
    renderUsers({})
    await screen.findByRole('checkbox', { name: '選取 batch.user1' })
    checkAll('選取 batch.user')
  }

  // 批次停用帳號的上限（含兩個查詢）已由上方「批次預覽同時最多六個
  // 帳號」涵蓋；這裡補啟用預覽與公司預覽，以及預覽過期後停止領新工作。
  it('批次啟用預覽同時最多 6 個請求', async () => {
    const pattern = /\/reactivation-preview$/
    const { state, hold } = trackPeak(pattern)
    const backend = stubBackend({ users: manyUsers(false), hold })
    await selectAllUsers()

    fireEvent.click(screen.getByRole('button', { name: '批次啟用帳號' }))
    await screen.findByRole('region', { name: '批次啟用確認' })

    expect(backend.count('GET', pattern)).toBe(SELECTED)
    expect(state.peak).toBeLessThanOrEqual(LIMIT)
  })

  it('批次停用預覽過期後不再發出新的請求', async () => {
    const pattern = /\/deactivation-check$/
    const gates = manyUsers(true).map(() => deferred<void>())
    const backend = stubBackend({
      users: manyUsers(true),
      hold: (call) =>
        call.method === 'GET' && pattern.test(call.path)
          ? gates[Number(call.path.split('/')[4].split('-')[1]) - 1]
          : undefined,
    })
    const view = renderUsers({})
    await screen.findByRole('checkbox', { name: '選取 batch.user1' })
    checkAll('選取 batch.user')

    fireEvent.click(screen.getByRole('button', { name: '批次停用帳號' }))
    await waitFor(() => expect(backend.count('GET', pattern)).toBe(LIMIT))
    // 離開頁面讓這一批預覽過期；放行在途請求後不應再領後面的帳號。
    view.unmount()
    await act(async () => {
      gates.forEach((gate) => gate.resolve())
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(backend.count('GET', pattern)).toBe(LIMIT)
  })

  it('批次停用公司預覽同時最多 6 個請求', async () => {
    const { state, hold } = trackPeak(/\/active-users$/)
    const companies = Array.from({ length: SELECTED }, (_, index) => ({
      ...company,
      id: `company-${index + 1}`,
      name: `批次公司${index + 1}`,
    }))
    const backend = stubBackend({ companies, hold })
    render(
      <DataMemoryRouter initialEntries={['/companies']}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <CompaniesPage />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
    await screen.findByRole('checkbox', { name: '選取公司 批次公司1' })
    checkAll('選取公司 批次公司')

    fireEvent.click(screen.getByRole('button', { name: '批次停用公司' }))
    await screen.findByRole('region', { name: '批次停用確認' })

    expect(backend.count('GET', /\/active-users$/)).toBe(SELECTED)
    expect(state.peak).toBeLessThanOrEqual(LIMIT)
  })
})

it('帳號詳情：資料寫入中互鎖停用、重設及儲存，完成後恢復（#507）', async () => {
  const gate = deferred()
  stubBackend({
    hold: (call) =>
      call.method === 'PATCH' && call.path === '/api/v1/users/user-1'
        ? gate
        : undefined,
  })
  renderUsers({ detailUserId: 'user-1' })
  fireEvent.click(await screen.findByRole('button', { name: '修改基本資料' }))
  fireEvent.change(screen.getByLabelText('中文姓名'), {
    target: { value: '鄧安娜更新' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }))
  expect(screen.getByRole('button', { name: '停用帳號' })).toBeDisabled()
  expect(
    screen.getByRole('button', { name: /正在重設臨時密碼/ }),
  ).toBeDisabled()
  expect(screen.getByRole('button', { name: '儲存資料' })).toBeDisabled()
  gate.resolve()
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '儲存資料' })).toBeNull(),
  )
  expect(screen.getByRole('button', { name: '停用帳號' })).toBeEnabled()
  expect(screen.getByRole('button', { name: '重設臨時密碼' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '修改基本資料' }))
  expect(screen.getByRole('button', { name: '儲存資料' })).toBeEnabled()
})
