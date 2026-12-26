import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { StrictMode } from 'react'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import AdminPage from './AdminPage'
import { companySubResourceResponse } from './companyTestFixtures'
import { preloadLazyRoutes } from '../testing/preloadRoutes'
import {
  managementErrorMessage,
  ManagementApiError,
  type Company,
  type CreatedUser,
  type User,
} from './api'

beforeAll(preloadLazyRoutes)

it('Admin 進貨統計只有專案的一個 h1', async () => {
  const summary = (
    await import('../sheets/fixtures/summary.get.response.json')
  ).default
  const quantities = (
    await import('../sheets/fixtures/intake_quantities.get.response.json')
  ).default
  const fetchMock = managementFetch()
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).endsWith('/workflow-summary'))
      return Response.json(summary)
    if (String(input).endsWith('/intake-quantities'))
      return Response.json(quantities)
    return original(input, init)
  })
  renderAdmin('/projects/demo/intake-quantities')
  await screen.findByRole('table', { name: '材料進貨數量' })
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
})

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
  name_en: 'Anna Deng',
  company_id: company.id,
  company_name: company.name,
  department: '工程部',
  location: '台北',
  employee_no: 'E001',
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

const builtInUser: User = {
  ...regularUser,
  id: 'admin-id',
  username: 'admin',
  email: null,
  name_zh: null,
  name_en: null,
  company_id: null,
  company_name: null,
  department: null,
  location: null,
  employee_no: null,
  is_admin: true,
  is_system: true,
}

const currentUser: CurrentUser = {
  id: 'admin-id',
  username: 'admin',
  email: null,
  name_en: null,
  name_zh: null,
  is_admin: true,
  management_rights: { people: false, all_projects: false, templates: false },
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

function renderAdmin(
  path: string | { pathname: string; state: unknown } = '/accounts',
  isAdmin = true,
  access: Partial<
    Pick<
      CurrentUser,
      | 'has_office_access'
      | 'has_field_access'
      | 'can_inspect_tasks'
      | 'has_template_access'
      | 'can_browse_templates'
      | 'can_manage_template_library'
      | 'has_project_access'
      | 'can_create_project'
      | 'management_rights'
    >
  > = {},
  strictMode = false,
  history?: { entries: string[]; index: number },
) {
  const signedInUser = {
    ...currentUser,
    // 一般帳號不繼承 Admin fixture 的經理角色；角色矩陣另有完整整合測試。
    project_roles: isAdmin ? currentUser.project_roles : [],
    is_admin: isAdmin,
    ...access,
  }
  const page = (
    <DataMemoryRouter
      initialEntries={history?.entries ?? [path]}
      initialIndex={history?.index}
    >
      <Routes>
        <Route
          element={
            <>
              <CurrentUserProvider
                value={{ user: signedInUser, clear: vi.fn() }}
              >
                <AdminPage />
              </CurrentUserProvider>
              <TestNavigation />
            </>
          }
          path="/*"
        />
      </Routes>
    </DataMemoryRouter>
  )
  return render(strictMode ? <StrictMode>{page}</StrictMode> : page)
}

function TestNavigation() {
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <>
      <output data-testid="pathname">{location.pathname}</output>
      <output data-testid="search">{location.search}</output>
      <Link to="/companies">測試 SPA 管理頁導覽</Link>
      <button onClick={() => navigate(-1)} type="button">
        測試瀏覽器上一頁
      </button>
      <button onClick={() => navigate(1)} type="button">
        測試瀏覽器下一頁
      </button>
    </>
  )
}

function managementFetch({
  userRows = [builtInUser, regularUser],
  companyRows = [company],
  memberProjectIds = [],
  viewerPermissionCodes = ['project_member.manage', 'inspection_plan.read'],
  onCreate,
  failAdminAction = false,
  failProjectMemberOnce = false,
}: {
  userRows?: User[]
  companyRows?: Company[]
  memberProjectIds?: string[]
  viewerPermissionCodes?: string[]
  onCreate?: (body: Record<string, unknown>) => CreatedUser
  failAdminAction?: boolean
  failProjectMemberOnce?: boolean
} = {}) {
  const rows = userRows.map((user) => ({ ...user }))
  const companies = companyRows.map((row) => ({ ...row }))
  const rightsByUser = new Map<
    string,
    { people: boolean; all_projects: boolean; templates: boolean }
  >()
  let projectMemberAttempts = 0
  const templateCategories = [{ id: 'category-1', name: '土木工程' }]
  const templateSystems = [
    { id: 'system-1', category_id: 'category-1', name: '護欄' },
  ]
  const templateItems = [
    {
      id: 'template-1',
      system_id: 'system-1',
      sequence: 1,
      title: '欄杆尺寸',
      instruction: '確認尺寸',
      inspection_points: [],
    },
  ]
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const parsed = new URL(url, 'http://testserver')
      const method = init?.method ?? 'GET'
      if (parsed.pathname.endsWith('/workflow-summary') && method === 'GET') {
        const projectId = parsed.pathname.split('/')[4]
        return Response.json({
          project: {
            id: projectId,
            project_code: 'DEMO-001',
            name: '示範工程',
            company_role: 'contractor',
          },
          member_count: 0,
          inspection_item_count: 0,
          zone_count: 0,
          plan_count: 0,
          task_counts: {
            DRAFT: 0,
            PENDING: 0,
            IN_PROGRESS: 0,
            COMPLETED: 0,
            CANCELLED: 0,
          },
          pending_reinspection_task_count: 0,
          next_steps: [],
          primary_step: null,
          task_counts_visible: false,
          draft_tasks_missing_assignee: 0,
          viewer_permission_codes: viewerPermissionCodes,
        })
      }
      if (parsed.pathname === '/api/v1/me/projects' && method === 'GET') {
        return Response.json(
          memberProjectIds.map((id) => ({
            id,
            project_code: 'DEMO-001',
            name: '示範工程',
            client_name: '示範公司',
            site_location: '台北',
            planned_start_date: null,
            planned_completion_date: null,
            role_names: ['內業'],
            has_office_access: true,
          })),
        )
      }
      if (
        parsed.pathname === '/api/v1/admin/dashboard/projects' &&
        method === 'GET'
      ) {
        return Response.json({ items: [], next_cursor: null })
      }
      if (parsed.pathname === '/api/v1/projects' && method === 'GET') {
        return Response.json({
          items: [
            {
              id: 'project-demo-1',
              project_code: 'DEMO-001',
              name: '示範工程',
              warnings: [],
            },
          ],
          next_cursor: null,
        })
      }
      if (
        parsed.pathname ===
          '/api/v1/projects/project-demo-1/assignable-roles' &&
        method === 'GET'
      ) {
        return Response.json({
          items: [
            {
              id: 'viewer',
              name: '專案查閱人員',
              role_key: 'viewer',
              description: '看進度、查核計畫與成員名冊。',
            },
          ],
          next_cursor: null,
        })
      }
      if (
        parsed.pathname === '/api/v1/projects/project-demo-1/members' &&
        method === 'POST'
      ) {
        projectMemberAttempts += 1
        if (failProjectMemberOnce && projectMemberAttempts === 1) {
          return Response.json(
            { error: { code: 'permission.denied' } },
            { status: 403 },
          )
        }
        const body = JSON.parse(String(init?.body)) as {
          user_id: string
          role_id: string
        }
        return Response.json(body)
      }
      if (
        parsed.pathname === '/api/v1/permission-bundles' &&
        method === 'GET'
      ) {
        return Response.json({
          items: [
            {
              id: 'office-bundle',
              name: '專案工程師常用',
              permission_codes: [
                'project.use',
                'project.create',
                'inspection.use',
                'template.use',
              ],
              created_at: '',
              updated_at: '',
            },
          ],
          next_cursor: null,
        })
      }
      if (
        /\/projects\/project-demo-1\/inspection-items$/.test(
          parsed.pathname,
        ) &&
        method === 'GET'
      ) {
        return Response.json({ items: [], next_cursor: null })
      }
      if (url.includes('/template-categories?')) {
        return Response.json({
          items: templateCategories,
          next_cursor: null,
        })
      }
      if (url.includes('/template-categories/category-1/systems?')) {
        return Response.json({
          items: templateSystems,
          next_cursor: null,
        })
      }
      if (url.includes('/template-systems/system-1/templates?')) {
        return Response.json({
          items: templateItems,
          next_cursor: null,
        })
      }
      if (parsed.pathname === '/api/v1/users' && method === 'GET') {
        const query = parsed.searchParams.get('q')?.toLowerCase() ?? ''
        const filtered = rows.filter((user) =>
          [
            user.username,
            user.name_zh,
            user.name_en,
            user.email,
            user.employee_no,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(query),
        )
        const start = Number(parsed.searchParams.get('cursor') ?? 0)
        const limit = Number(parsed.searchParams.get('limit') ?? 50)
        return Response.json({
          items: filtered.slice(start, start + limit).map((user) => ({
            ...user,
            management_rights: user.management_rights ?? {
              people: false,
              all_projects: false,
              templates: false,
            },
          })),
          next_cursor:
            start + limit < filtered.length ? String(start + limit) : null,
          counts: {
            all: filtered.length,
            active: filtered.filter((user) => user.is_active).length,
            inactive: filtered.filter(
              (user) => !user.is_active && !user.deleted_at,
            ).length,
            deleted: filtered.filter((user) => Boolean(user.deleted_at))
              .length,
          },
        })
      }
      const userPath = /^\/api\/v1\/users\/([^/]+)$/.exec(parsed.pathname)
      if (userPath && method === 'GET') {
        return Response.json(rows.find((user) => user.id === userPath[1]))
      }
      const rightsPath = /^\/api\/v1\/users\/([^/]+)\/management-rights$/.exec(
        parsed.pathname,
      )
      if (rightsPath && ['GET', 'PUT'].includes(method)) {
        const userId = rightsPath[1]
        const previous = rightsByUser.get(userId) ?? {
          people: false,
          all_projects: false,
          templates: false,
        }
        if (method === 'PUT' && failAdminAction) {
          return Response.json(
            { error: { code: 'permission.denied' } },
            { status: 403 },
          )
        }
        const rights =
          method === 'PUT'
            ? (JSON.parse(String(init?.body)) as {
                people: boolean
                all_projects: boolean
                templates: boolean
              })
            : previous
        rightsByUser.set(userId, rights)
        return Response.json({ user_id: userId, management_rights: rights })
      }
      if (
        /^\/api\/v1\/users\/[^/]+\/participating-projects$/.test(
          parsed.pathname,
        )
      ) {
        return Response.json({ items: [] })
      }
      const companySubResource = companySubResourceResponse(
        parsed.pathname,
        method,
      )
      if (companySubResource) return companySubResource
      if (parsed.pathname === '/api/v1/companies' && method === 'GET') {
        const query = parsed.searchParams.get('q')?.toLowerCase() ?? ''
        const filtered = companies.filter((row) =>
          row.name.toLowerCase().includes(query),
        )
        const start = Number(parsed.searchParams.get('cursor') ?? 0)
        const limit = Number(parsed.searchParams.get('limit') ?? 50)
        return Response.json({
          items: filtered.slice(start, start + limit),
          next_cursor:
            start + limit < filtered.length ? String(start + limit) : null,
        })
      }
      if (parsed.pathname === '/api/v1/companies' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { name: string }
        const created = {
          id: `company-${companies.length + 1}`,
          name: body.name,
          is_active: true,
          deleted_at: null,
        }
        companies.push(created)
        return Response.json(created, { status: 201 })
      }
      const companyMatch = /\/companies\/([^/]+)$/.exec(parsed.pathname)
      if (companyMatch && method === 'GET') {
        return Response.json(
          companies.find((row) => row.id === companyMatch[1]),
        )
      }
      if (companyMatch && method === 'PATCH') {
        const row = companies.find((item) => item.id === companyMatch[1])
        if (row) {
          Object.assign(
            row,
            JSON.parse(String(init?.body)) as Partial<Company>,
          )
        }
        return Response.json(row)
      }
      if (parsed.pathname === '/api/v1/users' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        if (onCreate) {
          const createdUser = onCreate(body)
          rows.push(createdUser)
          return Response.json(createdUser, { status: 201 })
        }
        return Response.json(
          { error: { code: 'user.email_conflict' } },
          { status: 409 },
        )
      }
      if (
        parsed.pathname === '/api/v1/users/user-1/temporary-password' &&
        method === 'POST'
      ) {
        return Response.json({
          user_id: 'user-1',
          username: 'anna.deng',
          temporary_password: 'reset-once-123',
          must_change_password: true,
        })
      }
      if (
        /^\/api\/v1\/users\/[^/]+\/permission-bundles\/[^/]+:apply$/.test(
          parsed.pathname,
        ) &&
        method === 'POST'
      ) {
        return Response.json({ user_id: 'user-2', granted_codes: [] })
      }
      if (url.endsWith('/companies/company-1/active-users')) {
        return Response.json({
          count: 1,
          users: [{ id: 'user-1', username: 'anna.deng', name_zh: '鄧安娜' }],
        })
      }
      if (url.endsWith('/companies/company-1/users')) {
        return Response.json({
          items: rows
            .filter((user) => user.company_id === 'company-1')
            .map(({ id, username, name_zh, is_active, deleted_at }) => ({
              id,
              username,
              name_zh,
              is_active,
              deleted_at: deleted_at ?? null,
            })),
        })
      }
      if (
        url.endsWith('/companies/company-1/active') &&
        init?.method === 'PUT'
      ) {
        return Response.json(company)
      }
      if (url.endsWith('/users/user-1/company')) {
        const body = JSON.parse(String(init?.body)) as {
          company_id: string | null
          department: string | null
          location: string | null
          employee_no: string | null
        }
        const row = rows.find((user) => user.id === 'user-1')
        if (row) {
          Object.assign(row, body)
        }
        return Response.json({
          ...row,
          company_name:
            companies.find((c) => c.id === row?.company_id)?.name ?? null,
        })
      }
      if (url.endsWith('/users/user-1/admin')) {
        if (failAdminAction) {
          return Response.json(
            { error: { code: 'user.builtin_protected' } },
            { status: 403 },
          )
        }
        const row = rows.find((user) => user.id === 'user-1')
        if (row) {
          row.is_admin = Boolean(
            (JSON.parse(String(init?.body)) as { is_admin: boolean }).is_admin,
          )
        }
        return Response.json({
          ...row,
          company_name:
            companies.find((c) => c.id === row?.company_id)?.name ?? null,
        })
      }
      if (url.endsWith('/users/user-1/active')) {
        const row = rows.find((user) => user.id === 'user-1')
        if (row) {
          row.is_active = Boolean(
            (JSON.parse(String(init?.body)) as { is_active: boolean })
              .is_active,
          )
        }
        return Response.json({
          ...row,
          company_name:
            companies.find((c) => c.id === row?.company_id)?.name ?? null,
        })
      }
      if (parsed.pathname.endsWith('/participating-projects')) {
        return Response.json({ items: [] })
      }
      if (url.endsWith('/users/user-1/deactivation-check')) {
        return Response.json({ user_id: 'user-1', last_manager_projects: [] })
      }
      if (url.endsWith('/users/user-1/reactivation-preview')) {
        return Response.json({
          user_id: 'user-1',
          username: 'anna.deng',
          management_rights: {
            people: false,
            all_projects: false,
            templates: false,
          },
          is_admin: false,
          manager_project_count: 0,
          project_memberships: [],
          tasks: [],
        })
      }
      if (
        url.endsWith('/users/user-1:reactivate') &&
        init?.method === 'POST'
      ) {
        const row = rows.find((user) => user.id === 'user-1')
        if (row) row.is_active = true
        return Response.json(row)
      }
      if (url.endsWith('/users/user-1') && init?.method === 'PATCH') {
        const row = rows.find((user) => user.id === 'user-1')
        if (row) {
          Object.assign(row, JSON.parse(String(init.body)) as Partial<User>)
        }
        return Response.json({
          ...row,
          company_name:
            companies.find((c) => c.id === row?.company_id)?.name ?? null,
        })
      }
      if (parsed.pathname.endsWith('/audit-logs') && method === 'GET') {
        return Response.json({ items: [], next_cursor: null })
      }
      return new Response(null, { status: 204 })
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function createPerson(
  username: string,
  email = `${username}@example.com`,
  name = '李柏',
  expectSuccess = true,
) {
  fireEvent.click(await screen.findByRole('link', { name: '新增人員' }))
  await screen.findByRole('heading', { name: '新增人員', level: 1 })
  fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
    target: { value: username },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
    target: { value: name },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
    target: { value: email },
  })
  const submit = screen.getByRole('button', { name: '新增人員' })
  await waitFor(() => expect(submit).toBeEnabled())
  fireEvent.click(submit)
  if (expectSuccess) {
    await screen.findByRole('heading', {
      level: 2,
      name: `已新增人員：${name}`,
    })
  }
}

async function openAccountDetails(username: string, displayName: string) {
  const row = await screen.findByRole('row', {
    name: new RegExp(username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  })
  fireEvent.click(within(row).getByRole('link', { name: displayName }))
  await screen.findByRole('heading', { name: displayName, level: 1 })
  return row
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('管理表單未儲存導覽防護', () => {
  const cases = [
    {
      label: '人員',
      path: '/accounts/new',
      entries: ['/accounts', '/accounts/new', '/companies'],
      input: /^帳號名稱/,
      value: 'unsaved-user',
    },
    {
      label: '公司',
      path: '/companies/new',
      entries: ['/accounts', '/companies/new', '/accounts/new'],
      input: '公司名稱',
      value: '未儲存公司',
    },
  ] as const

  it.each(cases)('$label表單攔截站內導覽與 Back/Forward', async (item) => {
    managementFetch()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderAdmin(item.path, true, {}, false, {
      entries: [...item.entries],
      index: 1,
    })
    await screen.findByRole('heading', {
      name: item.label === '人員' ? '新增人員' : '新增公司',
      level: 1,
    })
    fireEvent.change(
      item.label === '人員'
        ? screen.getByRole('textbox', { name: '帳號名稱' })
        : screen.getByLabelText(item.input),
      {
        target: { value: item.value },
      },
    )

    fireEvent.click(screen.getByRole('link', { name: '測試 SPA 管理頁導覽' }))
    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))

    fireEvent.click(screen.getByRole('button', { name: '測試瀏覽器上一頁' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(confirm).toHaveBeenLastCalledWith(
      '有尚未儲存的變更。確定要離開嗎？',
    )
    expect(screen.getByTestId('pathname')).toHaveTextContent(
      item.label === '人員' ? '/accounts/new' : item.path,
    )

    confirm.mockReturnValue(true)
    fireEvent.click(
      screen.getByRole('button', {
        name: item.label === '人員' ? '測試瀏覽器上一頁' : '測試瀏覽器下一頁',
      }),
    )
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    const nextHeading = item.label === '人員' ? '人員與公司' : '新增人員'
    expect(
      await screen.findByRole('heading', { name: nextHeading }),
    ).toBeInTheDocument()
  })

  it.each(cases)('$label表單輸入後會攔截 beforeunload', async (item) => {
    managementFetch()
    renderAdmin(item.path)
    await screen.findByRole('heading', {
      name: item.label === '人員' ? '新增人員' : '新增公司',
      level: 1,
    })
    fireEvent.change(
      item.label === '人員'
        ? screen.getByRole('textbox', { name: '帳號名稱' })
        : screen.getByLabelText(item.input),
      { target: { value: item.value } },
    )
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })
})

describe('admin user and company pages', () => {
  it('uses the PeoplePage route and shared navigation label for list and detail', async () => {
    managementFetch()
    renderAdmin('/accounts?q=anna')

    expect(
      await screen.findByRole('heading', { name: '人員與公司', level: 1 }),
    ).toBeVisible()
    expect(screen.getByTestId('pathname')).toHaveTextContent('/accounts')
    const nav = screen.getByRole('navigation', { name: '管理功能' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      '全部專案',
      '我的查驗單',
      '我的專案',
      '檢查表範本',
      '人員與公司',
      '操作紀錄',
    ])
    const peopleNav = screen.getByRole('navigation', {
      name: '人員與公司管理',
    })
    expect(
      within(peopleNav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['人員', '公司'])
    expect(
      within(peopleNav).getByRole('link', { name: '人員' }),
    ).toHaveAttribute('href', '/accounts?q=anna&is_active=true')
    expect(
      within(peopleNav).getByRole('link', { name: '人員' }),
    ).toHaveAttribute('aria-current', 'page')
    expect(
      within(peopleNav).getByRole('link', { name: '公司' }),
    ).not.toHaveAttribute('aria-current')
    expect(within(nav).queryByRole('link', { name: '設定' })).toBeNull()

    fireEvent.click(await screen.findByRole('link', { name: '鄧安娜' }))
    expect(
      await screen.findByRole('heading', { name: '鄧安娜', level: 1 }),
    ).toBeVisible()
    expect(screen.getByTestId('pathname')).toHaveTextContent(
      '/accounts/user-1',
    )
  })

  // 區段頁籤要出現在人員、公司兩頁（含詳情與新增），
  // 且只有所屬區段是目前頁籤；曾只有人員頁有，進到另兩頁就回不去。
  it.each([
    ['/accounts', '人員'],
    ['/accounts/user-1', '人員'],
    ['/companies', '公司'],
    ['/companies/new', '公司'],
    ['/companies/company-1', '公司'],
  ])(
    'Admin 在 %s 看得到兩個區段頁籤，目前頁籤是 %s',
    async (path, current) => {
      managementFetch()
      renderAdmin(path)

      const tabs = await screen.findByRole('navigation', {
        name: '人員與公司管理',
      })
      const links = within(tabs).getAllByRole('link')
      expect(links.map((link) => link.textContent)).toEqual(['人員', '公司'])
      for (const link of links)
        if (link.textContent === current)
          expect(link).toHaveAttribute('aria-current', 'page')
        else expect(link).not.toHaveAttribute('aria-current')
    },
  )

  it('Admin 能用區段頁籤在人員、公司之間來回切換', async () => {
    managementFetch()
    renderAdmin('/companies')

    const open = async (name: string, pathname: string) => {
      const tabs = await screen.findByRole('navigation', {
        name: '人員與公司管理',
      })
      fireEvent.click(within(tabs).getByRole('link', { name }))
      await waitFor(() =>
        expect(screen.getByTestId('pathname')).toHaveTextContent(pathname),
      )
      expect(
        within(
          await screen.findByRole('navigation', { name: '人員與公司管理' }),
        ).getByRole('link', { name }),
      ).toHaveAttribute('aria-current', 'page')
    }
    await open('人員', '/accounts')
    await open('公司', '/companies')
  })

  it.each(['/admin/users', '/admin/permissions'])(
    'does not retain the unpublished route %s',
    async (path) => {
      managementFetch()
      renderAdmin(path)

      expect(
        await screen.findByRole('heading', { name: '找不到這個頁面' }),
      ).toBeVisible()
    },
  )

  it('guards edited user details after actual input', async () => {
    managementFetch()
    renderAdmin('/accounts')
    await openAccountDetails('anna.deng', '鄧安娜')
    fireEvent.click(screen.getByRole('button', { name: '修改基本資料' }))
    const form = screen
      .getByRole('heading', { name: '修改人員資料' })
      .closest('form') as HTMLFormElement
    fireEvent.change(within(form).getByLabelText('帳號名稱'), {
      target: { value: 'changed-user' },
    })
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('guards edited company names after actual input', async () => {
    managementFetch()
    renderAdmin('/companies')
    fireEvent.click(await screen.findByRole('link', { name: '示範公司' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '修改基本資料' }),
    )
    fireEvent.change(screen.getByLabelText(/^簡稱/), {
      target: { value: '更新公司' },
    })
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('starts one user list request when StrictMode replays the mount', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/accounts', true, {}, true)

    expect(await screen.findByText('anna.deng')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([input, init]) => {
        const url = new URL(String(input), 'http://testserver')
        return (
          url.pathname === '/api/v1/users' &&
          (init?.method ?? 'GET') === 'GET' &&
          url.searchParams.get('limit') === '50'
        )
      }),
    ).toHaveLength(1)
  })

  it('cancels the queued list request when StrictMode mounts are cleaned up', async () => {
    const fetchMock = managementFetch()
    const rendered = renderAdmin('/accounts', true, {}, true)
    rendered.unmount()
    await new Promise<void>((resolve) => queueMicrotask(resolve))

    expect(
      fetchMock.mock.calls.filter(([input, init]) => {
        const url = new URL(String(input), 'http://testserver')
        return (
          url.pathname === '/api/v1/users' && (init?.method ?? 'GET') === 'GET'
        )
      }),
    ).toHaveLength(0)
  })

  it('lets Admin edit templates from the management page', async () => {
    managementFetch()
    renderAdmin('/templates')

    expect(
      await screen.findByRole('button', { name: '新增工程類別' }),
    ).toBeInTheDocument()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    expect(
      await screen.findByRole('button', {
        name: /在「土木工程」新增系統/,
      }),
    ).toBeInTheDocument()
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '護欄' }),
    )
    expect(
      await screen.findByRole('button', { name: '新增查核項目' }),
    ).toBeInTheDocument()
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '欄杆尺寸' }),
    )
    expect(
      await screen.findByRole('button', { name: '編輯查核項目' }),
    ).toBeInTheDocument()
  })

  it('lists users and keeps the built-in admin read-only', async () => {
    managementFetch()
    renderAdmin()

    expect(await screen.findByText('anna.deng')).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: '人員清單，可水平捲動' }),
    ).toBeInTheDocument()
    // #713：頁面標題只有一個「人員與公司」，清單不重複標題。
    expect(
      screen.getAllByRole('heading', { level: 1, name: '人員與公司' }),
    ).toHaveLength(1)
    expect(
      screen.queryByRole('heading', { name: '帳號清單' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: '管理權' }),
    ).toBeInTheDocument()
    const adminRow = await screen.findByRole('row', { name: /admin/ })
    expect(within(adminRow).getByRole('link', { name: 'admin' })).toBeVisible()
    expect(
      within(adminRow).queryByRole('button', { name: '修改基本資料' }),
    ).toBeNull()
    fireEvent.click(within(adminRow).getByRole('link', { name: 'admin' }))
    await screen.findByRole('heading', { name: 'admin', level: 1 })
    expect(screen.getByRole('button', { name: '修改基本資料' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '修改公司連結' })).toBeDisabled()
    expect(
      screen.queryByRole('button', {
        name: /設為系統管理員|收回系統管理員權限/,
      }),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: /停用帳號|啟用帳號/ }),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: /刪除人員/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
  })

  it('reloads users for status changes and detail return', async () => {
    const activeUser = {
      ...regularUser,
      id: 'active-target',
      username: 'target-active',
      name_zh: '目標啟用人員',
    }
    const inactiveUser = {
      ...regularUser,
      id: 'inactive-target',
      username: 'target-inactive',
      name_zh: '目標停用人員',
      is_active: false,
    }
    const rows = [activeUser, inactiveUser]
    const fallbackFetch = managementFetch({ userRows: rows })
    const listRequests: URLSearchParams[] = []
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://testserver')
        if (
          url.pathname === '/api/v1/users' &&
          (init?.method ?? 'GET') === 'GET'
        ) {
          listRequests.push(new URLSearchParams(url.searchParams))
          const query = url.searchParams.get('q')?.toLowerCase() ?? ''
          const isActive = url.searchParams.get('is_active') === 'true'
          const matchingRows = rows.filter((user) =>
            user.username.toLowerCase().includes(query),
          )
          const filtered = matchingRows.filter(
            (user) => user.is_active === isActive,
          )
          return Response.json({
            items: filtered,
            next_cursor: null,
            counts: {
              all: matchingRows.length,
              active: matchingRows.filter((user) => user.is_active).length,
              inactive: matchingRows.filter((user) => !user.is_active).length,
              deleted: 0,
            },
          })
        }
        return fallbackFetch(input, init)
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    renderAdmin('/accounts?q=target')

    expect(await screen.findByText('target-active')).toBeVisible()
    expect(screen.queryByText('target-inactive')).toBeNull()
    expect(screen.getByRole('button', { name: '啟用中（1）' })).toBeVisible()
    expect(screen.getByRole('button', { name: '已停用（1）' })).toBeVisible()
    await waitFor(() => {
      expect(
        listRequests.some(
          (params) =>
            params.get('q') === 'target' && params.get('is_active') === 'true',
        ),
      ).toBe(true)
    })

    fireEvent.click(screen.getByRole('button', { name: /^已停用（\d+）$/ }))
    expect(screen.getByTestId('pathname')).toHaveTextContent('/accounts')
    expect(screen.getByTestId('search')).toHaveTextContent('q=target')
    expect(screen.getByTestId('search')).toHaveTextContent('is_active=false')
    expect(await screen.findByText('target-inactive')).toBeVisible()
    expect(screen.queryByText('target-active')).toBeNull()
    await waitFor(() => {
      expect(
        listRequests.some(
          (params) =>
            params.get('q') === 'target' &&
            params.get('is_active') === 'false',
        ),
      ).toBe(true)
    })
    expect(screen.getByRole('button', { name: '啟用中（1）' })).toBeVisible()
    expect(screen.getByRole('button', { name: '已停用（1）' })).toBeVisible()

    fireEvent.click(screen.getByRole('link', { name: '目標停用人員' }))
    expect(
      await screen.findByRole('heading', { name: '目標停用人員' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('link', { name: '返回人員清單' }))
    expect(await screen.findByText('target-inactive')).toBeVisible()
    expect(screen.getByTestId('search')).toHaveTextContent('is_active=false')

    const trueListRequestsBefore = listRequests.filter(
      (params) => params.get('is_active') === 'true',
    ).length
    fireEvent.click(screen.getByRole('button', { name: /^啟用中（\d+）$/ }))
    expect(await screen.findByText('target-active')).toBeVisible()
    expect(screen.queryByText('target-inactive')).toBeNull()
    await waitFor(() => {
      expect(
        listRequests.filter(
          (params) =>
            params.get('q') === 'target' && params.get('is_active') === 'true',
        ),
      ).toHaveLength(trueListRequestsBefore + 1)
    })
  })

  it('searches users and loads the next cursor page', async () => {
    const rows = [0, 50].map((index) => ({
      ...regularUser,
      id: `paging-${index}`,
      username: `paging.user.${index}`,
      email: `paging.${index}@demo.example`,
      name_zh: `人員${index}`,
    }))
    const fetchMock = managementFetch({ userRows: rows })
    const pagingFetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://testserver')
        if (
          url.pathname === '/api/v1/users' &&
          (init?.method ?? 'GET') === 'GET'
        ) {
          const query = url.searchParams.get('q') ?? ''
          const matches = rows.filter((row) => row.name_zh.includes(query))
          const cursor = url.searchParams.get('cursor')
          return Response.json({
            items: cursor ? matches.slice(1) : matches.slice(0, 1),
            next_cursor: !cursor && matches.length > 1 ? '1' : null,
            counts: {
              all: matches.length,
              active: matches.length,
              inactive: 0,
              deleted: 0,
            },
          })
        }
        return fetchMock(input, init)
      },
    )
    vi.stubGlobal('fetch', pagingFetch)
    renderAdmin()

    expect(await screen.findByText('paging.user.0')).toBeInTheDocument()
    expect(screen.queryByText('paging.user.50')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '載入更多' }))
    expect(await screen.findByText('paging.user.50')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('搜尋人員'), {
      target: { value: '人員' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await waitFor(() =>
      expect(
        pagingFetch.mock.calls.some(([input]) => {
          const url = new URL(String(input), 'http://testserver')
          return (
            url.pathname === '/api/v1/users' &&
            url.searchParams.get('q') === '人員' &&
            !url.searchParams.has('cursor')
          )
        }),
      ).toBe(true),
    )
    await screen.findByRole('button', { name: '載入更多' })
    expect(screen.getByRole('button', { name: '載入更多' })).toBeEnabled()
    expect(await screen.findByText('paging.user.0')).toBeInTheDocument()
    expect(screen.queryByText('paging.user.50')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('搜尋人員'), {
      target: { value: '草稿不應套用' },
    })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    expect(await screen.findByText('paging.user.50')).toBeInTheDocument()
    expect(
      pagingFetch.mock.calls.some(([input]) => {
        const url = new URL(String(input), 'http://testserver')
        return (
          url.pathname === '/api/v1/users' &&
          url.searchParams.get('q') === '人員' &&
          url.searchParams.get('cursor') === '1'
        )
      }),
    ).toBe(true)

    fireEvent.change(screen.getByLabelText('搜尋人員'), {
      target: { value: '人員50' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await waitFor(() => {
      expect(screen.getByText('paging.user.50')).toBeInTheDocument()
      expect(screen.queryByText('paging.user.0')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: '載入更多' }),
      ).not.toBeInTheDocument()
    })
  })

  it('searches companies and loads the next cursor page', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      id: `company-${index}`,
      name: `目標公司${index}`,
      is_active: true,
      deleted_at: null,
    }))
    managementFetch({ companyRows: rows })
    renderAdmin('/companies')

    // 100 列表格上的 getByRole 每次要檢查全部節點的可及性，高負載下
    // 三次查詢就超過 5 秒測試逾時（#744）；按鈕改用文字加標籤查詢。
    expect(await screen.findByText('目標公司0')).toBeInTheDocument()
    const companiesPage = screen
      .getByRole('heading', { name: '人員與公司' })
      .closest('section')!
    expect(
      within(
        screen.getByRole('navigation', { name: '人員與公司管理' }),
      ).getByRole('link', { name: '公司' }),
    ).toHaveAttribute('aria-current', 'page')
    const list = within(companiesPage).getByRole('table')
    expect(screen.queryByText('目標公司50')).not.toBeInTheDocument()
    // 每個測試只在第一次保留清單範圍內的 getByRole，驗證按鈕的無障礙名稱。
    // 續載鈕限定所屬清單，避開其他管理面板（#741、#744）。
    expect(list).toBeVisible()
    fireEvent.click(
      within(companiesPage).getByRole('button', { name: '載入更多' }),
    )
    expect(await screen.findByText('目標公司50')).toBeInTheDocument()

    const companySearch = within(companiesPage).getByRole('textbox', {
      name: '搜尋公司',
    })
    fireEvent.change(companySearch, { target: { value: '目標公司' } })
    fireEvent.click(
      within(companySearch.closest('form')!).getByRole('button', {
        name: '搜尋',
      }),
    )
    await waitFor(() => expect(companiesPage).not.toBeInTheDocument())
    const searchedCompaniesPage = screen
      .getByRole('heading', { name: '人員與公司' })
      .closest('section')!
    expect(
      await within(searchedCompaniesPage).findByText('目標公司0'),
    ).toBeInTheDocument()
    expect(
      within(searchedCompaniesPage).queryByText('目標公司50'),
    ).not.toBeInTheDocument()
    const searchedCompanySearch = within(searchedCompaniesPage).getByRole(
      'textbox',
      { name: '搜尋公司' },
    )
    fireEvent.change(searchedCompanySearch, {
      target: { value: '草稿不應套用' },
    })
    expect(searchedCompanySearch).toHaveValue('草稿不應套用')
    // 清單已載入 100 列，這裡改用文字查詢避免高負載逾時（#744）。
    fireEvent.click(
      await within(searchedCompaniesPage).findByText('載入更多', {
        selector: 'button',
      }),
    )
    expect(await screen.findByText('目標公司50')).toBeInTheDocument()
  })

  it.each([
    {
      label: '人員',
      path: '/accounts',
      searchLabel: '搜尋人員',
      query: 'anna',
      result: 'anna.deng',
      endpoint: '/api/v1/users',
    },
    {
      label: '公司',
      path: '/companies',
      searchLabel: '搜尋公司',
      query: '示範',
      result: '示範公司',
      endpoint: '/api/v1/companies',
    },
    {
      label: '全部專案',
      path: '/projects/manage',
      searchLabel: '搜尋專案',
      query: '示範工程',
      result: '示範工程',
      endpoint: '/api/v1/projects',
    },
  ])(
    'searches $label once per submit, including repeated queries',
    async ({ path, searchLabel, query, result, endpoint }) => {
      const fetchMock = managementFetch()
      renderAdmin(path)

      expect(await screen.findByText(result)).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText(searchLabel), {
        target: { value: query },
      })
      const search = screen.getByRole('button', { name: '搜尋' })
      const requestCount = () =>
        fetchMock.mock.calls.filter(([input]) => {
          const url = new URL(String(input), 'http://testserver')
          return (
            url.pathname === endpoint && url.searchParams.get('q') === query
          )
        }).length

      fireEvent.click(search)
      await waitFor(() => expect(requestCount()).toBe(1))
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '搜尋' })).toBeEnabled(),
      )
      fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
      await waitFor(() => expect(requestCount()).toBe(2))
    },
  )

  it('搜尋人員時不會載入全公司清單', async () => {
    const fetchMock = managementFetch()
    renderAdmin()
    expect(await screen.findByText('anna.deng')).toBeInTheDocument()

    const companyRequests = () =>
      fetchMock.mock.calls.filter(([input]) => {
        const url = new URL(String(input), 'http://testserver')
        return url.pathname === '/api/v1/companies'
      }).length
    expect(companyRequests()).toBe(0)

    fireEvent.change(screen.getByLabelText('搜尋人員'), {
      target: { value: 'anna' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await waitFor(() => expect(companyRequests()).toBe(0))
  })

  it('shows and clears a temporary password', async () => {
    const password = 'once-only-password'
    const create = vi.fn((body: Record<string, unknown>) => ({
      ...regularUser,
      id: 'user-2',
      username: String(body.username),
      email: String(body.email),
      name_zh: String(body.name_zh),
      temporary_password: password,
    }))
    const fetchMock = managementFetch({
      onCreate: create,
    })
    renderAdmin()
    await createPerson('bob.lee')

    const passwordHeading = await screen.findByRole('heading', {
      name: '已新增人員：李柏',
      level: 2,
    })
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/api/v1/companies'),
      ),
    ).toHaveLength(1)
    expect(passwordHeading).toBeVisible()
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(password)
    expect(screen.getByRole('link', { name: '返回人員清單' })).toBeVisible()
    expectNoPasswordPersistence(password)
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        company_id: null,
        department: null,
        location: null,
        employee_no: null,
      }),
    )
    expect(screen.getByRole('navigation', { name: '管理功能' })).toBeVisible()
    fireEvent.click(
      within(screen.getByRole('banner')).getByRole('button', {
        name: /^admin/,
      }),
    )
    expect(screen.getByRole('button', { name: '登出' })).toBeVisible()
    expect(
      screen.getAllByRole('heading', { name: '已新增人員：李柏' }),
    ).toHaveLength(1)
    expectNoPasswordPersistence(password)
    fireEvent.click(screen.getByRole('link', { name: '返回人員清單' }))
    expect(
      await screen.findByRole('heading', { name: '臨時密碼抄下了嗎？' }),
    ).toBeVisible()
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(password)
    fireEvent.click(screen.getByRole('button', { name: '留在此頁' }))
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(password)

    fireEvent.click(screen.getByRole('link', { name: '返回人員清單' }))
    fireEvent.click(screen.getByRole('button', { name: '離開此頁' }))
    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).not.toBeInTheDocument()
    expect(screen.queryByText(password)).not.toBeInTheDocument()
  })

  it('帳號詳情重設後顯示一次性密碼並可返回清單', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/accounts/user-1')
    await screen.findByRole('heading', { name: '鄧安娜' })
    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))

    expect(
      await screen.findByRole('heading', { name: '已重設鄧安娜的臨時密碼' }),
    ).toBeVisible()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'reset-once-123',
    )
    expect(screen.getByText(/帳號：anna\.deng/)).toBeVisible()
    expect(screen.getByText(/他下次登入必須先改成自己的密碼/)).toBeVisible()
    expect(screen.queryByText(/首次登入必須變更密碼/)).toBeNull()
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/api/v1/users/user-1/temporary-password'),
      ),
    ).toHaveLength(1)
    fireEvent.click(
      screen.getByRole('button', { name: '已交給他，回到人員清單' }),
    )
    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).not.toBeInTheDocument()
  })

  it('重設結果的站內導覽須確認，留頁保留密碼、離頁清除', async () => {
    managementFetch()
    renderAdmin('/accounts/user-1')
    await screen.findByRole('heading', { name: '鄧安娜' })
    // #499：等待非同步重設完成與結果頁的導覽 guard 掛載。
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
      fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))
    })
    await screen.findByRole('heading', { name: '已重設鄧安娜的臨時密碼' })
    fireEvent.click(screen.getByRole('link', { name: '測試 SPA 管理頁導覽' }))
    expect(
      await screen.findByRole('heading', {
        name: '臨時密碼抄下了嗎？',
      }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '留在此頁' }))
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'reset-once-123',
    )
    fireEvent.click(screen.getByRole('link', { name: '測試 SPA 管理頁導覽' }))
    fireEvent.click(screen.getByRole('button', { name: '離開此頁' }))
    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).not.toBeInTheDocument()
    expectNoPasswordPersistence('reset-once-123')
  })

  it('重設結果上一頁須確認，取消保留密碼、確認後清除', async () => {
    managementFetch()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderAdmin('/accounts/user-1', true, {}, false, {
      entries: ['/companies', '/accounts/user-1'],
      index: 1,
    })
    await screen.findByRole('heading', { name: '鄧安娜' })
    // #499：等待非同步重設完成與結果頁的導覽 guard 掛載。
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
      fireEvent.click(await screen.findByRole('button', { name: '確認重設' }))
    })
    await screen.findByRole('heading', { name: '已重設鄧安娜的臨時密碼' })
    await waitFor(() =>
      expect(screen.getByTestId('pathname')).toHaveTextContent(
        '/accounts/user-1',
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: '測試瀏覽器上一頁' }))
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        '臨時密碼抄下了嗎？離開後就無法再查看。',
      ),
    )
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'reset-once-123',
    )
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: '測試瀏覽器上一頁' }))
    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).not.toBeInTheDocument()
    expectNoPasswordPersistence('reset-once-123')
  })

  it('shows 複製 again for the second temporary password', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const passwords = ['first-password-1', 'second-password-2']
    let created = 0
    managementFetch({
      onCreate: (body) => ({
        ...regularUser,
        id: `user-new-${created}`,
        username: String(body.username),
        email: String(body.email),
        name_zh: String(body.name_zh),
        temporary_password: passwords[created++],
      }),
    })
    renderAdmin()

    async function createUser(username: string) {
      await createPerson(username, `${username}@example.com`, '測試')
    }

    await createUser('first.user')
    await waitFor(() => {
      expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(passwords[0])
    })
    fireEvent.click(screen.getByRole('button', { name: '複製' }))
    expect(
      await screen.findByRole('button', { name: '已複製' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: '返回人員清單' }))
    expect(
      await screen.findByRole('heading', { name: '臨時密碼抄下了嗎？' }),
    ).toBeVisible()
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(passwords[0])
    fireEvent.click(screen.getByRole('button', { name: '離開此頁' }))
    await createUser('second.user')
    await waitFor(() => {
      expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(passwords[1])
    })
    expect(screen.getByRole('button', { name: '複製' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '已複製' })).toBeNull()
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('clears the password after immediate navigation', async () => {
    const fetchMock = managementFetch({
      onCreate: (body) => ({
        ...regularUser,
        id: 'user-2',
        username: String(body.username),
        email: String(body.email),
        name_zh: String(body.name_zh),
        temporary_password: 'leave-page-password',
      }),
    })
    const originalFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://testserver').pathname
      if (path === '/api/v1/users/user-2/participating-projects') {
        return Response.json({ items: [] })
      }
      return originalFetch(input, init)
    })
    renderAdmin()
    await createPerson('bob.lee')
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'leave-page-password',
    )
    expect(
      await screen.findByRole('heading', {
        name: '已新增人員：李柏',
        level: 2,
      }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('link', { name: '測試 SPA 管理頁導覽' }))
    expect(
      await screen.findByRole('heading', { name: '臨時密碼抄下了嗎？' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '留在此頁' }))
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'leave-page-password',
    )
    expect(document.body.textContent).toContain('leave-page-password')

    fireEvent.click(screen.getByRole('link', { name: '測試 SPA 管理頁導覽' }))
    fireEvent.click(screen.getByRole('button', { name: '離開此頁' }))
    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toContain('leave-page-password')
    expectNoPasswordPersistence('leave-page-password')
  })

  it('clears the temporary password on browser back navigation', async () => {
    managementFetch({
      onCreate: (body) => ({
        ...regularUser,
        id: 'user-2',
        username: String(body.username),
        email: String(body.email),
        name_zh: String(body.name_zh),
        temporary_password: 'back-navigation-password',
      }),
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderAdmin('/accounts', true, {}, false, {
      entries: ['/companies', '/accounts'],
      index: 1,
    })
    await createPerson('bob.lee')
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'back-navigation-password',
    )
    await waitFor(() =>
      expect(screen.getByTestId('pathname')).toHaveTextContent(
        '/accounts/user-2',
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: '測試瀏覽器上一頁' }))
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        '臨時密碼抄下了嗎？離開後就無法再查看。',
      ),
    )
    expect(screen.getByLabelText('臨時密碼')).toBeInTheDocument()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: '測試瀏覽器上一頁' }))
    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('臨時密碼')).not.toBeInTheDocument()
    expectNoPasswordPersistence('back-navigation-password')
  })

  it('opens edit and company forms from account details', async () => {
    managementFetch()
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')

    fireEvent.click(screen.getByRole('button', { name: '修改基本資料' }))
    const editForm = screen
      .getByRole('heading', { name: '修改人員資料' })
      .closest('form')!
    expect(editForm).toBeInTheDocument()
    expect(screen.getByLabelText('帳號名稱')).toHaveValue('anna.deng')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    fireEvent.click(screen.getByRole('button', { name: '修改公司連結' }))
    const companyForm = screen
      .getByRole('heading', { name: '連結公司' })
      .closest('form')!
    await within(companyForm).findByRole('option', { name: '示範公司' })
    expect(within(companyForm).getByLabelText('公司')).toHaveValue('company-1')
  })

  it('shows company and department together in the user list', async () => {
    managementFetch({
      userRows: [
        builtInUser,
        regularUser,
        { ...regularUser, id: 'user-2', username: 'bob', department: null },
      ],
    })
    renderAdmin()
    const row = await screen.findByRole('row', { name: /anna\.deng/ })
    expect(within(row).getByText('示範公司／工程部')).toBeVisible()
    const noDepartment = screen.getByRole('row', { name: /bob/ })
    expect(within(noDepartment).getByText('示範公司')).toBeVisible()
    expect(
      within(screen.getByRole('row', { name: /admin/ })).getByText('未填公司'),
    ).toBeVisible()
    expect(
      within(screen.getByRole('row', { name: /anna\.deng/ })).getByRole(
        'link',
        { name: '查看' },
      ),
    ).toHaveAttribute('href', '/accounts/user-1?is_active=true')
  })

  it('marks the current page in the navigation', async () => {
    managementFetch()
    renderAdmin('/companies')
    const nav = await screen.findByRole('navigation', { name: '管理功能' })
    expect(
      within(nav).getByRole('link', { name: '人員與公司' }),
    ).toHaveAttribute('aria-current', 'page')
  })

  it('opens the audit log page from the Admin navigation', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/logs')

    expect(
      await screen.findByRole('heading', { name: '操作紀錄' }),
    ).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '管理功能' })
    expect(
      within(nav).getByRole('link', { name: '操作紀錄' }),
    ).toHaveAttribute('aria-current', 'page')
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes('/audit-logs?'),
        ),
      ).toBe(true)
    })
  })

  it('clears company fields when switching to another company', async () => {
    const secondCompany = { ...company, id: 'company-2', name: '第二家公司' }
    const fetchMock = managementFetch({
      companyRows: [company, secondCompany],
    })
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')
    fireEvent.click(screen.getByRole('button', { name: '修改公司連結' }))
    const form = within(
      screen.getByRole('heading', { name: '連結公司' }).closest('form')!,
    )
    await form.findByRole('option', { name: '第二家公司' })
    expect(form.getByLabelText('部門')).toHaveValue('工程部')
    fireEvent.change(form.getByLabelText('公司'), {
      target: { value: 'company-2' },
    })
    expect(form.getByLabelText('部門')).toHaveValue('')
    expect(form.getByLabelText('地點')).toHaveValue('')
    expect(form.getByLabelText('工號')).toHaveValue('')
    fireEvent.click(form.getByRole('button', { name: '儲存公司連結' }))
    await waitFor(() => {
      const request = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith('/users/user-1/company') &&
          init?.method === 'PUT',
      )
      expect(JSON.parse(String(request?.[1]?.body))).toEqual({
        company_id: 'company-2',
        department: null,
        location: null,
        employee_no: null,
      })
    })
  })

  it('patches fields when the company stays the same', async () => {
    const fetchMock = managementFetch()
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')
    fireEvent.click(screen.getByRole('button', { name: '修改公司連結' }))
    const form = within(
      screen.getByRole('heading', { name: '連結公司' }).closest('form')!,
    )
    fireEvent.change(form.getByLabelText('部門'), {
      target: { value: '產品部' },
    })
    fireEvent.click(form.getByRole('button', { name: '儲存公司連結' }))
    await waitFor(() => {
      const request = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith('/users/user-1') && init?.method === 'PATCH',
      )
      expect(JSON.parse(String(request?.[1]?.body))).toEqual({
        department: '產品部',
        location: '台北',
        employee_no: 'E001',
      })
    })
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith('/users/user-1/company'),
      ),
    ).toBe(false)
  })

  it('translates API conflicts to a Traditional Chinese message', async () => {
    managementFetch()
    renderAdmin()
    await createPerson('bob.lee', 'anna@example.com', '李柏', false)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '電子郵件已被使用。',
    )
  })

  it('管理權儲存被拒絕時在權限區塊顯示錯誤', async () => {
    managementFetch({ failAdminAction: true })
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')
    const rights = screen
      .getByRole('heading', { name: '管理權' })
      .closest('section')!
    fireEvent.click(
      await within(rights).findByRole('checkbox', {
        name: /人員與公司管理/,
      }),
    )
    fireEvent.click(within(rights).getByRole('button', { name: '儲存管理權' }))
    expect(await within(rights).findByRole('alert')).toHaveTextContent(
      '只有系統管理員可以授予或收回管理權。',
    )
    expect(
      within(rights).queryByRole('region', { name: '操作確認' }),
    ).toBeNull()
  })

  // 原本與編輯、管理者切換合在同一個測試；高負載下整段會超過 5 秒
  // 的測試逾時（#744），依動作拆開，每段仍完整驗證各自的請求。
  it('edits user fields and saves management rights without changing admin status', async () => {
    const fetchMock = managementFetch()
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')
    // 基本資料操作不需遍歷同頁的權限與角色面板（#744）。
    const section = screen
      .getByRole('heading', { name: '鄧安娜', level: 1 })
      .closest('section')
    expect(section).not.toBeNull()
    const basic = within(section as HTMLElement)
    fireEvent.click(basic.getByRole('button', { name: '修改基本資料' }))
    const editForm = screen
      .getByRole('heading', { name: '修改人員資料' })
      .closest('form')
    expect(editForm).not.toBeNull()
    fireEvent.change(
      within(editForm as HTMLFormElement).getByLabelText('帳號名稱'),
      {
        target: { value: 'anna.new' },
      },
    )
    fireEvent.click(
      within(editForm as HTMLFormElement).getByRole('button', {
        name: '儲存資料',
      }),
    )
    await waitFor(() => {
      expect(
        basic.queryByRole('heading', { name: '修改人員資料' }),
      ).not.toBeInTheDocument()
    })
    expect(basic.getByText(/帳號：anna\.new/)).toBeInTheDocument()
    const rights = screen
      .getByRole('heading', { name: '管理權' })
      .closest('section')!
    const peopleGrant = await within(rights).findByRole('checkbox', {
      name: /人員與公司管理/,
    })
    expect(peopleGrant).not.toBeChecked()
    fireEvent.click(peopleGrant)
    fireEvent.click(within(rights).getByRole('button', { name: '儲存管理權' }))
    await waitFor(() => expect(peopleGrant).toBeChecked())
    const rightsWrite = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/users/user-1/management-rights') &&
        init?.method === 'PUT',
    )
    expect(JSON.parse(String(rightsWrite?.[1]?.body))).toEqual({
      people: true,
      all_projects: false,
      templates: false,
    })
    const profilePatch = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/users/user-1') && init?.method === 'PATCH',
    )
    expect(JSON.parse(String(profilePatch?.[1]?.body))).toMatchObject({
      username: 'anna.new',
    })
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/users/user-1/admin') &&
          init?.method === 'PUT',
      ),
    ).toBe(false)
  })

  it('deactivates and reactivates users', async () => {
    const fetchMock = managementFetch()
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')
    // 基本資料操作不需遍歷同頁的權限與角色面板（#744）。
    const section = screen
      .getByRole('heading', { name: '鄧安娜', level: 1 })
      .closest('section')
    expect(section).not.toBeNull()
    const basic = within(section as HTMLElement)
    fireEvent.click(basic.getByRole('button', { name: '停用帳號' }))
    const deactivation = basic.getByRole('region', { name: '操作確認' })
    fireEvent.click(within(deactivation).getByRole('button', { name: '取消' }))
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/users/user-1/active') &&
          init?.method === 'PUT',
      ),
    ).toBe(false)
    // 取消後重新開啟確認框，仍可完成停用。
    fireEvent.click(basic.getByRole('button', { name: '停用帳號' }))
    const disableConfirmation = basic.getByRole('region', {
      name: '操作確認',
    })
    await waitFor(() =>
      expect(
        within(disableConfirmation).getByRole('button', {
          name: '確認停用帳號',
        }),
      ).toBeEnabled(),
    )
    fireEvent.click(
      within(disableConfirmation).getByRole('button', {
        name: '確認停用帳號',
      }),
    )
    await waitFor(() => {
      expect(basic.getByText('已停用', { selector: 'dd' })).toBeInTheDocument()
    })

    fireEvent.click(basic.getByRole('button', { name: '啟用帳號' }))
    const activation = basic.getByRole('region', { name: '操作確認' })
    await waitFor(() =>
      expect(
        within(activation).getByRole('button', { name: '確認啟用帳號' }),
      ).toBeEnabled(),
    )
    fireEvent.click(
      within(activation).getByRole('button', { name: '確認啟用帳號' }),
    )
    await waitFor(() => {
      expect(basic.getByText('啟用中', { selector: 'dd' })).toBeInTheDocument()
    })

    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          String(url).endsWith('/users/user-1/active') &&
          init?.method === 'PUT',
      ),
    ).toHaveLength(1)
    const restoreRequest = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/users/user-1:reactivate') &&
        init?.method === 'POST',
    )
    expect(JSON.parse(String(restoreRequest?.[1]?.body))).toEqual({
      restore: {
        project_ids: [],
        task_ids: [],
      },
    })
  })

  it('enables and clears fields for linked companies', async () => {
    const fetchMock = managementFetch()
    renderAdmin()
    await openAccountDetails('anna.deng', '鄧安娜')
    fireEvent.click(screen.getByRole('button', { name: '修改公司連結' }))
    const linkForm = screen
      .getByRole('heading', { name: '連結公司' })
      .closest('form')
    expect(linkForm).not.toBeNull()
    const form = within(linkForm as HTMLFormElement)
    const department = form.getByLabelText('部門')
    expect(department).toBeEnabled()
    fireEvent.change(form.getByLabelText('公司'), {
      target: { value: '' },
    })
    expect(department).toBeDisabled()
    expect(department).toHaveValue('')
    expect(form.getByLabelText('地點')).toHaveValue('')
    expect(form.getByLabelText('工號')).toHaveValue('')
    fireEvent.click(form.getByRole('button', { name: '儲存公司連結' }))

    await waitFor(() => {
      const request = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith('/users/user-1/company') &&
          init?.method === 'PUT',
      )
      expect(request).toBeDefined()
      expect(JSON.parse(String(request?.[1]?.body))).toEqual({
        company_id: null,
        department: null,
        location: null,
        employee_no: null,
      })
    })
  })

  it('shows a neutral no-permission page with the user landing link', () => {
    managementFetch()
    renderAdmin('/accounts', false, {
      can_create_project: false,
      has_project_access: false,
      can_inspect_tasks: false,
      has_field_access: false,
    })
    expect(screen.getByRole('heading', { name: '無權限' })).toBeInTheDocument()
    const permissionNotice = screen
      .getByText('你沒有使用這個頁面的權限', { exact: true })
      .closest('p[role="status"]')
    expect(permissionNotice).toHaveTextContent(
      '你沒有使用這個頁面的權限。如需使用，請洽系統管理員。',
    )
    expect(permissionNotice).toHaveAttribute('role', 'status')
    expect(permissionNotice).toHaveClass('notice-info')
    expect(permissionNotice).not.toHaveClass('notice-error')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/welcome',
    )
  })

  it.each(['/accounts', '/accounts/user-1', '/companies', '/logs'])(
    'denies non-admin access to protected route %s',
    (path) => {
      managementFetch()
      renderAdmin(path, false)
      expect(
        screen.getByRole('heading', { name: '無權限' }),
      ).toBeInTheDocument()
      expect(
        screen
          .getByText('你沒有使用這個頁面的權限', { exact: true })
          .closest('p[role="status"]'),
      ).toHaveAttribute('role', 'status')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(
        screen.getByRole('link', { name: '前往我的首頁' }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: '操作紀錄' })).toBeNull()
    },
  )

  it('guards dirty planning forms from sidebar and top nav', async () => {
    const fetchMock = managementFetch()
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://testserver').pathname
      if (path === '/api/v1/projects/project-demo-1') {
        return Response.json({ id: 'project-demo-1', name: '示範工程' })
      }
      if (
        path.endsWith('/zones') ||
        path.endsWith('/inspection-task-assignees')
      ) {
        return Response.json([])
      }
      if (path.endsWith('/inspection-plans')) {
        return Response.json({ items: [], next_cursor: null })
      }
      return original(input, init)
    })
    renderAdmin('/projects/project-demo-1/sheets/planning')

    await screen.findByRole('heading', { name: '查核計畫' })
    fireEvent.click(
      await screen.findByRole('button', { name: '新增查核計畫' }),
    )
    const planName = await screen.findByLabelText(/計畫名稱/)
    fireEvent.change(planName, {
      target: { value: '尚未儲存的計畫名稱' },
    })

    const sections = screen.getByRole('navigation', { name: '專案區段' })
    const planningLink = within(sections).getByRole('link', {
      name: '查驗單',
    })
    fireEvent.click(planningLink)
    const selfLinkPrompt = await screen.findByRole('group', {
      name: '有尚未儲存的變更',
    })
    fireEvent.click(
      within(selfLinkPrompt).getByRole('button', { name: '繼續編輯' }),
    )
    expect(planName).toHaveValue('尚未儲存的計畫名稱')

    const adminNav = screen.getByRole('navigation', { name: '管理功能' })
    fireEvent.click(within(adminNav).getByRole('link', { name: '我的專案' }))
    const topNavPrompt = await screen.findByRole('group', {
      name: '有尚未儲存的變更',
    })
    fireEvent.click(
      within(topNavPrompt).getByRole('button', { name: '繼續編輯' }),
    )
    expect(planName).toHaveValue('尚未儲存的計畫名稱')

    const projectHomeLink = within(sections).getByRole('link', {
      name: '概況',
    })
    fireEvent.click(projectHomeLink)
    fireEvent.click(
      within(
        await screen.findByRole('group', { name: '有尚未儲存的變更' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    expect(await screen.findByRole('heading', { name: '概況' })).toBeVisible()
  })

  it('allows non-admin users to open project planning routes', async () => {
    managementFetch()
    renderAdmin('/projects/project-demo-1/sheets/planning', false)

    expect(
      await screen.findByRole('heading', { name: '查核計畫' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'DEMO-001｜示範工程' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '查驗單', current: 'page' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '無權限' })).toBeNull()
    expect(screen.queryByRole('link', { name: '人員' })).toBeNull()
  })

  it('returns 404 for the retired project template shortcut', () => {
    managementFetch({ memberProjectIds: ['project-demo-1'] })
    renderAdmin('/projects/project-demo-1/templates')

    expect(
      screen.getByRole('heading', { name: '找不到這個頁面' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('pathname')).toHaveTextContent(
      '/projects/project-demo-1/templates',
    )
  })

  it('範本與跨專案管理者以非成員身分瀏覽時不讀 workflow summary', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/projects/project-demo-1/checklists/library', false, {
      can_manage_template_library: true,
      management_rights: {
        people: false,
        all_projects: true,
        templates: true,
      },
    })

    expect(
      await screen.findByRole('region', { name: '範本操作' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('DEMO-001｜示範工程')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回範本管理' })).toHaveAttribute(
      'href',
      '/templates',
    )
    expect(
      screen.queryByRole('link', {
        name: '返回查核項目',
      }),
    ).not.toBeInTheDocument()
    const navigation = screen.getByRole('complementary', {
      name: '範本庫導覽',
    })
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '土木工程' }),
    )
    fireEvent.click(
      await within(navigation).findByRole('button', { name: '護欄' }),
    )
    await within(navigation).findByRole('button', { name: '欄杆尺寸' })
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/workflow-summary'),
      ),
    ).toBe(false)
    expect(
      screen.queryByRole('button', { name: '套用至專案' }),
    ).not.toBeInTheDocument()
    expect(
      await screen.findByText('你沒有修改此專案查核項目的權限。'),
    ).toBeInTheDocument()
    // 非成員沒有專案頁框，套用頁標題就是整頁唯一的 h1（F-O08）。
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole('heading', { level: 1, name: '套用範本到專案' }),
    ).toBeInTheDocument()
  })

  it('純範本管理者開非成員專案套用頁時導回範本管理（TPL-R23）', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/projects/project-demo-1/checklists/library', false, {
      has_office_access: false,
      has_field_access: false,
      can_inspect_tasks: false,
      has_project_access: false,
      can_create_project: false,
      can_manage_template_library: true,
      can_browse_templates: true,
      management_rights: {
        people: false,
        all_projects: false,
        templates: true,
      },
    })

    await waitFor(() =>
      expect(screen.getByTestId('pathname')).toHaveTextContent(
        /^\/templates$/,
      ),
    )
    expect(
      screen.queryByRole('region', { name: '範本操作' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: '套用範本到專案' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '返回範本管理' })).toBeNull()
    // 不得為了顯示獨立頁而讀專案內容。
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes('/projects/project-demo-1'),
      ),
    ).toBe(false)
  })

  it('Admin 非成員開套用頁時進專案頁框，不停在權限確認（TPL-R23）', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/projects/project-demo-1/checklists/library', true)

    expect(
      await screen.findByRole('region', { name: '範本操作' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'DEMO-001｜示範工程' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('正在確認專案權限…')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '返回範本管理' })).toBeNull()
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/workflow-summary'),
      ),
    ).toBe(true)
  })

  it('純跨專案管理權（可讀範本）的非成員開套用頁時導回落點（TPL-R23）', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/projects/project-demo-1/checklists/library', false, {
      has_office_access: false,
      has_field_access: false,
      can_inspect_tasks: false,
      has_project_access: false,
      can_create_project: false,
      has_template_access: false,
      can_browse_templates: true,
      can_manage_template_library: false,
      management_rights: {
        people: false,
        all_projects: true,
        templates: false,
      },
    })

    await waitFor(() =>
      expect(screen.getByTestId('pathname')).toHaveTextContent(/^\/overview$/),
    )
    expect(
      screen.queryByRole('region', { name: '範本操作' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '返回範本管理' })).toBeNull()
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes('/projects/project-demo-1'),
      ),
    ).toBe(false)
  })

  it('現場-only 成員開套用頁時會導回權限落點', async () => {
    const fetchMock = managementFetch({
      memberProjectIds: ['project-demo-1'],
      viewerPermissionCodes: ['inspection_task.inspect'],
    })
    const signedInUser = {
      ...currentUser,
      is_admin: false,
      has_office_access: false,
      has_field_access: true,
      can_inspect_tasks: true,
      can_create_project: false,
      has_project_access: false,
      has_template_access: false,
    }
    render(
      <DataMemoryRouter
        initialEntries={['/projects/project-demo-1/checklists/library']}
      >
        <CurrentUserProvider value={{ user: signedInUser, clear: vi.fn() }}>
          <Routes>
            <Route element={<AdminPage />} path="/*" />
          </Routes>
          <TestNavigation />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    await waitFor(() =>
      expect(screen.getByTestId('pathname')).toHaveTextContent('/sheets'),
    )
    expect(
      screen.queryByRole('region', { name: '範本操作' }),
    ).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/workflow-summary'),
      ),
    ).toBe(false)
  })

  it('範本與跨專案管理者可開啟非成員範本頁', async () => {
    managementFetch()
    renderAdmin('/projects/project-demo-1/checklists/library', false, {
      has_office_access: false,
      has_field_access: false,
      can_inspect_tasks: false,
      can_manage_template_library: true,
      management_rights: {
        people: false,
        all_projects: true,
        templates: true,
      },
      can_browse_templates: true,
    })

    expect(await screen.findByText('DEMO-001｜示範工程')).toBeVisible()
    expect(screen.getByRole('link', { name: '返回範本管理' })).toHaveAttribute(
      'href',
      '/templates',
    )
  })

  it('blocks field-only manager bypass for project members', async () => {
    const fetchMock = managementFetch({
      memberProjectIds: ['project-demo-1'],
      viewerPermissionCodes: ['inspection_task.inspect'],
    })
    const signedInUser = {
      ...currentUser,
      is_admin: false,
      has_office_access: false,
      has_field_access: true,
      can_inspect_tasks: true,
      can_create_project: false,
      has_project_access: false,
      has_template_access: true,
      can_browse_templates: true,
      can_manage_template_library: true,
    }
    render(
      <DataMemoryRouter
        initialEntries={['/projects/project-demo-1/checklists/library']}
      >
        <CurrentUserProvider value={{ user: signedInUser, clear: vi.fn() }}>
          <Routes>
            <Route element={<AdminPage />} path="/*" />
          </Routes>
          <TestNavigation />
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    await waitFor(() =>
      expect(screen.getByTestId('pathname')).toHaveTextContent('/sheets'),
    )
    expect(
      screen.queryByRole('region', { name: '範本操作' }),
    ).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/workflow-summary'),
      ),
    ).toBe(true)
  })

  it('opens the template apply route for template.use members', async () => {
    const fetchMock = managementFetch({
      memberProjectIds: ['project-demo-1'],
    })
    renderAdmin('/projects/project-demo-1/checklists/library', false, {
      has_office_access: true,
      has_project_access: true,
      has_field_access: false,
      can_inspect_tasks: false,
      has_template_access: false,
      can_browse_templates: true,
    })

    expect(
      await screen.findByRole('region', { name: '範本操作' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'DEMO-001｜示範工程' }),
    ).toBeInTheDocument()
    // 專案頁框已有 h1，套用頁標題降為 h2，整頁只有一個 h1（F-O08）。
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: '套用範本到專案',
      }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const permissionCheck = screen.queryByText('正在確認專案權限…')
    expect(permissionCheck).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/workflow-summary'),
      ),
    ).toBe(true)
  })

  it('範本讀取者可直接進唯讀頁，沒有管理操作或全站入口', async () => {
    const fetchMock = managementFetch()
    renderAdmin('/templates', false, {
      has_template_access: false,
      can_browse_templates: true,
      can_manage_template_library: false,
    })
    expect(
      await screen.findByRole('heading', { name: '檢查表範本' }),
    ).toBeVisible()
    // 子頁籤也叫「檢查表範本」，所以只在全站導覽內找，不能有這個入口。
    expect(
      within(screen.getByRole('navigation', { name: '全站導覽' })).queryByRole(
        'link',
        { name: '檢查表範本' },
      ),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: '新增工程類別' })).toBeNull()
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes('/api/v1/template-categories'),
      ),
    ).toBe(true)
  })

  describe('non-admin navigation (#480)', () => {
    const nav = () => screen.getByRole('navigation', { name: '全站導覽' })
    const labels = () =>
      within(nav())
        .queryAllByRole('link')
        .map((link) => link.textContent)

    it.each([
      ['內業工程師', '/projects', { has_project_access: true }, ['我的專案']],
      [
        '現場工程師',
        '/projects',
        { has_field_access: true, can_inspect_tasks: true },
        ['我的查驗單'],
      ],
      [
        '範本管理者',
        '/templates',
        {
          can_browse_templates: true,
          can_manage_template_library: true,
        },
        ['檢查表範本'],
      ],
      [
        '外部協作',
        '/projects',
        { has_project_access: true, is_external_collaborator: true },
        ['我的專案'],
      ],
      ['全無權限', '/settings', {}, []],
    ] as const)(
      '%s 只顯示授權導覽，不出現管理入口',
      async (_role, path, access, expected) => {
        managementFetch()
        renderAdmin(path, false, {
          has_office_access: false,
          has_field_access: false,
          can_inspect_tasks: false,
          has_template_access: false,
          has_project_access: false,
          can_create_project: false,
          ...access,
        })

        expect(labels()).toEqual(expected)
        expect(
          within(nav()).queryByRole('button', { name: /管理/ }),
        ).toBeNull()
        for (const label of ['人員與公司', '操作紀錄']) {
          expect(within(nav()).queryByRole('link', { name: label })).toBeNull()
        }
      },
    )

    it('全專案進度主管只看到總覽與專案', async () => {
      managementFetch()
      renderAdmin('/projects', false, {
        has_office_access: false,
        has_field_access: false,
        can_inspect_tasks: false,
        has_template_access: false,
        can_browse_templates: false,
        can_manage_template_library: false,
        has_project_access: true,
        can_create_project: false,
        management_rights: {
          people: false,
          all_projects: true,
          templates: false,
        },
      })

      await screen.findByRole('link', { name: '全部專案' })
      expect(labels()).toEqual(['全部專案', '我的專案'])
      expect(within(nav()).queryByRole('button', { name: /管理/ })).toBeNull()
      for (const label of ['我的查驗單', '檢查表範本', '操作紀錄']) {
        expect(within(nav()).queryByRole('link', { name: label })).toBeNull()
      }
    })

    it('project readers see the authorized project entry', async () => {
      managementFetch()
      renderAdmin('/projects', false, {
        has_office_access: false,
        has_field_access: false,
        can_inspect_tasks: false,
        has_template_access: false,
        has_project_access: true,
        can_create_project: false,
      })

      expect(labels()).toEqual(['我的專案'])
      expect(screen.queryByRole('button', { name: /管理/ })).toBeNull()
      expect(
        await screen.findByRole('heading', { name: '我的專案' }),
      ).toBeInTheDocument()
      expect(await screen.findByText(/目前沒有可查閱的專案/)).toBeVisible()
    })

    it.each([
      ['project reader', { has_project_access: true }],
      ['project creator', { can_create_project: true }],
    ])('shows the projects entry to a %s', async (_label, access) => {
      managementFetch()
      renderAdmin('/projects', false, {
        has_office_access: false,
        has_field_access: false,
        can_inspect_tasks: false,
        has_template_access: false,
        ...access,
      })

      expect(labels()).toEqual(['我的專案'])
      expect(
        await screen.findByRole('heading', { name: '我的專案' }),
      ).toBeInTheDocument()
    })

    it('shows the notice carried by the previous page (#487)', async () => {
      managementFetch()
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'scrollIntoView',
      )
      const scrollIntoView = vi.fn()
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: scrollIntoView,
      })
      try {
        renderAdmin(
          {
            pathname: '/projects',
            state: { notice: '已新增 3 個項目到「示範工程」。' },
          },
          false,
          {
            has_office_access: true,
            has_field_access: false,
            can_inspect_tasks: false,
          },
        )

        const notice =
          await screen.findByText('已新增 3 個項目到「示範工程」。')
        expect(notice.closest('[role="status"]')).toHaveClass('notice')
        expect(scrollIntoView).toHaveBeenCalled()
      } finally {
        if (descriptor) {
          Object.defineProperty(
            HTMLElement.prototype,
            'scrollIntoView',
            descriptor,
          )
        } else {
          Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
        }
      }
    })

    it('never lists admin-only entries for any non-admin', () => {
      managementFetch()
      renderAdmin('/projects', false)

      expect(within(nav()).queryByRole('button', { name: /管理/ })).toBeNull()
    })

    it('shows people/company navigation to a P2 people manager only', async () => {
      managementFetch()
      renderAdmin('/accounts', false, {
        management_rights: {
          people: true,
          all_projects: false,
          templates: false,
        },
      })
      const navElement = nav()
      expect(
        within(navElement).queryByRole('button', { name: /管理/ }),
      ).toBeNull()
      expect(
        within(navElement).getByRole('link', { name: '人員與公司' }),
      ).toHaveAttribute('href', '/accounts')
      const tabs = screen.getByRole('navigation', {
        name: '人員與公司管理',
      })
      expect(within(tabs).getByRole('link', { name: '人員' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(within(tabs).getByRole('link', { name: '公司' })).toHaveAttribute(
        'href',
        '/companies',
      )
      expect(within(tabs).queryByRole('link', { name: '專案角色' })).toBeNull()
      expect(
        within(navElement).queryByRole('link', { name: '操作紀錄' }),
      ).toBeNull()
    })

    it('legacy delegate-only account has no P2 people entrance', async () => {
      const fetchMock = managementFetch()
      renderAdmin('/accounts', false, {
        management_rights: {
          people: false,
          all_projects: false,
          templates: false,
        },
      })
      expect(
        await screen.findByRole('heading', { name: '無權限' }),
      ).toBeVisible()
      expect(
        within(nav()).queryByRole('link', { name: '人員與公司' }),
      ).toBeNull()
      expect(
        screen.queryByRole('navigation', { name: '人員與公司管理' }),
      ).toBeNull()
      expect(
        fetchMock.mock.calls.some(
          ([url]) =>
            new URL(String(url), 'http://testserver').pathname ===
            '/api/v1/users',
        ),
      ).toBe(false)
    })

    it('people-only account uses shared users and never fetches private admin data', async () => {
      const fetchMock = managementFetch({ userRows: [regularUser] })
      renderAdmin('/accounts', false, {
        management_rights: {
          people: true,
          all_projects: false,
          templates: false,
        },
      })

      expect(
        await screen.findByRole('heading', { name: '人員與公司', level: 1 }),
      ).toBeVisible()
      expect(await screen.findByRole('link', { name: '鄧安娜' })).toBeVisible()
      expect(screen.getByRole('link', { name: '新增人員' })).toBeVisible()

      fireEvent.click(screen.getByRole('link', { name: '鄧安娜' }))
      expect(
        await screen.findByRole('heading', { name: '鄧安娜', level: 1 }),
      ).toBeVisible()
      expect(screen.getByText(/帳號：anna\.deng/)).toBeVisible()
      expect(screen.getByTestId('pathname')).toHaveTextContent(
        '/accounts/user-1',
      )
      expect(
        screen.getByRole('button', { name: '修改基本資料' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('heading', { name: '參與專案與角色' }),
      ).toBeNull()
      expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(
        fetchMock.mock.calls.some(([url]) => {
          const path = new URL(String(url), 'http://testserver').pathname
          return (
            path.endsWith('/management-rights') ||
            path.endsWith('/participating-projects') ||
            path.includes('/temporary-password') ||
            path.startsWith('/api/v1/module-delegate/')
          )
        }),
      ).toBe(false)
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            new URL(String(url), 'http://testserver').pathname ===
              '/api/v1/users' && (init?.method ?? 'GET') === 'GET',
        ),
      ).toBe(true)
    })

    it('does not show templates for a template.use-only user', () => {
      managementFetch()
      renderAdmin('/projects', false, {
        has_template_access: false,
        can_browse_templates: true,
        can_manage_template_library: false,
      })
      expect(labels()).not.toContain('檢查表範本')
    })

    it('shows task and project links only with their granted access', () => {
      managementFetch()
      renderAdmin('/projects', false, {
        has_office_access: true,
        has_project_access: true,
        has_field_access: true,
        can_inspect_tasks: true,
        has_template_access: false,
      })

      expect(labels()).toEqual(['我的查驗單', '我的專案'])
      expect(screen.getByRole('link', { name: '我的查驗單' })).toHaveAttribute(
        'href',
        '/sheets',
      )
    })

    it('explains template management access on /templates', () => {
      managementFetch()
      renderAdmin('/templates', false, {
        has_office_access: true,
        has_project_access: true,
        has_field_access: false,
        can_inspect_tasks: false,
        has_template_access: false,
      })

      expect(
        screen
          .getByText('你沒有使用這個頁面的權限', { exact: true })
          .closest('p[role="status"]'),
      ).toHaveAttribute('role', 'status')
      expect(
        screen
          .getByText('你沒有使用這個頁面的權限', { exact: true })
          .closest('p[role="status"]'),
      ).toHaveTextContent(
        '你沒有使用這個頁面的權限。如需使用，請洽系統管理員。',
      )
    })

    it('does not route to template management without access', () => {
      managementFetch()
      renderAdmin('/templates', false, {
        has_office_access: true,
        has_project_access: true,
        has_field_access: false,
        can_inspect_tasks: false,
        has_template_access: false,
      })

      expect(
        screen.getByRole('heading', { name: '無權限' }),
      ).toBeInTheDocument()
      expect(labels()).toEqual(['我的專案'])
    })
  })

  it('lets members read items when edit permission is denied', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/workflow-summary')) {
        return Response.json({
          project: {
            id: 'project-1',
            project_code: 'DEMO-001',
            name: '示範工程',
            company_role: 'contractor',
          },
          member_count: 0,
          inspection_item_count: 1,
          zone_count: 0,
          plan_count: 0,
          task_counts: {
            DRAFT: 0,
            PENDING: 0,
            IN_PROGRESS: 0,
            COMPLETED: 0,
            CANCELLED: 0,
          },
          pending_reinspection_task_count: 0,
          next_steps: [],
          primary_step: null,
          task_counts_visible: false,
          draft_tasks_missing_assignee: 0,
          viewer_permission_codes: ['inspection_plan.read'],
        })
      }
      if (url.includes('/inspection-items/item-1/tasks')) {
        return Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        )
      }
      return Response.json({
        items: [
          {
            id: 'item-1',
            sequence: 1,
            title: '混凝土表面',
            instruction: '檢查表面',
            inspection_points: [],
          },
        ],
        next_cursor: null,
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderAdmin('/projects/project-1/checklists', false)
    fireEvent.click(
      await screen.findByRole('link', {
        name: '查看「混凝土表面」',
      }),
    )
    expect(await screen.findByText('唯讀查看')).toBeInTheDocument()
    expect(screen.getByLabelText('查核項目名稱')).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('沒有權限修改')
  })

  it('supports creating, renaming, and deactivating a company', async () => {
    const rows = [{ ...company }]
    let nextId = 2
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const parsed = new URL(url, 'http://testserver')
        const method = init?.method ?? 'GET'
        const companySubResource = companySubResourceResponse(
          parsed.pathname,
          method,
        )
        if (companySubResource) return companySubResource
        if (parsed.pathname === '/api/v1/companies' && method === 'GET') {
          return Response.json({ items: rows, next_cursor: null })
        }
        if (parsed.pathname === '/api/v1/companies' && method === 'POST') {
          const body = JSON.parse(String(init?.body)) as { name: string }
          rows.push({
            id: `company-${nextId++}`,
            name: body.name,
            is_active: true,
            deleted_at: null,
          })
          return Response.json(rows.at(-1), { status: 201 })
        }
        const detail = /^\/api\/v1\/companies\/([^/]+)$/.exec(parsed.pathname)
        if (detail && method === 'GET') {
          return Response.json(rows.find((row) => row.id === detail[1]))
        }
        if (url.includes('/companies/company-1') && init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as { name: string }
          rows[0].name = body.name
          return Response.json(rows[0])
        }
        if (url.endsWith('/companies/company-1/active-users')) {
          return Response.json({
            count: 1,
            users: [{ id: 'active-1', username: 'worker', name_zh: '王小明' }],
          })
        }
        if (url.includes('/companies/company-1/active')) {
          const body = JSON.parse(String(init?.body)) as {
            disable_user_ids: string[]
          }
          expect(body.disable_user_ids).toEqual(['active-1'])
          rows[0].is_active = false
          return Response.json(rows[0])
        }
        return Response.json({}, { status: 204 })
      },
    )
    vi.stubGlobal('fetch', fetchMock)
    renderAdmin('/companies')

    expect(await screen.findByText('示範公司')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '新增公司' }))
    fireEvent.change(await screen.findByLabelText('公司名稱'), {
      target: { value: '第二家公司' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增公司' }))
    expect(
      await screen.findByRole('heading', { name: '第二家公司' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '返回公司清單' }))
    fireEvent.click(await screen.findByRole('link', { name: '示範公司' }))

    fireEvent.click(
      await screen.findByRole('button', { name: '修改基本資料' }),
    )
    fireEvent.change(screen.getByLabelText(/^簡稱/), {
      target: { value: '更新後公司' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存基本資料' }))
    expect(
      await screen.findByRole('heading', { name: '更新後公司' }),
    ).toBeInTheDocument()

    const deactivate = screen.getAllByRole('button', { name: '停用公司' })[0]
    // 停用的觸發鈕用外框紅，實心紅只留給確認框內的確認鈕。
    expect(deactivate).toHaveClass('btn-danger-outline')
    // 基本資料儲存完成、區塊鎖解除後才能操作停用。
    await waitFor(() => expect(deactivate).toBeEnabled())
    fireEvent.click(deactivate)
    expect(
      await screen.findByText(
        '這家公司還有 1 個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。',
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(
      screen.queryByText(
        '這家公司還有 1 個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。',
      ),
    ).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith('/companies/company-1/active') &&
          init?.method === 'PUT',
      ),
    ).toBe(false)

    fireEvent.click(screen.getAllByRole('button', { name: '停用公司' })[0])
    expect(
      await screen.findByText(
        '這家公司還有 1 個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。',
      ),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: '確認停用公司' }),
      ).toBeEnabled()
    })
    fireEvent.click(screen.getByLabelText('王小明（worker）'))
    await waitFor(() => {
      expect(screen.getByLabelText('王小明（worker）')).toBeChecked()
    })
    const deactivateCompany = screen.getByRole('button', {
      name: '確認停用公司',
    })
    expect(deactivateCompany).toHaveClass('btn-danger')
    expect(deactivateCompany.closest('.confirm-box')).toHaveClass(
      'confirm-box-danger',
    )
    fireEvent.click(deactivateCompany)
    await waitFor(() => {
      expect(
        screen.getByText('停用', { selector: '.badge' }),
      ).toBeInTheDocument()
    })
  })

  it('sends an empty disable list when no users are selected', async () => {
    let activeRequestBody: unknown
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const parsed = new URL(url, 'http://testserver')
        if (parsed.pathname === '/api/v1/companies' && !init?.method) {
          return Response.json({ items: [company], next_cursor: null })
        }
        if (parsed.pathname === '/api/v1/companies/company-1') {
          return Response.json(company)
        }
        if (url.endsWith('/companies/company-1/active-users')) {
          return Response.json({
            count: 1,
            users: [{ id: 'active-1', username: 'worker', name_zh: '王小明' }],
          })
        }
        if (url.endsWith('/companies/company-1/active')) {
          activeRequestBody = JSON.parse(String(init?.body))
          return Response.json({ ...company, is_active: false })
        }
        return Response.json({}, { status: 204 })
      }),
    )
    renderAdmin('/companies/company-1')
    fireEvent.click(await screen.findByRole('button', { name: '停用公司' }))
    expect(
      await screen.findByText(
        '這家公司還有 1 個啟用中的帳號。停用公司不會停用他們；要一併停用，請在下方勾選。',
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '確認停用公司' }))
    await waitFor(() => {
      expect(activeRequestBody).toEqual({
        is_active: false,
        disable_user_ids: [],
      })
    })
  })
})

function expectNoPasswordPersistence(password: string) {
  const storedValues = [window.localStorage, window.sessionStorage].flatMap(
    (storage) =>
      Object.keys(storage).flatMap((key) => [key, storage.getItem(key) ?? '']),
  )
  expect(storedValues.join('\n')).not.toContain(password)
  expect(window.location.href).not.toContain(password)
  expect(window.location.search).not.toContain(password)
  expect(window.location.hash).not.toContain(password)
}

describe('management error messages', () => {
  it.each([
    ['request.validation_failed', '資料格式不正確，請檢查輸入內容。'],
    ['resource.not_found', '找不到這筆資料，請重新整理後再試。'],
    ['permission.denied', '你沒有權限執行這項操作。'],
    ['user.builtin_protected', '內建 admin 帳號不可修改或停用。'],
    ['user.last_admin', '系統至少要保留一位啟用中的系統管理員。'],
    ['user.external_managed', '此帳號的基本資料由外部來源管理。'],
    ['user.reactivation_requires_admin', '此人具有管理權，請洽系統管理員恢復'],
    ['company.inactive', '不能把帳號連結到已停用的公司。'],
    ['user.username_conflict', '帳號名稱已被使用。'],
    ['user.email_conflict', '電子郵件已被使用。'],
    ['user.employee_no_conflict', '這家公司已有相同工號。'],
    ['company.name_conflict', '公司名稱已被使用。'],
    ['auth.password_invalid', '密碼長度不符合要求。'],
  ])('maps %s to a Traditional Chinese message', (code, message) => {
    expect(managementErrorMessage(new ManagementApiError(422, code))).toBe(
      message,
    )
  })

  it.each([
    [401, '登入狀態已失效，請重新登入。'],
    [403, '你沒有權限執行這項操作。'],
    [500, '伺服器暫時無法處理，請稍後再試。'],
    [503, '伺服器暫時無法處理，請稍後再試。'],
    [422, '操作失敗，請稍後再試。'],
  ])('maps status %s without a code to a shared message', (status, text) => {
    expect(managementErrorMessage(new ManagementApiError(status))).toBe(text)
  })

  it('treats a non-API failure as a network problem', () => {
    expect(managementErrorMessage(new TypeError('Failed to fetch'))).toBe(
      '無法連線到伺服器，請稍後再試。',
    )
  })
})

describe('直接開啟帳號詳情（#414）', () => {
  it('不在第一頁的帳號由單帳號回應顯示公司名', async () => {
    const firstPage = Array.from({ length: 50 }, (_, index) => ({
      ...regularUser,
      id: `first-${index}`,
      username: `first.${index}`,
      company_id: null,
      company_name: null,
    }))
    const fetchMock = managementFetch({
      userRows: [...firstPage, regularUser],
    })
    renderAdmin('/accounts/user-1')
    expect(await screen.findByText(/公司：示範公司／工程部/)).toBeVisible()
    expect(
      fetchMock.mock.calls.some(
        ([input]) =>
          new URL(String(input), 'http://testserver').pathname ===
          '/api/v1/users/user-1',
      ),
    ).toBe(true)
    expect(
      fetchMock.mock.calls.some(
        ([input]) =>
          new URL(String(input), 'http://testserver').pathname ===
          '/api/v1/companies',
      ),
    ).toBe(false)
  })
})

it('建立完成有臨時密碼時標題帶姓名，頂端取消隱藏', async () => {
  managementFetch({
    onCreate: (body) => ({
      ...regularUser,
      id: 'created-trial-person',
      username: String(body.username),
      email: String(body.email),
      name_zh: String(body.name_zh),
      temporary_password: '01234567890123456789',
    }),
  })
  renderAdmin()
  await createPerson('trial.new', 'trial@example.test', '王新進')
  const done = await screen.findByRole('region', { name: '新增完成' })
  expect(
    within(done).getByRole('heading', {
      level: 2,
      name: '已新增人員：王新進',
    }),
  ).toBeVisible()
  expect(within(done).getByText('帳號：trial.new')).toBeVisible()
  expect(
    within(done).getByRole('heading', { level: 2 }).closest('[role="status"]')!
      .nextElementSibling,
  ).toHaveTextContent('帳號：trial.new')
  expect(done).toHaveTextContent('對方第一次登入時必須改成自己的密碼')
  expect(done.textContent).not.toContain('王新進 的')
  await waitFor(() =>
    expect(
      screen.queryByRole('button', {
        name: '取消',
      }),
    ).toBeNull(),
  )
})

it('ADM-AC56：直接開新增人員有單一 h1，重新進頁清空草稿', async () => {
  const fetchMock = managementFetch()
  const view = renderAdmin('/accounts/new?q=anna')
  await screen.findByRole('textbox', { name: '帳號名稱' })
  expect(
    fetchMock.mock.calls.some(([url]) =>
      /\/users\/new(?:[/?]|$)/.test(String(url)),
    ),
  ).toBe(false)
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    '新增人員',
  )
  expect(screen.getByRole('link', { name: '返回人員清單' })).toHaveAttribute(
    'href',
    '/accounts?q=anna',
  )
  fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
    target: { value: 'draft.user' },
  })
  view.unmount()
  renderAdmin('/accounts/new?q=anna')
  expect(await screen.findByRole('textbox', { name: '帳號名稱' })).toHaveValue(
    '',
  )
  expect(screen.getByTestId('pathname')).toHaveTextContent('/accounts/new')
})

it('ADM-AC56：新增頁選項載入 403 顯示無權限', async () => {
  const fetchMock = managementFetch()
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).includes('/api/v1/companies')) {
      return Response.json(
        { error: { code: 'permission.denied' } },
        { status: 403 },
      )
    }
    return original(input, init)
  })
  renderAdmin('/accounts/new')
  expect(await screen.findByRole('heading', { name: '無權限' })).toBeVisible()
  expect(screen.queryByRole('textbox', { name: '帳號名稱' })).toBeNull()
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
})

it('ADM-AC56：新增頁選項失敗就近提示並可重試', async () => {
  const fetchMock = managementFetch()
  const original = fetchMock.getMockImplementation()!
  let failed = false
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).includes('/api/v1/companies') && !failed) {
      failed = true
      return Response.json(
        { error: { code: 'server.error' } },
        { status: 500 },
      )
    }
    return original(input, init)
  })
  renderAdmin('/accounts/new')
  expect(await screen.findByRole('alert')).toBeVisible()
  fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
    target: { value: '保留草稿' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
    target: { value: 'draft.person' },
  })
  fireEvent.click(screen.getByRole('button', { name: '重新載入選項' }))
  expect(
    await screen.findByRole('option', { name: '示範公司' }),
  ).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('textbox', { name: '姓名' })).toHaveValue('保留草稿')
  expect(screen.getByRole('textbox', { name: '帳號名稱' })).toHaveValue(
    'draft.person',
  )
  expect(screen.getByTestId('pathname')).toHaveTextContent('/accounts/new')
})

it.each(['/accounts/NEW', '/accounts/new/'])(
  '新增保留字 %s 不查帳號且只有一個 h1',
  async (path) => {
    const fetchMock = managementFetch()
    renderAdmin(path)
    await screen.findByRole('textbox', { name: '帳號名稱' })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      fetchMock.mock.calls.some(([url]) => /\/users\//i.test(String(url))),
    ).toBe(false)
  },
)

it.each([false, true])('詳情載入／失敗有唯一 h1，failure=%s', async (fail) => {
  const fetchMock = managementFetch()
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/users/unlisted-id')) {
      if (fail)
        return Response.json(
          { error: { code: 'server.error' } },
          { status: 500 },
        )
      return new Promise<Response>(() => {})
    }
    return original(url, init)
  })
  renderAdmin('/accounts/unlisted-id')
  if (fail) await screen.findAllByRole('alert')
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    '帳號詳情',
  )
})

it('不存在的帳號顯示 RouteNotFound 與唯一 h1', async () => {
  const fetchMock = managementFetch()
  const original = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url, init) =>
    String(url).endsWith('/users/unlisted-id')
      ? Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      : original(url, init),
  )
  renderAdmin('/accounts/unlisted-id')
  await screen.findByRole('heading', { name: '找不到這個帳號' })
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.queryByRole('heading', { name: '能做什麼' })).toBeNull()
})

it('專案加入 403 後可重試，保留同一人員與一次性密碼', async () => {
  const fetchMock = managementFetch({
    failProjectMemberOnce: true,
    onCreate: (body) => ({
      ...regularUser,
      id: 'retry-person',
      username: String(body.username),
      email: String(body.email),
      name_zh: String(body.name_zh),
      temporary_password: 'retry-once-password',
    }),
  })
  renderAdmin('/accounts')
  await createPerson('retry.account', 'retry@example.test', '重試帳號')
  const completion = screen.getByRole('region', { name: '新增完成' })
  expect(within(completion).getByLabelText('臨時密碼')).toHaveTextContent(
    'retry-once-password',
  )
  expect(screen.getByTestId('pathname')).toHaveTextContent(
    '/accounts/retry-person',
  )

  const join = screen.getByRole('region', { name: '加入專案' })
  fireEvent.change(await within(join).findByLabelText('專案'), {
    target: { value: 'project-demo-1' },
  })
  fireEvent.click(
    await within(join).findByRole('radio', { name: /專案查閱人員/ }),
  )
  fireEvent.click(within(join).getByRole('button', { name: '加入專案' }))
  expect(await within(join).findByRole('alert')).toBeVisible()
  expect(within(completion).getByLabelText('臨時密碼')).toHaveTextContent(
    'retry-once-password',
  )
  expect(
    within(join).getByRole('radio', { name: /專案查閱人員/ }),
  ).toBeChecked()

  fireEvent.click(within(join).getByRole('button', { name: '加入專案' }))
  expect(await within(join).findByText('已加入「示範工程」。')).toBeVisible()
  expect(within(completion).getByLabelText('臨時密碼')).toHaveTextContent(
    'retry-once-password',
  )
  const creates = fetchMock.mock.calls.filter(
    ([url, init]) =>
      new URL(String(url), 'http://testserver').pathname === '/api/v1/users' &&
      init?.method === 'POST',
  )
  expect(creates).toHaveLength(1)
  const joins = fetchMock.mock.calls.filter(
    ([url, init]) =>
      new URL(String(url), 'http://testserver').pathname ===
        '/api/v1/projects/project-demo-1/members' && init?.method === 'POST',
  )
  expect(joins).toHaveLength(2)
  expect(JSON.parse(String(joins[0][1]?.body))).toMatchObject({
    user_id: 'retry-person',
    role_id: 'viewer',
  })
  expect(JSON.parse(String(joins[1][1]?.body))).toEqual(
    JSON.parse(String(joins[0][1]?.body)),
  )
})
