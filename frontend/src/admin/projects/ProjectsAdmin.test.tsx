import { useLayoutEffect, useRef } from 'react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { waitForFocus } from '../../testing/focus'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CurrentUser } from '../../auth/api'
import {
  deferred,
  expectImeEnterIgnored,
  type Deferred,
} from '../../testing/submitGuard'
import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { ROUTES } from '../../routes'
// preload-exempt: 只走專案管理的路由，不會走到 lazy 路由。
import AdminPage from '../AdminPage'
import type { User } from '../api'
import type { MemberCandidate, Project, ProjectMember, Role } from './api'
import ProjectDetailPage from './ProjectDetailPage'
import contract from './fixtures/member-roles-contract.json'
import roleContract from './fixtures/company-role-contract.json'
import summaryContract from '../../sheets/fixtures/summary.get.response.json'

const officeUser: CurrentUser = {
  id: 'office-id',
  username: 'demo-office',
  email: null,
  name_en: null,
  name_zh: '示範內業',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
  must_change_password: false,
  has_office_access: true,
  project_roles: ['manager'],
  has_field_access: false,
  can_inspect_tasks: false,
  has_template_access: false,
  can_create_project: false,
  has_project_access: false,
  extension_1: null,
  extension_2: null,
  mobile: null,
  line_id: null,
  wechat_id: null,
  responsibilities: null,
  management_grants: { people: false, all_projects: false, templates: false },
}

const adminUser: CurrentUser = {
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

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-1',
    project_code: 'DEMO-001',
    name: '示範工程',
    client_name: '示範業主',
    site_location: '示範工地',
    company_role: 'contractor',
    planned_start_date: '2026-10-01',
    planned_completion_date: null,
    warnings: [],
    ...overrides,
  }
}

function makeUser(id: string, username: string, nameZh: string): User {
  return {
    id,
    username,
    email: `${username}@demo.example`,
    name_zh: nameZh,
    name_en: null,
    company_id: null,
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
  }
}

// 四個固定角色的子集（DOM-R19）；ids 就是角色鍵。
const roleA: Role = {
  id: 'inspector',
  name: '專案查核人員',
  role_key: 'inspector',
  description: '執行查核（拍照、填結果、更正）。',
}
const roleB: Role = {
  id: 'engineer',
  name: '專案工程師',
  role_key: 'engineer',
  description: '規劃查核項目與分區、派出任務。',
}
const roleInternalOnly: Role = {
  id: 'viewer',
  name: '專案查閱人員',
  role_key: 'viewer',
  description: '看進度與目前有效的資料。',
}

// 與後端相同：成員回應附角色名稱。
function nameOf(id: string | null): string | null {
  return (
    [roleA, roleB, roleInternalOnly].find((role) => role.id === id)?.name ??
    null
  )
}
const anna = makeUser('user-1', 'anna.deng', '鄧安娜')
const bob = makeUser('user-2', 'bob.lin', '林鮑伯')
const inactive = {
  ...makeUser('user-3', 'old.user', '舊人員'),
  is_active: false,
}
const externalUser = {
  ...makeUser('user-4', 'partner.user', '外部人員'),
}
const systemAdmin = {
  ...makeUser('user-0', 'admin', '系統管理員'),
  is_admin: true,
  is_system: true,
}

function renderAt(
  path: string,
  user: CurrentUser = adminUser,
  history?: {
    entries: Array<string | { pathname: string; state?: unknown }>
    index: number
    backOnCreated?: boolean
    switchProject?: boolean
  },
) {
  const initialPath =
    user.is_admin && path === ROUTES.adminProjects.path
      ? ROUTES.projectListManage.path
      : path
  const initialEntries = history?.entries.map((entry) => {
    if (typeof entry === 'string') {
      return entry === ROUTES.adminProjects.path && user.is_admin
        ? ROUTES.projectListManage.path
        : entry
    }
    return entry.pathname === ROUTES.adminProjects.path && user.is_admin
      ? { ...entry, pathname: ROUTES.projectListManage.path }
      : entry
  })
  return render(
    <DataMemoryRouter
      initialEntries={initialEntries ?? [initialPath]}
      initialIndex={history?.index}
    >
      <Routes>
        <Route
          element={
            <CurrentUserProvider value={{ user, clear: vi.fn() }}>
              <AdminPage />
              <MemberTestNavigation />
              {history?.switchProject && <ProjectSwitchTestLink />}
              {history?.backOnCreated && <ImmediateBackAfterCreate />}
            </CurrentUserProvider>
          }
          path="/*"
        />
      </Routes>
    </DataMemoryRouter>,
  )
}

function renderMemberReturnContract(returnTo: unknown) {
  // 驗證內部回傳 state 契約；目前實際編輯入口仍只有成員清單。
  return render(
    <DataMemoryRouter
      initialEntries={[
        {
          pathname: '/projects/project-1/members/user-1/edit',
          state: { returnTo },
        },
      ]}
    >
      <CurrentUserProvider value={{ user: adminUser, clear: vi.fn() }}>
        <Routes>
          <Route
            element={<ProjectDetailPage />}
            path="/projects/:projectId/members/:userId/edit"
          />
          <Route
            element={<p data-testid="member-return-list">Member list</p>}
            path="/projects/:projectId/members"
          />
          <Route
            element={<p data-testid="member-return-account">Account detail</p>}
            path="/accounts/:personId"
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

/** 固定新頁已顯示、舊頁 passive 清理尚未完成的返回窗口（#824）。 */
function ImmediateBackAfterCreate() {
  const location = useLocation()
  const navigate = useNavigate()
  const returned = useRef(false)
  useLayoutEffect(() => {
    const state = location.state as { projectNotice?: string } | null
    if (returned.current || !state?.projectNotice) return
    returned.current = true
    void navigate(-1)
  }, [location.state, navigate])
  return null
}

function ProjectSwitchTestLink() {
  return <Link to="/projects/project-2/edit">切換到第二專案</Link>
}

function MemberTestNavigation() {
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <>
      <span data-testid="member-path">{location.pathname}</span>
      <span data-testid="member-search">{location.search}</span>
      <span data-testid="member-state">{JSON.stringify(location.state)}</span>
      <Link to={ROUTES.projectListManage.path}>離開成員頁</Link>
      <button onClick={() => navigate(-1)} type="button">
        成員頁上一頁
      </button>
      <button onClick={() => navigate(1)} type="button">
        成員頁下一頁
      </button>
    </>
  )
}

function jsonBody(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body)) as Record<string, unknown>
}

function projectFetch({
  projects = [makeProject()],
  members = [] as ProjectMember[],
  rolePages = [[roleA, roleB]] as Role[][],
  candidates,
  candidatesNextCursor = null,
  office = false,
  failWith,
  viewerPermissions,
}: {
  projects?: Project[]
  members?: ProjectMember[]
  rolePages?: Role[][]
  candidates?: MemberCandidate[]
  /** 候選搜尋還有下一頁時的游標（只取第一頁，畫面要提示縮小範圍）。 */
  candidatesNextCursor?: string | null
  /** 內業（非管理者、有 project_member.manage）：全域 API 一律 403。 */
  office?: boolean
  failWith?: {
    match: RegExp
    method: string
    code: string
    status: number
    fields?: { path: string; code: string }[]
  }
  viewerPermissions?: string[]
} = {}) {
  const projectRows = projects.map((row) => ({ ...row }))
  const memberRows = members.map((row) => ({ ...row }))
  if (office) {
    memberRows.push({
      id: 'membership-office-id',
      user_id: officeUser.id,
      username: officeUser.username,
      role_id: 'manager',
      role_name: '專案經理',
      name_zh: officeUser.name_zh,
      company_id: 'company-1',
      company_name: '示範公司',
      is_active: true,
      is_effectively_active: true,
      is_deleted: false,
    })
  }
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (method === 'GET' && /\/projects\/[^/]+\/companies$/.test(url)) {
        return Response.json({ items: [], revision: 0 })
      }
      if (method === 'GET' && /\/companies\/candidates(?:\?|$)/.test(url)) {
        return Response.json({ items: [], next_cursor: null })
      }

      if (failWith && failWith.method === method && failWith.match.test(url)) {
        return Response.json(
          {
            error: {
              code: failWith.code,
              ...(failWith.fields ? { fields: failWith.fields } : {}),
            },
          },
          { status: failWith.status },
        )
      }
      const parsed = new URL(url, 'http://testserver')
      // 與後端相同：專案經理不能讀全域 /users、/roles、/projects（#481）。
      if (
        office &&
        method === 'GET' &&
        (/^\/api\/v1\/(users|roles|projects)$/.test(parsed.pathname) ||
          /^\/api\/v1\/projects\/[^/]+$/.test(parsed.pathname))
      ) {
        return Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        )
      }
      if (
        parsed.pathname === '/api/v1/projects/manager-candidates' &&
        method === 'GET'
      ) {
        // 與後端相同：專案經理候選人只含名冊欄位；操作者自己也在名單內。
        return Response.json({
          items: [
            {
              id: 'admin-id',
              username: 'admin.self',
              name_zh: '操作者',
              company_name: null,
            },
            ...[anna, bob].map((user) => ({
              id: user.id,
              username: user.username,
              name_zh: user.name_zh,
              company_name: null,
            })),
          ],
          next_cursor: null,
        })
      }
      if (parsed.pathname === '/api/v1/project-company-roles') {
        // 與後端相同：回應形狀取自共用契約 fixture（RG-M22）。
        return Response.json(roleContract.roles_response)
      }
      if (parsed.pathname === '/api/v1/users' && method === 'GET') {
        return Response.json({
          items: [anna, bob, inactive, externalUser, systemAdmin],
          next_cursor: null,
        })
      }
      if (parsed.pathname.endsWith('/inspection-items') && method === 'GET') {
        return Response.json({ items: [], next_cursor: null })
      }
      if (parsed.pathname.endsWith('/workflow-summary') && method === 'GET') {
        const summaryProject =
          projectRows.find(
            (row) => row.id === parsed.pathname.split('/')[4],
          ) ?? projectRows[0]
        // 形狀取自共用契約 fixture（sheets 資料層會在開發與測試檢查回應）。
        return Response.json({
          ...structuredClone(summaryContract),
          project: {
            // 契約要求 uuid；測試用的 project-1 這類 id 不是，沿用 fixture 的 id。
            id: summaryContract.project.id,
            project_code: summaryProject?.project_code ?? 'DEMO-001',
            name: summaryProject?.name ?? '示範工程',
            company_role: summaryProject?.company_role ?? 'contractor',
            lifecycle_state: summaryProject?.lifecycle_state ?? 'ACTIVE',
          },
          member_count: memberRows.length,
          task_counts_visible: true,
          // 公司編輯與生命週期旗標跟著權限碼走（fixture 的預設是 true）。
          can_update_companies: (viewerPermissions ?? []).includes(
            'project.update',
          ),
          can_manage_lifecycle: (viewerPermissions ?? []).includes(
            'project.manage_lifecycle',
          ),
          viewer_permission_codes:
            viewerPermissions ??
            (office
              ? ['project_member.manage', 'inspection_task.read']
              : ['project.read', 'inspection_task.read']),
        })
      }
      if (parsed.pathname === '/api/v1/projects' && method === 'GET') {
        const query = parsed.searchParams.get('q')?.toLowerCase() ?? ''
        const filtered = projectRows.filter((project) =>
          `${project.name} ${project.project_code}`
            .toLowerCase()
            .includes(query),
        )
        const start = Number(parsed.searchParams.get('cursor') ?? 0)
        const limit = Number(parsed.searchParams.get('limit') ?? 50)
        const items = filtered.slice(start, start + limit)
        return Response.json({
          items,
          next_cursor:
            start + limit < filtered.length ? String(start + limit) : null,
        })
      }
      if (url.endsWith('/projects') && method === 'POST') {
        const created = makeProject({
          id: `project-${projectRows.length + 1}`,
          ...(jsonBody(init) as Partial<Project>),
          warnings: projectRows.some(
            (row) => row.project_code === jsonBody(init).project_code,
          )
            ? [{ code: 'project_code.duplicate' }]
            : [],
        })
        projectRows.push(created)
        return Response.json(created, { status: 201 })
      }
      const projectMatch = /\/projects\/([^/?]+)$/.exec(url)
      if (projectMatch && method === 'GET') {
        return Response.json(
          projectRows.find((row) => row.id === projectMatch[1]),
        )
      }
      if (projectMatch && method === 'PATCH') {
        const row = projectRows.find((item) => item.id === projectMatch[1])
        // 原因只進稽核，不是專案上保存的欄位（DOM-R76）。
        const fields = jsonBody(init)
        // 與後端相同：改角色的請求只會帶契約規定的兩個欄位。
        if (fields.company_role !== undefined) {
          expect(Object.keys(fields)).toEqual(
            expect.arrayContaining(Object.keys(roleContract.patch_request)),
          )
        }
        delete fields.company_role_change_reason
        Object.assign(row ?? {}, fields)
        return Response.json(row)
      }
      if (url.endsWith('/members') && method === 'GET') {
        return Response.json(memberRows)
      }
      if (url.endsWith('/members') && method === 'POST') {
        const body = jsonBody(init)
        // 與後端相同：請求欄位固定，只接受一個固定角色（ADM-R20）。
        expect(Object.keys(body).sort()).toEqual(contract.add_request_keys)
        const user = [anna, bob].find((item) => item.id === body.user_id)
        const added: ProjectMember = {
          id: `member-${memberRows.length + 1}`,
          user_id: String(body.user_id),
          username: user?.username ?? '',
          role_id: String(body.role_id),
          role_name: nameOf(String(body.role_id)),
          name_zh: user?.name_zh ?? null,
          company_id: null,
          company_name: null,
          is_active: true,
          is_effectively_active: true,
          is_deleted: false,
        }
        memberRows.push(added)
        const { id, user_id, username, role_id, role_name } = added
        return Response.json(
          { id, user_id, username, role_id, role_name },
          { status: 201 },
        )
      }
      const rolesMatch = /\/members\/([^/]+)\/roles$/.exec(url)
      if (rolesMatch && method === 'PUT') {
        const body = jsonBody(init)
        expect(Object.keys(body).sort()).toEqual(
          contract.set_roles_request_keys,
        )
        const row = memberRows.find((item) => item.user_id === rolesMatch[1])
        if (row) {
          row.role_id = String(body.role_id)
          row.role_name = nameOf(row.role_id)
        }
        return Response.json(row)
      }
      const removeMatch = /\/members\/([^/]+)$/.exec(url)
      if (removeMatch && method === 'DELETE') {
        const index = memberRows.findIndex(
          (item) => item.user_id === removeMatch[1],
        )
        memberRows.splice(index, 1)
        return new Response(null, { status: 204 })
      }
      if (/\/projects\/[^/]+\/member-candidates$/.test(parsed.pathname)) {
        // 與後端相同：q 必填且至少 2 字，否則 422（ADM-R34）。
        if ((parsed.searchParams.get('q') ?? '').trim().length < 2) {
          return Response.json(
            { error: { code: 'request.validation_failed' } },
            { status: 422 },
          )
        }
        // 與後端相同：啟用、非系統帳號、尚未加入（欄位見契約檔）。
        const joined = new Set(memberRows.map((row) => row.user_id))
        const items =
          candidates ??
          [systemAdmin, anna, bob, inactive]
            .filter(
              (user) =>
                user.is_active && !user.is_system && !joined.has(user.id),
            )
            .map((user) => ({
              id: user.id,
              username: user.username,
              name_zh: user.name_zh,
              company_name: null,
            }))
        return Response.json({ items, next_cursor: candidatesNextCursor })
      }
      if (/\/projects\/[^/]+\/assignable-roles$/.test(parsed.pathname)) {
        const cursor = parsed.searchParams.get('cursor')
        const index = cursor ? Number(cursor) : 0
        return Response.json({
          items: rolePages[index].map(
            ({ id, name, role_key, description }) => ({
              id,
              name,
              role_key,
              description,
            }),
          ),
          next_cursor: index + 1 < rolePages.length ? String(index + 1) : null,
        })
      }
      return Response.json({}, { status: 404 })
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function calls(
  fetchMock: ReturnType<typeof projectFetch>,
  method: string,
  pattern: RegExp,
) {
  return fetchMock.mock.calls.filter(
    ([url, init]) =>
      (init?.method ?? 'GET') === method && pattern.test(String(url)),
  )
}

function fillProjectForm() {
  if (!screen.queryByLabelText(/專案代號/)) {
    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
  }
  fireEvent.change(screen.getByLabelText(/專案代號/), {
    target: { value: 'DEMO-002' },
  })
  fireEvent.change(screen.getByLabelText(/工程名稱/), {
    target: { value: '第二示範工程' },
  })
  fireEvent.change(screen.getByLabelText(/業主／委託單位/), {
    target: { value: '示範業主' },
  })
  fireEvent.change(screen.getByLabelText(/整體工程地點/), {
    target: { value: '第二示範工地' },
  })
}

async function openProjectEdit() {
  const [link] = await screen.findAllByRole('link', {
    name: /修改專案/,
  })
  fireEvent.click(link)
  await screen.findByRole('heading', { name: /修改專案/ })
  await screen.findByRole('button', { name: '儲存專案' })
}

async function waitForNewProjectSubmit() {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '新增專案' })).toBeEnabled(),
  )
}

const restoreScrollMocks: Array<() => void> = []

afterEach(() => {
  restoreScrollMocks.splice(0).forEach((restore) => restore())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mockScrollIntoView() {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  )
  const scrollIntoView = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    if (descriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        descriptor,
      )
    } else {
      delete (HTMLElement.prototype as { scrollIntoView?: () => void })
        .scrollIntoView
    }
  }
  restoreScrollMocks.push(restore)
  return {
    restore,
    scrollIntoView,
  }
}

const sharedProjectFormCases = [
  {
    name: '專案管理搜尋',
    method: 'GET',
    match: /\/projects\?/,
    button: '搜尋',
    field: '搜尋專案',
    prepare: () => {},
  },
  {
    name: '專案管理新增或編輯',
    method: 'POST',
    match: /\/projects$/,
    button: '新增專案',
    field: '專案代號',
    prepare: fillProjectForm,
  },
] as const

describe.each(sharedProjectFormCases)('$name 共用表單', (formCase) => {
  async function setup() {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    formCase.prepare()
    const button = screen.getByRole('button', { name: formCase.button })
    if (formCase.method === 'POST') {
      await waitForNewProjectSubmit()
    }
    const form = formOf(button)
    const field = within(form).getByLabelText(new RegExp(formCase.field))
    let failing = false
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (
        failing &&
        (init?.method ?? 'GET') === formCase.method &&
        formCase.match.test(String(input))
      ) {
        return Response.json(
          { error: { code: 'server.error' } },
          { status: 500 },
        )
      }
      return original(input, init)
    })
    return {
      fetchMock,
      button,
      field,
      form,
      setFailing: (value: boolean) => {
        failing = value
      },
    }
  }

  it('pending 期間只送一次並停用按鈕', async () => {
    const test = await setup()
    const before = calls(
      test.fetchMock,
      formCase.method,
      formCase.match,
    ).length
    const gate = holdRequests(test.fetchMock, formCase.method, formCase.match)

    fireEvent.click(test.button)
    fireEvent.submit(test.form)

    expect(test.button).toBeDisabled()
    expect(
      calls(test.fetchMock, formCase.method, formCase.match),
    ).toHaveLength(before + 1)
    gate.resolve()
    if (formCase.method === 'GET') {
      await waitFor(() => expect(test.button).toBeEnabled())
    } else {
      await screen.findByRole('heading', {
        name: 'DEMO-002｜第二示範工程',
      })
    }
  })

  it('IME Enter 不送出真實 API', async () => {
    const test = await setup()
    const before = calls(
      test.fetchMock,
      formCase.method,
      formCase.match,
    ).length
    expectImeEnterIgnored(test.field)
    expect(
      calls(test.fetchMock, formCase.method, formCase.match),
    ).toHaveLength(before)
  })

  it('API 失敗後可以再次送出', async () => {
    const test = await setup()
    const before = calls(
      test.fetchMock,
      formCase.method,
      formCase.match,
    ).length
    test.setFailing(true)
    fireEvent.click(test.button)
    await screen.findByRole('alert')
    expect(
      calls(test.fetchMock, formCase.method, formCase.match),
    ).toHaveLength(before + 1)
    test.setFailing(false)
    fireEvent.click(test.button)
    if (formCase.method === 'GET') {
      await waitFor(() =>
        expect(
          calls(test.fetchMock, formCase.method, formCase.match),
        ).toHaveLength(before + 2),
      )
    } else {
      await screen.findByRole('heading', {
        name: 'DEMO-002｜第二示範工程',
      })
      expect(
        calls(test.fetchMock, formCase.method, formCase.match),
      ).toHaveLength(before + 2)
    }
  })
})

// 確認與取消固定排成 [取消][確認]；只有最終確認用 btn-danger（#500）。
function expectCancelThenDanger(scope: HTMLElement, labels: [string, string]) {
  const buttons = within(scope).getAllByRole('button')
  expect(buttons.map((button) => button.textContent)).toEqual(labels)
  expect(buttons[0]).not.toHaveClass('btn-danger')
  expect(buttons[1]).toHaveClass('btn-danger')
}

describe('admin projects page', () => {
  it('opens create and edit on their separate routes', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    expect(await screen.findByText('本公司角色：承攬施工方')).toBeVisible()
    const card = screen
      .getByRole('heading', { name: '示範工程' })
      .closest('tr') as HTMLElement
    expect(card.querySelector('.data-table-actions')).not.toBeNull()
    expect(
      within(card).getAllByRole('link', { name: /修改專案/ }),
    ).toHaveLength(1)
    expect(within(card).getAllByRole('link')).toHaveLength(2)

    expect(screen.queryByLabelText(/專案代號/)).not.toBeInTheDocument()
    const createLink = screen.getByRole('link', { name: '新增專案' })
    expect(createLink).toHaveClass('btn', 'btn-primary')
    fireEvent.click(createLink)
    expect(screen.getByRole('heading', { name: '新增專案' })).toBeVisible()
    expect(screen.getByLabelText(/專案代號/)).toHaveValue('')

    fireEvent.click(screen.getByRole('link', { name: '返回專案管理' }))
    await openProjectEdit()
    expect(screen.getByRole('heading', { name: '修改專案' })).toBeVisible()
    expect(screen.getByRole('link', { name: '概況' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByLabelText(/專案代號/)).toHaveValue('DEMO-001')
    expect(screen.queryByRole('heading', { name: '新增專案' })).toBeNull()
    expect(screen.queryByLabelText('搜尋專案')).toBeNull()
    expect(screen.queryByRole('link', { name: '新增專案' })).toBeNull()
    expect(screen.queryByRole('region', { name: '專案工作台' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText(/專案代號/)).not.toBeInTheDocument()
  })

  it('取消管理清單的新增流程後保留原搜尋條件', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'DEMO-001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await waitFor(() =>
      expect(screen.getByLabelText('搜尋專案')).toHaveValue('DEMO-001'),
    )

    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
    expect(
      await screen.findByRole('heading', { name: '新增專案' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    await waitFor(() =>
      expect(screen.getByLabelText('搜尋專案')).toHaveValue('DEMO-001'),
    )
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      /^\/projects\/manage$/,
    )
    expect(
      JSON.parse(screen.getByTestId('member-state').textContent ?? 'null'),
    ).toEqual({ projectQuery: 'DEMO-001' })
    expect(
      calls(fetchMock, 'GET', /\/projects\?[^ ]*q=DEMO-001/),
    ).toHaveLength(2)
  })

  it('新增完成後從概況返回管理清單仍保留原搜尋條件', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'DEMO-001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await screen.findByRole('link', { name: '修改專案「示範工程」' })
    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
    await screen.findByRole('heading', { name: '新增專案' })
    fillProjectForm()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))
    await screen.findByRole('heading', { name: '概況' })

    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )

    await waitFor(() =>
      expect(screen.getByLabelText('搜尋專案')).toHaveValue('DEMO-001'),
    )
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      /^\/projects\/manage$/,
    )
    expect(
      JSON.parse(screen.getByTestId('member-state').textContent ?? 'null'),
    ).toEqual({ projectQuery: 'DEMO-001' })
    await screen.findByRole('link', { name: '修改專案「示範工程」' })
    expect(screen.queryByText('第二示範工程')).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /修改專案「/ })).toHaveLength(1)
    expect(
      calls(fetchMock, 'GET', /\/projects\?[^ ]*q=DEMO-001/),
    ).toHaveLength(2)
  })

  it('管理清單篩選後開啟既有專案，切分頁再沿麵包屑返回', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
      viewerPermissions: [
        'project.read',
        'project_member.manage',
        'inspection_task.read',
      ],
    })
    renderAt('/projects/manage')
    await screen.findAllByText('示範工程')
    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'DEMO-001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await screen.findByRole('link', { name: '開啟專案' })
    expect(screen.queryByText('第二示範工程')).toBeNull()

    fireEvent.click(screen.getByRole('link', { name: '開啟專案' }))
    await screen.findByRole('heading', { name: '概況' })
    expect(screen.getByTestId('member-state')).toHaveTextContent(
      JSON.stringify({
        returnTo: '/projects/manage',
        returnQuery: 'DEMO-001',
      }),
    )
    fireEvent.click(await screen.findByRole('link', { name: '成員' }))
    await screen.findByRole('heading', { name: '成員' })
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )

    await waitFor(() =>
      expect(screen.getByLabelText('搜尋專案')).toHaveValue('DEMO-001'),
    )
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      /^\/projects\/manage$/,
    )
    expect(
      JSON.parse(screen.getByTestId('member-state').textContent ?? 'null'),
    ).toEqual({ projectQuery: 'DEMO-001' })
    expect(screen.queryByText('第二示範工程')).toBeNull()
    expect(
      calls(fetchMock, 'GET', /\/projects\?[^ ]*q=DEMO-001/),
    ).toHaveLength(2)
  })

  it('resets edit state when browser history changes the project ID', async () => {
    const confirmPop = vi.fn(() => true)
    vi.stubGlobal('confirm', confirmPop)
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: 'validation.failed',
        status: 422,
        fields: [{ path: '/name', code: 'field.too_long' }],
      },
    })
    renderAt('/projects/project-1/edit', adminUser, {
      entries: ['/projects/project-1/edit', '/projects/project-2/edit'],
      index: 0,
    })
    await screen.findByRole('heading', { name: '修改專案' })
    const firstName = await screen.findByLabelText(/工程名稱/)
    fireEvent.change(firstName, { target: { value: '第一筆錯誤草稿' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await screen.findByRole('alert', { name: '請修正以下問題' })
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '成員頁下一頁' }))
    expect(confirmPop).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        '/projects/project-2/edit',
      ),
    )
    expect(await screen.findByLabelText(/工程名稱/)).toHaveValue(
      '第二示範工程',
    )
    expect(screen.queryByRole('alert', { name: '請修正以下問題' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    expect(await screen.findByLabelText(/工程名稱/)).toHaveValue('示範工程')
    expect(screen.queryByLabelText(/第一筆錯誤草稿/)).toBeNull()

    fireEvent.change(await screen.findByLabelText(/本公司在這個案子的角色/), {
      target: { value: 'supervisor' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    expect(screen.getByRole('group', { name: '修改本公司角色' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '成員頁下一頁' }))
    expect(confirmPop).toHaveBeenCalledTimes(2)
    await waitFor(() =>
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        '/projects/project-2/edit',
      ),
    )
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    expect(await screen.findByLabelText(/本公司在這個案子的角色/)).toHaveValue(
      'contractor',
    )
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()
  })

  it('cancels a new project form through the list transition', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))

    expect(screen.getByRole('heading', { name: '新增專案' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(screen.queryByRole('heading', { name: '新增專案' })).toBeNull()
    expect(
      screen.queryByRole('region', { name: '有尚未儲存的變更' }),
    ).toBeNull()
  })

  it('keeps or discards a dirty edit when cancelling to the list', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '未儲存的名稱' },
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    let prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('未儲存的名稱')

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    expect(screen.queryByLabelText(/工程名稱/)).not.toBeInTheDocument()

    await openProjectEdit()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('示範工程')
  })

  it('shows refreshed project data after cancelling an unchanged edit', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText(/工程名稱/)).not.toBeInTheDocument()

    await fetchMock('/api/v1/projects/project-1', {
      method: 'PATCH',
      body: JSON.stringify({ name: '伺服器更新後的名稱' }),
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await screen.findAllByText('伺服器更新後的名稱')

    await openProjectEdit()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('伺服器更新後的名稱')
  })

  it('keeps direct management without duplicate navigation', async () => {
    projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          warnings: [{ code: 'project_code.duplicate' }],
        }),
      ],
    })
    renderAt('/projects/manage')

    expect(
      await screen.findByRole('heading', { level: 1, name: '專案' }),
    ).toBeVisible()
    expect(await screen.findAllByText('示範工程')).toHaveLength(2)
    expect(screen.getByRole('table', { name: '專案工作台' })).toBeVisible()
    // 未提供的預定完工日不顯示，避免用破折號佔據資料列。
    expect(screen.getAllByText('業主：示範業主')).toHaveLength(2)
    expect(screen.getAllByText('預定開工：2026/10/1')).toHaveLength(2)
    expect(screen.queryByText('預定完工：—')).not.toBeInTheDocument()
    expect(screen.getByText('（代號重複）')).toBeVisible()
    expect(
      screen.getByRole('heading', {
        name: '專案工作台',
      }),
    ).toBeVisible()
    expect(screen.queryByRole('link', { name: '套用範本' })).toBeNull()
    expect(screen.queryByRole('link', { name: '成員' })).toBeNull()
    expect(
      screen.getAllByRole('link', { name: '開啟專案' })[0],
    ).toHaveAttribute('href', '/projects/project-1')
    // 每張卡片各提供一次開啟與套用範本連結；搜尋 submit 是次要按鈕。
    expect(screen.queryByText('查看專案')).toBeNull()
    expect(screen.queryByText('進入專案')).toBeNull()
    expect(screen.getAllByRole('link', { name: '開啟專案' })).toHaveLength(2)
    const card = screen
      .getAllByRole('link', { name: '開啟專案' })[0]
      .closest('tr') as HTMLElement
    const cardLinks = within(card).getAllByRole('link')
    expect(cardLinks[0]).toHaveAccessibleName('修改專案「示範工程」')
    // #1195：修改專案與開啟專案都是次要（外框）按鈕，不再是文字連結。
    expect(cardLinks[0]).toHaveClass('btn', 'btn-secondary')
    expect(cardLinks[1]).toHaveClass('btn', 'btn-secondary')
    expect(cardLinks[0]).not.toHaveClass('btn-text')
    expect(cardLinks[0]).not.toHaveClass('btn-primary')
    expect(cardLinks[1]).toHaveAccessibleName('開啟專案')
    expect(cardLinks[1]).not.toHaveClass('btn-primary')
    expect(screen.getByRole('button', { name: '搜尋' })).not.toHaveClass(
      'btn-primary',
    )
    expect(screen.getByRole('link', { name: '新增專案' })).toHaveClass(
      'btn-primary',
    )
  })

  it('opens the project home with section navigation', async () => {
    projectFetch()
    renderAt('/projects/project-1')

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    expect(screen.getByRole('heading', { name: '概況' })).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'DEMO-001｜示範工程' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查驗單' })).toHaveAttribute(
      'href',
      '/projects/project-1/sheets',
    )
  })

  it('searches projects and loads the next cursor page', async () => {
    const projects = Array.from({ length: 51 }, (_, index) =>
      makeProject({
        id: `project-${index}`,
        project_code: `DEMO-${String(index).padStart(3, '0')}`,
        name: index === 50 ? '目標工程' : `示範工程${index}`,
      }),
    )
    projectFetch({ projects })
    renderAt('/projects')

    // 卡片很多時 getByRole 在高負載下過慢，本檔兩個分頁測試改用
    // 文字加標籤查詢，避免超過 5 秒測試逾時（#744）。
    await screen.findAllByText('示範工程0')
    expect(
      screen.getByText('示範工程0', { selector: 'h3' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('目標工程')).not.toBeInTheDocument()
    // 每個測試只在第一次保留 getByRole，驗證按鈕的無障礙名稱。
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findAllByText('目標工程')
    expect(
      screen.getByText('目標工程', { selector: 'h3' }),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'demo-050' },
    })
    fireEvent.click(screen.getByText('搜尋', { selector: 'button' }))
    await screen.findAllByText('目標工程')
    expect(
      screen.getByText('目標工程', { selector: 'h3' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('示範工程0')).not.toBeInTheDocument()
  })

  it('renders the API member count, including zero, after cursor paging', async () => {
    const projects = Array.from({ length: 51 }, (_, index) => ({
      ...makeProject({
        id: `count-project-${index}`,
        project_code: `COUNT-${String(index).padStart(3, '0')}`,
        name: index === 50 ? '第二頁工程' : `計數工程${index}`,
      }),
      member_count: index === 0 ? 0 : index === 50 ? 7 : 2,
    }))
    const fetchMock = projectFetch({ projects })
    renderAt('/projects')

    await screen.findByText('計數工程0', { selector: 'h3' })
    const firstCard = screen
      .getByText('計數工程0', { selector: 'h3' })
      .closest('tr')
    expect(firstCard).not.toBeNull()
    expect(within(firstCard!).getByText('啟用成員 0 人')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    const secondPageHeading = await screen.findByText('第二頁工程', {
      selector: 'h3',
    })
    const secondPageCard = secondPageHeading.closest('tr')
    expect(secondPageCard).not.toBeNull()
    expect(within(secondPageCard!).getByText('啟用成員 7 人')).toBeVisible()
    expect(calls(fetchMock, 'GET', /\/projects\?[^ ]*cursor=50/)).toHaveLength(
      1,
    )
  })

  it('filters archived projects and marks the selected filter', async () => {
    projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          name: '已封存示範工程',
          lifecycle_state: 'ARCHIVED',
        }),
      ],
    })
    renderAt('/projects/manage')

    const filter = await screen.findByRole('checkbox', {
      name: '顯示已封存專案',
    })
    expect(filter).not.toBeChecked()
    expect(
      screen.queryByRole('heading', { name: '已封存示範工程' }),
    ).not.toBeInTheDocument()
    expect(filter.closest('label')).not.toHaveClass('is-selected')

    fireEvent.click(filter)

    expect(filter).toBeChecked()
    expect(filter.closest('label')).toHaveClass('is-selected')
    expect(
      screen.getByRole('heading', { name: '已封存示範工程' }),
    ).toBeVisible()
  })

  it('shows planned completion on the card and hides empty lines', async () => {
    projectFetch({
      projects: [
        makeProject({
          planned_start_date: null,
          planned_completion_date: '2027-04-01',
        }),
        makeProject({
          id: 'project-2',
          name: '無日期工程',
          client_name: '',
          planned_start_date: null,
          planned_completion_date: null,
        }),
      ],
    })
    renderAt('/projects')
    await screen.findByRole('heading', { name: '無日期工程' })

    const cards = document.querySelectorAll('.project-list-table tbody tr')
    const withDates = within(cards[0] as HTMLElement)
    expect(withDates.getByText('預定完工：2027/4/1')).toBeVisible()
    expect(withDates.queryByText('預定開工：—')).not.toBeInTheDocument()
    const bare = within(cards[1] as HTMLElement)
    expect(bare.queryByText(/業主：/)).not.toBeInTheDocument()
    expect(bare.queryByText(/預定開工：|預定完工：/)).not.toBeInTheDocument()
  })

  it('keeps the empty state hidden while searching and clearing', async () => {
    const fetchMock = projectFetch()
    const originalFetch = fetchMock.getMockImplementation()
    const searchGate = deferred<Response>()
    const clearGate = deferred<Response>()
    let holdClear = false
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://testserver')
      if (
        url.pathname === '/api/v1/projects' &&
        url.searchParams.get('q') === 'missing'
      ) {
        return searchGate.promise
      }
      if (
        holdClear &&
        url.pathname === '/api/v1/projects' &&
        url.searchParams.get('q') === '' &&
        url.searchParams.get('limit') === '50'
      ) {
        return clearGate.promise
      }
      return originalFetch!(input, init)
    })
    renderAt('/projects')
    await screen.findByRole('heading', { name: '示範工程' })

    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'missing' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    expect(screen.queryByText('目前沒有專案。')).not.toBeInTheDocument()
    holdClear = true
    searchGate.resolve(Response.json({ items: [], next_cursor: null }))
    await screen.findByRole('button', { name: '清除搜尋' })

    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }))
    expect(screen.queryByText('目前沒有專案。')).not.toBeInTheDocument()
    clearGate.resolve(
      Response.json({ items: [makeProject()], next_cursor: null }),
    )
    expect(
      await screen.findByRole('heading', { name: '示範工程' }),
    ).toBeVisible()
  })

  it('creates a project with optional dates left empty', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fillProjectForm()
    fireEvent.change(screen.getByLabelText('預定完工日'), {
      target: { value: '2027-04-01' },
    })
    await waitForNewProjectSubmit()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))

    expect(
      await screen.findByRole('heading', { name: 'DEMO-002｜第二示範工程' }),
    ).toBeVisible()
    const [, init] = calls(fetchMock, 'POST', /\/projects$/)[0]
    expect(JSON.parse(String(init?.body))).toEqual({
      manager_user_id: 'admin-id',
      company_role: 'contractor',
      project_code: 'DEMO-002',
      name: '第二示範工程',
      client_name: '示範業主',
      site_location: '第二示範工地',
      planned_start_date: null,
      planned_completion_date: '2027-04-01',
    })
  })

  it('associates project field errors with labels and summary links', async () => {
    projectFetch({
      failWith: {
        match: /\/projects$/,
        method: 'POST',
        code: 'request.invalid',
        status: 422,
        fields: [{ path: '/project_code', code: 'field.required' }],
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fillProjectForm()
    await waitForNewProjectSubmit()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))

    const codeField = await screen.findByLabelText(/專案代號/)
    expect(codeField).toHaveAttribute('aria-invalid', 'true')
    expect(codeField).toHaveAttribute('aria-describedby', 'project-code-error')
    expect(screen.getByText('請填寫此欄位。', { selector: 'p' })).toBeVisible()
    expect(
      screen.getByRole('link', { name: /專案代號：請填寫此欄位/ }),
    ).toHaveAttribute('href', '#project-code')
  })

  it('shows project submit failures above the submit button and focuses them', async () => {
    projectFetch({
      failWith: {
        match: /\/projects$/,
        method: 'POST',
        code: 'server.error',
        status: 500,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fillProjectForm()
    await waitForNewProjectSubmit()
    const form = (await screen.findByLabelText(/工程名稱/)).closest(
      'form',
    ) as HTMLFormElement
    fireEvent.click(within(form).getByRole('button', { name: '新增專案' }))

    const alert = await within(form).findByRole('alert')
    expect(alert).toHaveTextContent('伺服器暫時無法處理，請稍後再試。')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(
      alert.compareDocumentPosition(
        within(form).getByRole('button', { name: '新增專案' }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('新增逾時後保留輸入並鎖住重送', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/new')
    const form = (await screen.findByLabelText(/工程名稱/)).closest(
      'form',
    ) as HTMLFormElement
    fillProjectForm()
    await waitForNewProjectSubmit()
    const original = fetchMock.getMockImplementation()
    fetchMock.mockImplementation((input, init) => {
      if (init?.method === 'POST' && /\/projects$/.test(String(input)))
        return new Promise<Response>(() => undefined)
      return original!(input, init)
    })
    vi.useFakeTimers()
    fireEvent.click(within(form).getByRole('button', { name: '新增專案' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()
    expect(screen.getByRole('alert')).toHaveTextContent('新增結果還不確定')
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('第二示範工程')
    expect(
      within(form).getByRole('button', { name: '新增專案' }),
    ).toBeDisabled()
    fireEvent.submit(form)
    expect(calls(fetchMock, 'POST', /\/projects$/)).toHaveLength(1)
  })

  it('warns about a duplicate project code but still saves', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fillProjectForm()
    fireEvent.change(screen.getByLabelText(/專案代號/), {
      target: { value: 'DEMO-001' },
    })
    await waitForNewProjectSubmit()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))

    expect(
      await screen.findByRole('heading', { name: 'DEMO-001｜第二示範工程' }),
    ).toBeVisible()
    const warning = screen.getByText(
      '警告：專案代號「DEMO-001」與其他專案重複，仍已儲存。',
    )
    expect(warning.closest('[role="status"]')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '關閉警告' }))
    expect(warning).not.toBeInTheDocument()
  })

  it('edits a project by sending only changed fields', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    expect(screen.getByLabelText(/專案代號/)).toHaveValue('DEMO-001')
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '改名後的工程' },
    })
    fireEvent.change(screen.getByLabelText('預定開工日'), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    await screen.findAllByText('改名後的工程')
    expect(
      await screen.findByRole('heading', { name: /改名後的工程/ }),
    ).toBeInTheDocument()
    const [, init] = calls(fetchMock, 'PATCH', /\/projects\/project-1$/)[0]
    expect(JSON.parse(String(init?.body))).toEqual({
      name: '改名後的工程',
      planned_start_date: null,
    })
    expect(screen.getByRole('link', { name: '新增專案' })).toBeVisible()
  })

  // ADM-AC39：角色欄在最上面、預設承攬施工方、選項取自後端登記表，
  // 兩次送出的請求本體都明確帶 company_role。
  it('puts the company role first and always sends the chosen value', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/new')
    const form = (await screen.findByLabelText(/工程名稱/)).closest(
      'form',
    ) as HTMLFormElement
    const role = await within(form).findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    expect((form.querySelector('label') as HTMLElement).textContent).toContain(
      '本公司在這個案子的角色',
    )
    expect(role).toHaveValue('contractor')
    expect(
      within(role as HTMLElement)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['承攬施工方（一級自主檢查）', '監造方（二級抽查（驗））'])
    expect(
      within(form).getByText(
        '選您公司在這個工地的身分，會決定報表種類。' +
          '同一工地要用另一種身分，請另開專案。',
      ),
    ).toBeVisible()

    fillProjectForm()
    await waitForNewProjectSubmit()
    fireEvent.click(within(form).getByRole('button', { name: '新增專案' }))
    await screen.findByRole('heading', { name: 'DEMO-002｜第二示範工程' })
    const first = calls(fetchMock, 'POST', /\/projects$/)[0][1]
    expect(JSON.parse(String(first?.body)).company_role).toBe('contractor')
  })

  it('sends supervisor when the second role is chosen', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fillProjectForm()
    await waitForNewProjectSubmit()
    fireEvent.click(
      within(
        (await screen.findByLabelText(/工程名稱/)).closest(
          'form',
        ) as HTMLFormElement,
      ).getByRole('button', { name: '新增專案' }),
    )

    await screen.findByRole('heading', { name: 'DEMO-002｜第二示範工程' })
    const body = JSON.parse(
      String(calls(fetchMock, 'POST', /\/projects$/)[0][1]?.body),
    )
    expect(body.company_role).toBe('supervisor')
  })

  it('blocks creating a project when the role options cannot load', async () => {
    const fetchMock = projectFetch()
    const fetchImplementation = fetchMock.getMockImplementation()
    let failFirstRoleLoad = true
    fetchMock.mockImplementation(async (input, init) => {
      if (
        failFirstRoleLoad &&
        (init?.method ?? 'GET') === 'GET' &&
        /\/project-company-roles$/.test(String(input))
      ) {
        failFirstRoleLoad = false
        return Response.json(
          { error: { code: 'server.error' } },
          { status: 500 },
        )
      }
      return fetchImplementation!(input, init)
    })
    renderAt('/projects/new')

    expect(await screen.findByText(/無法載入選項/)).toBeVisible()
    const form = (await screen.findByLabelText(/工程名稱/)).closest(
      'form',
    ) as HTMLFormElement
    expect(
      within(form).getByRole('button', { name: '新增專案' }),
    ).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重新載入選項' }))
    await waitFor(() =>
      expect(
        within(form).getByRole('button', { name: '新增專案' }),
      ).toBeEnabled(),
    )
    expect(calls(fetchMock, 'GET', /\/project-company-roles$/)).toHaveLength(2)
    expect(calls(fetchMock, 'POST', /\/projects$/)).toHaveLength(0)
  })

  // ADM-AC41：改角色先跳一般主色的確認框並要求原因；取消不送請求，
  // 缺原因在欄旁顯示錯誤並擋下。
  it('confirms a company role change with a required reason', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    expect(role).toHaveValue('contractor')
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    const saveButton = screen.getByRole('button', { name: '儲存專案' })
    const confirmButton = within(box).getByRole('button', {
      name: '確認修改角色',
    })
    const pagePrimaryButtons = within(screen.getByRole('main'))
      .getAllByRole('button')
      .filter((button) => button.classList.contains('btn-primary'))

    expect(box).toHaveTextContent('之後新增的查驗單改為新的檢查層級')
    expect(box).toHaveTextContent('既有查驗單與已產生的報告維持原樣')
    expect(box).toHaveTextContent('由「承攬施工方」改為「監造方」')
    expect(saveButton).toBeDisabled()
    expect(saveButton).not.toHaveClass('btn-primary')
    expect(confirmButton).toHaveClass('btn-primary')
    expect(pagePrimaryButtons).toEqual([confirmButton])
    expect(
      within(box)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['取消', '確認修改角色'])
    await waitFor(() =>
      expect(within(box).getByRole('button', { name: '取消' })).toHaveFocus(),
    )

    // 取消：不送請求，焦點回到角色欄。
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()
    expect(calls(fetchMock, 'PATCH', /\/projects\//)).toHaveLength(0)
    expect(saveButton).toBeEnabled()
    expect(saveButton).toHaveClass('btn-primary')
    expect(
      within(screen.getByRole('main'))
        .getAllByRole('button')
        .filter((button) => button.classList.contains('btn-primary')),
    ).toEqual([saveButton])
    expect(role).toHaveFocus()

    // 再開一次，不填原因：錯誤在欄旁、焦點在原因欄、不送請求。
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const again = await screen.findByRole('group', { name: '修改本公司角色' })
    const reason = within(again).getByLabelText(/變更原因/)
    // 空字串：不能被瀏覽器原生必填提示攔下，自訂錯誤與焦點仍要出現。
    expect(reason).toHaveValue('')
    fireEvent.click(
      within(again).getByRole('button', { name: '確認修改角色' }),
    )
    expect(await within(again).findByText('請填寫變更原因。')).toBeVisible()
    await waitFor(() => expect(reason).toHaveFocus())
    expect(reason).toHaveAttribute('aria-invalid', 'true')
    expect(calls(fetchMock, 'PATCH', /\/projects\//)).toHaveLength(0)

    // 全空白：同樣擋下。
    fireEvent.change(reason, { target: { value: '   ' } })
    expect(reason).not.toHaveAttribute('aria-invalid')
    fireEvent.click(
      within(again).getByRole('button', { name: '確認修改角色' }),
    )
    expect(await within(again).findByText('請填寫變更原因。')).toBeVisible()
    await waitFor(() => expect(reason).toHaveFocus())
    expect(reason).toHaveAttribute('aria-invalid', 'true')
    expect(calls(fetchMock, 'PATCH', /\/projects\//)).toHaveLength(0)

    // 填原因後送出 company_role 與 company_role_change_reason。
    fireEvent.change(reason, { target: { value: '  合約改為監造  ' } })
    fireEvent.click(
      within(again).getByRole('button', { name: '確認修改角色' }),
    )
    expect(await screen.findByText('專案「示範工程」已儲存。')).toBeVisible()
    const [, init] = calls(fetchMock, 'PATCH', /\/projects\/project-1$/)[0]
    expect(JSON.parse(String(init?.body))).toEqual({
      company_role: 'supervisor',
      company_role_change_reason: '合約改為監造',
    })
  })

  it('rejects a reason longer than 256 characters before sending', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    fireEvent.change(within(box).getByLabelText(/變更原因/), {
      target: { value: '字'.repeat(257) },
    })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))

    expect(
      await within(box).findByText('變更原因最多 256 個字元。'),
    ).toBeVisible()
    expect(calls(fetchMock, 'PATCH', /\/projects\//)).toHaveLength(0)
  })

  it('shows the dedicated reason error beside the reason field', async () => {
    projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: roleContract.reason_required_error.code,
        status: roleContract.reason_required_error.status,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    const reason = within(box).getByLabelText(/變更原因/)
    fireEvent.change(reason, { target: { value: '合約改為監造' } })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))

    expect(
      await within(box).findByText('改本公司角色必須填寫變更原因。'),
    ).toBeVisible()
    await waitFor(() => expect(reason).toHaveFocus())
    expect(reason).toHaveValue('合約改為監造')
    expect(reason).toHaveAttribute('aria-invalid', 'true')
  })

  it('refocuses the reason field when the same error occurs twice', async () => {
    const fetchMock = projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: roleContract.reason_required_error.code,
        status: roleContract.reason_required_error.status,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    const reason = within(box).getByLabelText(/變更原因/)
    fireEvent.change(reason, { target: { value: '第一次原因' } })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))
    expect(
      await within(box).findByText('改本公司角色必須填寫變更原因。'),
    ).toBeVisible()
    await waitFor(() => expect(reason).toHaveFocus())

    fireEvent.change(reason, { target: { value: '第二次原因' } })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))
    await waitFor(() => expect(reason).toHaveFocus())
    expect(reason).toHaveValue('第二次原因')
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(2)
  })

  // ADM-R28：後端對過長原因回帶欄位指標的 422，訊息顯示在原因欄旁。
  it('shows a server field error on the reason field', async () => {
    projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: roleContract.reason_too_long_error.code,
        status: roleContract.reason_too_long_error.status,
        fields: roleContract.reason_too_long_error.fields,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    const reason = within(box).getByLabelText(/變更原因/)
    fireEvent.change(reason, { target: { value: '合約改為監造' } })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))

    expect(
      await within(box).findByText('變更原因最多 256 個字元。'),
    ).toBeVisible()
    await waitFor(() => expect(reason).toHaveFocus())
    expect(reason).toHaveValue('合約改為監造')
    expect(reason).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows a server field error on the role field and closes the box', async () => {
    projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: roleContract.invalid_role_error.code,
        status: roleContract.invalid_role_error.status,
        fields: roleContract.invalid_role_error.fields,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    fireEvent.change(within(box).getByLabelText(/變更原因/), {
      target: { value: '合約改為監造' },
    })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))

    expect(
      await screen.findByText('這個角色不能使用，請重新選擇。', {
        selector: '.form-pattern-field-error',
      }),
    ).toBeVisible()
    await waitFor(() => expect(role).toHaveFocus())
    expect(role).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()
  })

  // 改回原值時確認框要關掉；再改成別的值時不能帶著舊的開啟狀態直接跳出。
  it('closes the confirm box when the role is changed back', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await screen.findByRole('group', { name: '修改本公司角色' })

    fireEvent.change(role, { target: { value: 'contractor' } })
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()

    fireEvent.change(role, { target: { value: 'supervisor' } })
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()
    expect(calls(fetchMock, 'PATCH', /\/projects\//)).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    expect(
      await screen.findByRole('group', { name: '修改本公司角色' }),
    ).toBeVisible()
  })

  it('does not ask for a reason when the role is unchanged', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    await waitFor(() =>
      expect(screen.getByLabelText(/本公司在這個案子的角色/)).toBeEnabled(),
    )
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '只改名稱' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    await screen.findAllByText('只改名稱')
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()
    const [, init] = calls(fetchMock, 'PATCH', /\/projects\/project-1$/)[0]
    expect(JSON.parse(String(init?.body))).toEqual({ name: '只改名稱' })
  })

  // ADM-R15：A 的慢回應不能關閉後來開啟的 B，否則 B 草稿會殘留。
  it('keeps the next form open while an earlier save resolves', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    const gate = holdRequests(fetchMock, 'PATCH', /\/projects\/project-1$/)
    renderAt('/projects')
    await screen.findAllByText('第二示範工程')

    fireEvent.click(screen.getByRole('link', { name: '修改專案「示範工程」' }))
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '已儲存的工程' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)

    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )
    fireEvent.click(
      within(
        screen.getByRole('group', { name: '有尚未儲存的變更' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    fireEvent.click(
      await screen.findByRole('link', {
        name: '修改專案「第二示範工程」',
      }),
    )
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: 'B 的未儲存草稿' },
    })

    await act(async () => {
      gate.resolve()
      await gate.requestFinished
    })
    expect(screen.getByRole('heading', { name: '修改專案' })).toBeVisible()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('B 的未儲存草稿')
    // 先等相關公司載入完成，否則載入中的 status 會被當成舊儲存的通知。
    await waitFor(() =>
      expect(screen.queryByText('正在載入相關公司…')).toBeNull(),
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('does not show or focus an old save error in the next form', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: 'request.validation_failed',
        status: 422,
      },
    })
    const gate = holdRequests(fetchMock, 'PATCH', /\/projects\/project-1$/)
    renderAt('/projects')
    await screen.findAllByText('第二示範工程')

    fireEvent.click(screen.getByRole('link', { name: '修改專案「示範工程」' }))
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '無效的 A 修改' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )
    fireEvent.click(
      within(
        screen.getByRole('group', { name: '有尚未儲存的變更' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    fireEvent.click(
      await screen.findByRole('link', {
        name: '修改專案「第二示範工程」',
      }),
    )
    await screen.findByRole('heading', { name: '修改專案' })
    const nextName = screen.getByLabelText(/工程名稱/)
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '修改專案' })).toHaveFocus(),
    )
    nextName.focus()
    fireEvent.change(nextName, { target: { value: 'B 的草稿' } })

    await act(async () => {
      gate.resolve()
      await gate.requestFinished
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '儲存專案' })).toBeEnabled(),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(nextName).toHaveFocus()
    expect(nextName).toHaveValue('B 的草稿')
  })

  it('keeps a reopened draft after an older save resolves', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    const gate = holdRequests(fetchMock, 'PATCH', /\/projects\/project-1$/)
    renderAt('/projects')
    await screen.findAllByText('第二示範工程')

    fireEvent.click(screen.getByRole('link', { name: '修改專案「示範工程」' }))
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '舊 session 的名稱' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )
    fireEvent.click(
      within(
        screen.getByRole('group', { name: '有尚未儲存的變更' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    fireEvent.click(
      await screen.findByRole('link', {
        name: '修改專案「第二示範工程」',
      }),
    )
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(
      await screen.findByRole('link', {
        name: '修改專案「示範工程」',
      }),
    )
    await screen.findByRole('heading', { name: '修改專案' })
    const reopenedName = screen.getByLabelText(/工程名稱/)
    fireEvent.change(reopenedName, {
      target: { value: '新 session 的草稿' },
    })

    await act(async () => {
      gate.resolve()
      await gate.requestFinished
    })
    expect(screen.getByRole('heading', { name: '修改專案' })).toBeVisible()
    expect(reopenedName).toHaveValue('新 session 的草稿')
    // 先等相關公司載入完成，否則載入中的 status 會被當成舊儲存的通知。
    await waitFor(() =>
      expect(screen.queryByText('正在載入相關公司…')).toBeNull(),
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('locks the create route while saving and opens the created project', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    const gate = holdRequests(fetchMock, 'POST', /\/projects$/)
    renderAt('/projects')
    await screen.findAllByText('第二示範工程')

    fillProjectForm()
    await waitForNewProjectSubmit()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    await act(async () => {
      gate.resolve()
      await gate.requestFinished
    })
    expect(
      await screen.findByRole('heading', {
        name: 'DEMO-002｜第二示範工程',
      }),
    ).toBeVisible()
    expect(
      (await screen.findByText('已新增專案「第二示範工程」')).closest(
        '[role="status"]',
      ),
    ).toBeVisible()
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      '/projects/project-3',
    )
  })

  // ADM-R38：切換獨立路由後，焦點落在新頁標題。
  it('focuses destination headings after cancel, discard, and save', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
    await screen.findByRole('heading', { name: '新增專案' })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '專案' })).toHaveFocus(),
    )

    fireEvent.click(screen.getByRole('link', { name: '修改專案「示範工程」' }))
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '捨棄的名稱' },
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(
      within(
        screen.getByRole('group', { name: '有尚未儲存的變更' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '專案' })).toHaveFocus(),
    )

    fireEvent.click(
      await screen.findByRole('link', { name: '修改專案「示範工程」' }),
    )
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '改名後的工程' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '專案' })).toHaveFocus(),
    )
  })

  // ADM-R38：篩選後編輯再返回清單時，焦點落在清單標題。
  it('focuses the list heading when save filters the edited card out', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'DEMO-001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await screen.findByRole('link', {
      name: '修改專案「示範工程」',
    })
    expect(screen.queryByText('第二示範工程')).toBeNull()

    await openProjectEdit()
    expect(screen.queryByLabelText('搜尋專案')).toBeNull()
    fireEvent.change(screen.getByLabelText('專案代號'), {
      target: { value: 'DEMO-003' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    await waitFor(() =>
      expect(document.getElementById('project-card-project-1')).toBeNull(),
    )
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '專案' })).toHaveFocus(),
    )
    await waitFor(() =>
      expect(screen.getByLabelText('搜尋專案')).toHaveValue('DEMO-001'),
    )
    expect(screen.queryByText('第二示範工程')).toBeNull()
    expect(
      calls(fetchMock, 'GET', /\/projects\?[^ ]*q=DEMO-001/),
    ).toHaveLength(2)
  })

  it('preserves the project search when edit returns without saving', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: 'DEMO-001' },
    })
    fireEvent.click(screen.getByRole('button', { name: '搜尋' }))
    await screen.findByRole('link', { name: '修改專案「示範工程」' })

    async function expectFilteredList(stage: string) {
      await screen.findByRole('heading', { name: '專案' })
      await waitFor(() =>
        expect(screen.getByLabelText('搜尋專案'), stage).toHaveValue(
          'DEMO-001',
        ),
      )
      expect(screen.queryByText('第二示範工程')).toBeNull()
      await screen.findByRole('link', { name: '修改專案「示範工程」' })
    }

    await openProjectEdit()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await expectFilteredList('after cancel')

    await openProjectEdit()
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )
    await expectFilteredList('after breadcrumb')

    await openProjectEdit()
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await expectFilteredList('after unchanged save')

    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '捨棄的工程名稱' },
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    const prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    await expectFilteredList('after dirty discard')

    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(0)
  })

  it('opens the card edit entry with the existing unsaved guard and saves', async () => {
    const scroll = mockScrollIntoView()
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    const card = document.querySelector('.project-list-table tbody tr')!
    const edit = within(card as HTMLElement).getByRole('link', {
      name: '修改專案「示範工程」',
    })
    expect(edit).toHaveAttribute('href', '/projects/project-1/edit')
    fireEvent.click(edit)
    const heading = await screen.findByRole('heading', {
      name: '修改專案',
    })
    expect(heading).toBeVisible()
    await waitFor(() => expect(document.activeElement).toBe(heading))
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(scroll.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    expect(scroll.scrollIntoView).toHaveBeenCalledTimes(1)
    const projectName = screen.getByLabelText(/工程名稱/)
    fireEvent.focus(projectName)
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '尚未儲存的名稱' },
    })
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )
    let prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('尚未儲存的名稱')
    await waitFor(() =>
      expect(
        within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
          'link',
          { name: '專案管理' },
        ),
      ).toHaveFocus(),
    )

    fireEvent.click(
      within(screen.getByRole('navigation', { name: '麵包屑' })).getByRole(
        'link',
        { name: '專案管理' },
      ),
    )
    prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '手機更新工程' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await screen.findAllByText('手機更新工程')
    expect(await screen.findByRole('status')).toHaveTextContent('已儲存')
    const [, init] = calls(fetchMock, 'PATCH', /\/projects\/project-1$/)[0]
    expect(JSON.parse(String(init?.body))).toEqual({
      name: '手機更新工程',
    })
    await waitFor(() =>
      expect(scroll.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }),
    )
    scroll.restore()
  })

  it('shows only the form while editing a project', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fireEvent.click(screen.getByRole('link', { name: '修改專案「示範工程」' }))
    await screen.findByRole('heading', { name: '修改專案' })
    expect(screen.queryByRole('link', { name: '開啟專案' })).toBeNull()
    expect(screen.queryByRole('link', { name: '套用範本' })).toBeNull()
    expect(screen.queryByRole('link', { name: '新增專案' })).toBeNull()
    expect(screen.queryByLabelText('搜尋專案')).toBeNull()
    expect(screen.getByRole('button', { name: '儲存專案' })).toBeVisible()
  })

  it('does not call the API when nothing was edited', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: ' 示範工程 ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    await waitFor(() =>
      expect(screen.getByRole('link', { name: '新增專案' })).toBeVisible(),
    )
    expect(calls(fetchMock, 'PATCH', /projects/)).toHaveLength(0)

    await openProjectEdit()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(
      screen.queryByRole('region', { name: '有尚未儲存的變更' }),
    ).toBeNull()
    expect(screen.queryByLabelText(/專案代號/)).not.toBeInTheDocument()
  })

  it('guards the dedicated create page cancel and preserves or discards draft', async () => {
    projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '未儲存的新工程' },
    })
    fireEvent.click(screen.getByRole('link', { name: '返回專案管理' }))

    const prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    expectCancelThenDanger(prompt, ['繼續編輯', '捨棄變更'])
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('未儲存的新工程')

    fireEvent.click(screen.getByRole('link', { name: '返回專案管理' }))
    fireEvent.click(
      within(
        screen.getByRole('group', { name: '有尚未儲存的變更' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    expect(await screen.findByRole('heading', { name: '專案' })).toBeVisible()
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('guards switching from a dirty edit to project home', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '保留或捨棄的名稱' },
    })

    fireEvent.click(screen.getByRole('link', { name: '概況' }))
    let prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('保留或捨棄的名稱')

    fireEvent.click(screen.getByRole('link', { name: '概況' }))
    prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    expect(await screen.findByRole('heading', { name: '概況' })).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'DEMO-001｜示範工程' }),
    ).toBeVisible()
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('keeps or discards dirty edits when switching to a new project form', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '未儲存的修改' },
    })

    expect(screen.queryByRole('link', { name: '新增專案' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    let prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('未儲存的修改')

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    expect(screen.queryByRole('heading', { name: '新增專案' })).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: '新增專案' }))
    expect(screen.getByRole('heading', { name: '新增專案' })).toBeVisible()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('')
  })

  it('keeps project navigation available during dedicated edit and guards it', async () => {
    projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects')
    await screen.findAllByText('第二示範工程')
    fireEvent.click(screen.getAllByRole('link', { name: /修改專案/ })[0])
    await screen.findByRole('heading', { name: /修改專案/ })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '未儲存的修改' },
    })

    expect(screen.getByRole('link', { name: '概況' })).toBeVisible()
    fireEvent.click(screen.getByRole('link', { name: '概況' }))
    let prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('未儲存的修改')

    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('未儲存的修改')
    fireEvent.click(screen.getByRole('link', { name: '概況' }))
    prompt = screen.getByRole('group', { name: '有尚未儲存的變更' })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    expect(await screen.findByRole('heading', { name: '概況' })).toBeVisible()
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('shows a clear message when saving fails', async () => {
    projectFetch({
      failWith: {
        match: /\/projects$/,
        method: 'POST',
        code: 'request.validation_failed',
        status: 422,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    fillProjectForm()
    await waitForNewProjectSubmit()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '資料格式不正確',
    )
  })

  it('修改逾時後只在重新讀取成功時解除寫入鎖', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '可能已儲存的新名稱' },
    })
    const original = fetchMock.getMockImplementation()
    let failVerificationRead = true
    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (init?.method === 'PATCH' && /\/projects\/project-1$/.test(url))
        return new Promise<Response>(() => undefined)
      if (
        failVerificationRead &&
        (init?.method ?? 'GET') === 'GET' &&
        /\/projects\/project-1$/.test(url)
      ) {
        failVerificationRead = false
        return Promise.resolve(
          Response.json({ error: { code: 'server.error' } }, { status: 503 }),
        )
      }
      return original!(input, init)
    })
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()
    expect(screen.getByRole('alert')).toHaveTextContent('儲存結果還不確定')
    expect(screen.getByRole('button', { name: '儲存專案' })).toBeDisabled()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('可能已儲存的新名稱')
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '修改草稿仍保留不確定狀態' },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('儲存結果還不確定')
    expect(screen.getByRole('button', { name: '儲存專案' })).toBeDisabled()
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)

    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取已儲存內容…' }),
    )
    expect(screen.getByText('將捨棄本頁專案與公司設定草稿。')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    await screen.findByRole('button', { name: '重新載入' })
    expect(
      screen
        .getByText(/重新讀取失敗，儲存結果仍不確定/)
        .closest('.notice-error'),
    ).toBeVisible()
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    const verified = await screen.findByText(/已重新讀取專案狀態/)
    expect(verified.closest('.notice-info')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('示範工程')
    expect(screen.getByRole('button', { name: '儲存專案' })).toBeEnabled()
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
  })

  it('角色修改 PATCH 逾時後關閉舊確認並以 fresh GET 清除舊草稿', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()
    fireEvent.change(await screen.findByLabelText(/本公司在這個案子的角色/), {
      target: { value: 'supervisor' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const original = fetchMock.getMockImplementation()
    fetchMock.mockImplementation((input, init) => {
      if (
        init?.method === 'PATCH' &&
        /\/projects\/project-1$/.test(String(input))
      )
        return new Promise<Response>(() => undefined)
      return original!(input, init)
    })
    const roleBox = await screen.findByRole('group', {
      name: '修改本公司角色',
    })
    fireEvent.change(within(roleBox).getByLabelText('變更原因'), {
      target: { value: '調整施工責任' },
    })
    vi.useFakeTimers()
    fireEvent.click(
      within(roleBox).getByRole('button', { name: '確認修改角色' }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()
    expect(screen.getByRole('alert')).toHaveTextContent('儲存結果還不確定')
    expect(
      screen.queryByRole('group', { name: '修改本公司角色' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '重新讀取已儲存內容…' }),
    ).toBeVisible()
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)

    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取已儲存內容…' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    const verified = await screen.findByText(/已重新讀取專案狀態/)
    expect(verified.closest('.notice-info')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('group', { name: '修改本公司角色' })).toBeNull()
    const role = screen.getByLabelText(/本公司在這個案子的角色/)
    expect(role).toHaveValue('contractor')
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const reopened = await screen.findByRole('group', {
      name: '修改本公司角色',
    })
    expect(within(reopened).getByLabelText('變更原因')).toHaveValue('')
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
  })

  it('專案不確定寫入後的確認 GET 逾時仍保留鎖並可再讀取', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '可能已儲存的新名稱' },
    })
    const original = fetchMock.getMockImplementation()
    let holdSummary = false
    let resolveLateSummary!: (response: Response) => void
    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (init?.method === 'PATCH' && /\/projects\/project-1$/.test(url))
        return new Promise<Response>(() => undefined)
      if (
        holdSummary &&
        (init?.method ?? 'GET') === 'GET' &&
        /\/projects\/project-1\/workflow-summary$/.test(url)
      )
        return new Promise<Response>((resolve) => {
          resolveLateSummary = resolve
        })
      return original!(input, init)
    })

    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()
    expect(screen.getByRole('alert')).toHaveTextContent('儲存結果還不確定')
    holdSummary = true
    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取已儲存內容…' }),
    )
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    await act(async () => {
      for (let index = 0; index < 8; index += 1) await Promise.resolve()
    })
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          (init?.method ?? 'GET') === 'GET' &&
          String(input).endsWith('/projects/project-1/workflow-summary'),
      ),
    ).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()

    const readTimeout = screen.getByText(/重新讀取逾時，儲存結果仍不確定/)
    expect(readTimeout.closest('.notice-error')).toBeVisible()
    expect(screen.getByRole('button', { name: '重新載入' })).toBeEnabled()
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
    ).toHaveLength(1)

    resolveLateSummary(
      Response.json({
        project: {
          id: 'project-1',
          project_code: 'DEMO-001',
          name: '可能已儲存的新名稱',
          company_role: 'contractor',
          lifecycle_state: 'ACTIVE',
        },
        can_update_companies: true,
        viewer_permission_codes: ['project.read', 'project.update'],
      }),
    )
    await act(async () => {
      for (let index = 0; index < 8; index += 1) await Promise.resolve()
    })
    expect(
      screen
        .getByText(/重新讀取逾時，儲存結果仍不確定/)
        .closest('.notice-error'),
    ).toBeVisible()

    holdSummary = false
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    const verified = await screen.findByText(/已重新讀取專案狀態/)
    expect(verified.closest('.notice-info')).toBeVisible()
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('示範工程')
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
    ).toHaveLength(1)
  })

  it('切換專案時隔離逾時狀態與晚到的重新讀取結果', async () => {
    const fetchMock = projectFetch({
      projects: [
        makeProject(),
        makeProject({
          id: 'project-2',
          project_code: 'DEMO-002',
          name: '第二示範工程',
        }),
      ],
    })
    renderAt('/projects/project-1/edit', adminUser, {
      entries: ['/projects/project-1/edit'],
      index: 0,
      switchProject: true,
    })
    await screen.findByDisplayValue('示範工程')
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '專案一可能已儲存的名稱' },
    })
    const original = fetchMock.getMockImplementation()
    let deferVerificationRead = false
    let resolveVerification!: (response: Response) => void
    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (init?.method === 'PATCH' && /\/projects\/project-1$/.test(url))
        return new Promise<Response>(() => undefined)
      if (
        (init?.method ?? 'GET') === 'GET' &&
        /\/projects\/project-1$/.test(url)
      ) {
        if (deferVerificationRead) {
          deferVerificationRead = false
          return new Promise<Response>((resolve) => {
            resolveVerification = resolve
          })
        }
      }
      return original!(input, init)
    })
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    vi.useRealTimers()
    expect(screen.getByRole('alert')).toHaveTextContent('儲存結果還不確定')
    deferVerificationRead = true
    fireEvent.click(
      screen.getByRole('button', { name: '重新讀取已儲存內容…' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    await screen.findByText('正在載入專案…')
    await waitFor(() => expect(resolveVerification).toBeTypeOf('function'))

    fireEvent.click(screen.getByRole('link', { name: '切換到第二專案' }))
    expect(await screen.findByLabelText(/工程名稱/)).toHaveValue(
      '第二示範工程',
    )
    await act(async () => {
      resolveVerification(
        Response.json(makeProject({ name: '專案一晚到讀取' })),
      )
    })
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('第二示範工程')
    expect(screen.queryByText(/專案一晚到讀取/)).not.toBeInTheDocument()
    const save = screen.getByRole('button', { name: '儲存專案' })
    expect(save).toBeEnabled()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '專案二的新名稱' },
    })
    fireEvent.click(save)
    await waitFor(() =>
      expect(calls(fetchMock, 'PATCH', /\/projects\/project-2$/)).toHaveLength(
        1,
      ),
    )
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
  })

  it('shows a project edit save error beside the form', async () => {
    const scroll = mockScrollIntoView()
    const fetchMock = projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: 'request.validation_failed',
        status: 422,
      },
    })
    renderAt('/projects')
    await screen.findAllByText('示範工程')

    await openProjectEdit()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '無效的變更' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const patchIndex = fetchMock.mock.calls.findIndex(
      ([, init]) => init?.method === 'PATCH',
    )
    expect(patchIndex).toBeGreaterThanOrEqual(0)
    expect(String(fetchMock.mock.calls[patchIndex]?.[0])).toMatch(
      /\/projects\/project-1$/,
    )
    const patchResponse = await fetchMock.mock.results[patchIndex]?.value
    expect(patchResponse?.status).toBe(422)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('資料格式不正確')
    expect(alert).toHaveAttribute('tabindex', '-1')
    const saveButton = screen.getByRole('button', {
      name: '儲存專案',
    })
    expect(
      alert.compareDocumentPosition(saveButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(alert))
    expect(scroll.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(screen.getByLabelText(/工程名稱/)).toHaveValue('無效的變更')
  })
})

const memberAnna: ProjectMember = {
  id: 'member-1',
  user_id: anna.id,
  username: anna.username,
  role_id: roleA.id,
  role_name: roleA.name,
  name_zh: anna.name_zh,
  company_id: 'company-1',
  company_name: '示範公司',
  is_active: true,
  is_effectively_active: true,
  is_deleted: false,
}

function addForm(): HTMLElement {
  return document.querySelector('.member-add-form') as HTMLElement
}

async function openMemberAddForm() {
  fireEvent.click(await screen.findByRole('link', { name: '加入成員' }))
  await screen.findByRole('heading', { name: '加入成員' })
}

/** 成員候選改為伺服器端搜尋：輸入關鍵字、等結果出現在選單後再選人。 */
async function searchMembers() {
  fireEvent.change(await screen.findByLabelText('搜尋成員'), {
    target: { value: '示範' },
  })
}

async function pickMember(userId: string) {
  await searchMembers()
  const select = screen.getByRole('combobox', { name: '成員' })
  await waitFor(() =>
    expect(
      [...(select as HTMLSelectElement).options].some(
        (option) => option.value === userId,
      ),
    ).toBe(true),
  )
  fireEvent.change(select, { target: { value: userId } })
}

describe('專案成員表單未儲存導覽防護', () => {
  async function selectMember() {
    await pickMember(bob.id)
  }

  it('實際選擇成員後攔截站內導覽與 Back/Forward', async () => {
    projectFetch()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderAt('/projects/project-1/members', adminUser, {
      entries: [
        '/projects',
        '/projects/project-1/members',
        '/projects/project-1/members/new',
        '/projects',
      ],
      index: 2,
    })
    await screen.findByRole('heading', { name: '加入成員' })
    await selectMember()

    fireEvent.click(screen.getByRole('link', { name: '離開成員頁' }))
    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))

    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(
      screen.getByRole('heading', { name: '加入成員' }),
    ).toBeInTheDocument()

    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: '成員頁下一頁' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    expect(
      await screen.findByRole('heading', { name: '專案' }),
    ).toBeInTheDocument()
  })

  it('實際選擇成員後攔截 beforeunload', async () => {
    projectFetch()
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()
    await selectMember()
    const event = new Event('beforeunload', { cancelable: true })

    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })
})

describe('admin project members', () => {
  it('opens and refreshes the standalone add route without showing the list', async () => {
    projectFetch()
    renderAt('/projects/project-1/members/new')

    expect(
      await screen.findByRole('heading', { name: '加入成員' }),
    ).toBeVisible()
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      '/projects/project-1/members/new',
    )
    expect(screen.queryByRole('heading', { name: '成員' })).toBeNull()
    expect(screen.getByRole('link', { name: '取消' })).toHaveAttribute(
      'href',
      '/projects/project-1/members',
    )
  })

  it('matches the member add route with a trailing slash', async () => {
    projectFetch()
    renderAt('/projects/project-1/members/new/')

    expect(
      await screen.findByRole('heading', { name: '加入成員' }),
    ).toBeVisible()
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      '/projects/project-1/members/new/',
    )
  })

  it('shows retry instead of not-found when edit members return 503', async () => {
    projectFetch({
      failWith: {
        match: /\/members$/,
        method: 'GET',
        code: 'service.unavailable',
        status: 503,
      },
    })
    renderAt('/projects/project-1/members/user-1/edit')

    expect(await screen.findByRole('alert')).toHaveTextContent('無法載入成員')
    expect(screen.queryByText('找不到這位專案成員。')).toBeNull()
    expect(screen.getByRole('button', { name: '重新載入' })).toBeVisible()
    expect(screen.getByRole('link', { name: '返回成員清單' })).toHaveAttribute(
      'href',
      '/projects/project-1/members',
    )
  })

  it('denies a direct edit route when the member API returns 403', async () => {
    projectFetch({
      failWith: {
        match: /\/members$/,
        method: 'GET',
        code: 'permission.denied',
        status: 403,
      },
    })
    renderAt('/projects/project-1/members/user-1/edit')

    expect(
      await screen.findByRole('heading', { name: '無權限', level: 2 }),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: /修改「.*」的角色/ }),
    ).toBeNull()
    expect(screen.queryByLabelText('專案查核人員')).toBeNull()
  })

  it('shows a role-field retry and disables save when edit roles return 503', async () => {
    projectFetch({
      members: [memberAnna],
      failWith: {
        match: /\/assignable-roles/,
        method: 'GET',
        code: 'service.unavailable',
        status: 503,
      },
    })
    renderAt('/projects/project-1/members/user-1/edit')

    expect(
      await screen.findByRole('heading', { name: /修改「.*」的角色/ }),
    ).toBeVisible()
    expect(await screen.findByRole('alert')).toHaveTextContent('無法載入角色')
    expect(screen.getByRole('button', { name: '重新載入' })).toBeVisible()
    expect(screen.getByRole('button', { name: '儲存角色' })).toBeDisabled()
  })

  it('denies a direct add route without project member permission', async () => {
    projectFetch({
      office: true,
      failWith: {
        match: /\/projects\/project-1\/members$/,
        method: 'GET',
        code: 'permission.denied',
        status: 403,
      },
    })
    renderAt('/projects/project-1/members/new', officeUser)

    expect(
      await screen.findByRole('heading', { name: '無權限', level: 2 }),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: '加入成員' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: '成員' })).toBeNull()
  })

  it('opens a direct edit route and returns to the member list on cancel', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members/user-1/edit')

    expect(
      await screen.findByRole('heading', { name: /修改「.*」的角色/ }),
    ).toBeVisible()
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      '/projects/project-1/members/user-1/edit',
    )
    expect(screen.queryByRole('heading', { name: '成員' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(await screen.findByRole('heading', { name: '成員' })).toBeVisible()
  })

  it('honors a valid account-detail return state on cancel', async () => {
    projectFetch({ members: [memberAnna] })
    renderMemberReturnContract('/accounts/user-1')
    expect(
      await screen.findByRole('heading', { name: /修改「.*」的角色/ }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '返回成員清單' })).toHaveAttribute(
      'href',
      '/projects/project-1/members',
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(await screen.findByTestId('member-return-account')).toBeVisible()
  })

  it('honors a valid account-detail return state after save', async () => {
    projectFetch({ members: [memberAnna] })
    renderMemberReturnContract('/accounts/user-1')
    expect(
      await screen.findByRole('heading', { name: /修改「.*」的角色/ }),
    ).toBeVisible()
    fireEvent.click(screen.getByLabelText('專案工程師'))
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))
    expect(await screen.findByTestId('member-return-account')).toBeVisible()
  })

  it.each([
    ['invalid resource id', '/accounts/../escape'],
    ['another internal route', '/roles'],
    ['external URL', 'https://example.com/'],
    ['account URL with query', '/accounts/user-1?next=/roles'],
  ])(
    'falls back to the member list for %s return state',
    async (_name, value) => {
      projectFetch({ members: [memberAnna] })
      renderMemberReturnContract(value)
      expect(
        await screen.findByRole('heading', { name: /修改「.*」的角色/ }),
      ).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '取消' }))
      expect(await screen.findByTestId('member-return-list')).toBeVisible()
    },
  )

  it('keeps the member-list link for a missing member with return state', async () => {
    projectFetch()
    renderMemberReturnContract('/accounts/user-1')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '找不到這位專案成員。',
    )
    expect(screen.getByRole('link', { name: '返回成員清單' })).toHaveAttribute(
      'href',
      '/projects/project-1/members',
    )
  })

  it('labels a rejected return target as the member-list fallback', async () => {
    projectFetch()
    renderMemberReturnContract('https://example.com/')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '找不到這位專案成員。',
    )
    expect(screen.getByRole('link', { name: '返回成員清單' })).toHaveAttribute(
      'href',
      '/projects/project-1/members',
    )
  })

  it('shows a member table with company and role summary', async () => {
    projectFetch({
      members: [
        memberAnna,
        {
          ...memberAnna,
          id: 'member-2',
          user_id: bob.id,
          username: bob.username,
          name_zh: bob.name_zh,
          company_id: null,
          company_name: null,
          role_id: null,
          role_name: null,
        },
      ],
    })
    renderAt('/projects/project-1/members')

    await screen.findByText('鄧安娜')
    const table = screen.getByRole('table', { name: '專案成員' })
    expect(
      within(table).getByRole('columnheader', { name: '專案內角色' }),
    ).toBeVisible()
    const cards = within(table).getAllByRole('row').slice(1)
    const annaCard = cards.find((card) => card.textContent?.includes('鄧安娜'))
    expect(within(annaCard as HTMLElement).getByText(/示範公司/)).toBeVisible()
    expect(
      within(annaCard as HTMLElement).getByText('專案查核人員'),
    ).toBeVisible()
    const bobCard = cards.find((card) =>
      card.textContent?.includes('林鮑伯'),
    ) as HTMLElement
    expect(within(bobCard).getByText(/尚未填寫公司資料/)).toBeVisible()
    // 舊資料沒有角色：明確提示要補，而不是顯示空白。
    expect(within(bobCard).getByText(/尚未指派角色/)).toBeVisible()
  })

  it('labels an inactive project member', async () => {
    projectFetch({
      members: [
        { ...memberAnna, is_active: false, is_effectively_active: false },
      ],
    })
    renderAt('/projects/project-1/members')

    const card = (await screen.findByRole('link', { name: '鄧安娜' })).closest(
      'tr',
    )!
    expect(within(card).getByText('（已停用）')).toBeVisible()
    expect(card).toHaveClass('member-card-inactive')
  })

  it('labels an expired external member without changing its active flag', async () => {
    projectFetch({
      members: [
        {
          ...memberAnna,
          is_effectively_active: false,
        },
      ],
    })
    renderAt('/projects/project-1/members')

    const card = (await screen.findByRole('link', { name: '鄧安娜' })).closest(
      'tr',
    )!
    expect(within(card).getByText('（已到期）')).toBeVisible()
    expect(card).toHaveClass('member-card-inactive')
  })

  it('keeps an external member whose expiry is today active', async () => {
    projectFetch({
      members: [
        {
          ...memberAnna,
          is_effectively_active: true,
          is_deleted: false,
        },
      ],
    })
    renderAt('/projects/project-1/members')

    const card = (await screen.findByRole('link', { name: '鄧安娜' })).closest(
      'tr',
    )!
    expect(within(card).queryByText('（已到期）')).not.toBeInTheDocument()
    expect(card).not.toHaveClass('member-card-inactive')
  })

  it('links an Admin from project members to that person detail', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')

    expect(
      await screen.findByRole('link', { name: '鄧安娜' }),
    ).toHaveAttribute('href', '/accounts/user-1')
  })

  it('explains each role in plain language without showing codes', async () => {
    projectFetch()
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()

    expect(screen.getByLabelText('專案查核人員')).toHaveAccessibleDescription(
      '查看資料並執行查核、拍照與填寫結果，適合現場人員。',
    )
    expect(screen.getByLabelText('專案工程師')).toHaveAccessibleDescription(
      '查看資料、執行查核，並開查驗單與派出任務、產生報告，適合內業人員。',
    )
    expect(screen.queryAllByText('可執行查核')).toHaveLength(0)
    expect(document.body.textContent).not.toMatch(/inspection_|project_/)
  })

  it('does not show a company notice for a same-company candidate', async () => {
    const sameCompany: MemberCandidate = {
      id: bob.id,
      username: bob.username,
      name_zh: bob.name_zh,
      company_name: '示範公司',
    }
    projectFetch({ office: true, candidates: [sameCompany] })
    renderAt('/projects/project-1/members', officeUser)
    await openMemberAddForm()
    await pickMember(sameCompany.id)

    expect(within(addForm()).queryByRole('status')).toBeNull()
  })

  it('warns about a different-company candidate without blocking add', async () => {
    const otherCompany: MemberCandidate = {
      id: bob.id,
      username: bob.username,
      name_zh: bob.name_zh,
      company_name: '協作公司',
    }
    projectFetch({ office: true, candidates: [otherCompany] })
    renderAt('/projects/project-1/members', officeUser)
    await openMemberAddForm()
    await pickMember(bob.id)

    expect(within(addForm()).getByRole('status')).toHaveTextContent(
      '此人與您的公司不同，仍可加入專案。',
    )
    const submit = within(addForm()).getByRole('button', { name: '加入成員' })
    expect(submit).toBeEnabled()
    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
    fireEvent.click(submit)
    expect(await screen.findByText('林鮑伯')).toBeVisible()
  })

  it('does not warn when an Admin has no company', async () => {
    const otherCompany: MemberCandidate = {
      id: bob.id,
      username: bob.username,
      name_zh: bob.name_zh,
      company_name: '協作公司',
    }
    const profile = deferred<Response>()
    const fetchMock = projectFetch({ candidates: [otherCompany] })
    const base = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/users/admin-id')) {
        return profile.promise
      }
      return (base as NonNullable<typeof base>)(input, init)
    })
    renderAt('/projects/project-1/members', adminUser)
    await openMemberAddForm()
    await pickMember(bob.id)

    expect(within(addForm()).queryByRole('status')).toBeNull()
    expect(
      within(addForm()).queryByText(/未連結公司|尚未填寫公司資料|不同/),
    ).toBeNull()
    profile.resolve(
      Response.json({
        ...systemAdmin,
        company_id: null,
        company_name: null,
      }),
    )
    await waitFor(() =>
      expect(within(addForm()).queryByRole('status')).toBeNull(),
    )
    expect(within(addForm()).queryByRole('status')).toBeNull()
    expect(
      within(addForm()).queryByText(/未連結公司|尚未填寫公司資料|不同/),
    ).toBeNull()
  })

  it('adds a member; hides existing, inactive, system users', async () => {
    const scroll = mockScrollIntoView()
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()

    await searchMembers()
    const select = screen.getByRole('combobox', { name: '成員' })
    await waitFor(() =>
      expect(within(select).getAllByRole('option')).toHaveLength(2),
    )
    const optionNames = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(optionNames).toEqual([
      '請選擇成員',
      '林鮑伯（bob.lin） · 尚未填寫公司資料',
    ])

    fireEvent.change(select, { target: { value: bob.id } })
    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
    fireEvent.click(within(addForm()).getByLabelText('專案工程師'))
    await act(async () => {
      fireEvent.click(
        within(addForm()).getByRole('button', { name: '加入成員' }),
      )
    })

    expect(await screen.findByRole('link', { name: '林鮑伯' })).toBeVisible()
    const [, init] = calls(fetchMock, 'POST', /\/members$/)[0]
    expect(JSON.parse(String(init?.body))).toEqual({
      user_id: bob.id,
      role_id: roleB.id,
    })
    const result = screen.getByRole('status')
    expect(result).toHaveTextContent(
      '已將「林鮑伯（bob.lin）」以「專案工程師」加入 DEMO-001。',
    )
    expect(screen.getByRole('status')).toHaveClass('notice-success')
    const addedRow = screen.getByRole('link', { name: '林鮑伯' }).closest('tr')
    await waitFor(() => {
      expect(addedRow).toHaveStyle({ backgroundColor: 'var(--success-bg)' })
    })
    expect(within(addedRow as HTMLElement).queryByRole('status')).toBeNull()
    await waitFor(() => {
      expect(scroll.scrollIntoView.mock.contexts).toContain(addedRow)
    })
    expect(scroll.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(screen.getByRole('heading', { name: '成員' })).toBeVisible()
    await openMemberAddForm()
    // 已加入的人不會再出現在搜尋結果：搜尋後沒有可選的人。
    await searchMembers()
    expect(await screen.findByText('沒有符合的成員。')).toBeVisible()
    expect(
      within(screen.getByRole('combobox', { name: '成員' })).getAllByRole(
        'option',
      ),
    ).toHaveLength(1)
  })

  it('reveals the added-member notice after roles finish loading', async () => {
    const scroll = mockScrollIntoView()
    const fetchMock = projectFetch()
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()

    await pickMember(bob.id)
    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
    const rolesGate = holdRequests(fetchMock, 'GET', /\/assignable-roles/)
    // 等提交造成的導覽 commit；角色重查仍由 gate 保持未完成。
    await act(async () => {
      fireEvent.click(
        within(addForm()).getByRole('button', { name: '加入成員' }),
      )
    })

    expect(await screen.findByRole('link', { name: '林鮑伯' })).toBeVisible()
    expect(calls(fetchMock, 'GET', /\/assignable-roles/)).toHaveLength(2)
    const addedRow = screen.getByRole('link', { name: '林鮑伯' }).closest('tr')
    const result = screen.getByRole('status')
    expect(result).toHaveTextContent(
      '已將「林鮑伯（bob.lin）」以「專案查核人員」加入 DEMO-001。',
    )
    expect(within(addedRow as HTMLElement).queryByRole('status')).toBeNull()
    expect(scroll.scrollIntoView.mock.contexts).not.toContain(addedRow)

    rolesGate.resolve()
    await waitFor(() => {
      expect(scroll.scrollIntoView.mock.contexts).toContain(addedRow)
    })
    expect(scroll.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })

  it('hides role editing on the current user row with an explanation', async () => {
    const selfUser = {
      ...adminUser,
      id: anna.id,
      username: anna.username,
      name_zh: anna.name_zh,
    }
    const selfMember = { ...memberAnna }
    projectFetch({ members: [selfMember] })
    renderAt('/projects/project-1/members', selfUser)
    await screen.findByText('不能修改自己的角色或把自己移出專案。')

    expect(
      screen.queryByRole('link', { name: /修改「鄧安娜.*」的角色/ }),
    ).toBeNull()
    const checkbox = screen.getByRole('checkbox', {
      name: /選取.*鄧安娜.*批次角色操作/,
    })
    expect(checkbox.closest('label')).toHaveTextContent(/^選取以批次修改角色$/)
    const warning = screen.getByText('不能修改自己的角色或把自己移出專案。')
    expect(screen.queryByRole('button', { name: /移出專案/ })).toBeNull()
    expect(warning).toHaveClass('field-hint')
    expect(warning).toHaveAttribute('id', `self-role-warning-${selfMember.id}`)
  })

  it('blocks a member without roles, shows the error by the field, and keeps the chosen person', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()

    await pickMember(anna.id)
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )

    const error = screen.getByText('請選擇一個角色。')
    expect(error).toBeVisible()
    expect(addForm().contains(error)).toBe(true)
    expect(
      screen.getByRole('group', { name: /專案角色/ }),
    ).toHaveAccessibleDescription('請選擇一個角色。')
    expect(screen.getByLabelText('專案查核人員')).toHaveFocus()
    expect(screen.getByRole('combobox', { name: '成員' })).toHaveValue(anna.id)
    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(0)

    // 選了角色，欄旁錯誤立即消失；送出成功。
    fireEvent.click(screen.getByLabelText('專案查核人員'))
    expect(screen.queryByText('請選擇一個角色。')).toBeNull()
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      /已將.*加入 DEMO-001/,
    )
    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(1)
  })

  it('asks for a person before roles and focuses the person field', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()

    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )

    expect(screen.getByText('請選擇要加入的成員。')).toBeVisible()
    expect(screen.getByText('請選擇一個角色。')).toBeVisible()
    expect(screen.getByRole('combobox', { name: '成員' })).toHaveFocus()
    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(0)
  })

  it('edits roles on a separate screen and requires at least one role', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(
      screen.getByRole('link', {
        name: /^修改「鄧安娜（anna\.deng）」的角色$/,
      }),
    )
    // 獨立畫面：清單與加入表單不在同一畫面。
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /修改「/ })).toHaveFocus(),
    )
    expect(screen.queryByRole('heading', { name: '加入成員' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '成員' })).toBeNull()
    expect(screen.getByLabelText('專案查核人員')).toBeChecked()
    expect(screen.getByLabelText('專案工程師')).not.toBeChecked()

    // 單選：改選另一個角色後儲存，只送出一個固定角色。
    fireEvent.click(screen.getByLabelText('專案工程師'))
    expect(screen.getByLabelText('專案工程師')).toBeChecked()
    expect(screen.getByLabelText('專案查核人員')).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      /已將.*在 DEMO-001 的角色改為/,
    )
    const card = (await screen.findByRole('link', { name: '鄧安娜' })).closest(
      'tr',
    ) as HTMLElement
    await waitFor(() => expect(card).toHaveTextContent('專案工程師'))
    expect(card).not.toHaveTextContent('專案查核人員')
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', /\/roles$/)[0][1]?.body)),
    ).toEqual({ role_id: roleB.id })
  })

  it('asks before discarding unsaved role changes; Escape cancels', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    // 沒改動就取消：直接回清單。
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByRole('heading', { name: '成員' })).toBeVisible()

    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    fireEvent.click(screen.getByLabelText('專案工程師'))
    fireEvent.keyDown(screen.getByLabelText('專案工程師'), { key: 'Escape' })
    const prompt = screen.getByRole('group', { name: '捨棄確認' })
    expectCancelThenDanger(prompt, ['繼續編輯', '捨棄變更'])
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('專案工程師')).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(
      within(screen.getByRole('group', { name: '捨棄確認' })).getByRole(
        'button',
        { name: '捨棄變更' },
      ),
    )
    expect(screen.getByRole('heading', { name: '成員' })).toBeVisible()
    expect(calls(fetchMock, 'PUT', /\/roles$/)).toHaveLength(0)
  })

  it('requires an Admin to give a reason before removing a manager', async () => {
    const fetchMock = projectFetch({
      members: [{ ...memberAnna, role_id: 'manager', role_name: '專案經理' }],
    })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(
      screen.getByRole('button', {
        name: /^將「鄧安娜（anna\.deng）」移出專案$/,
      }),
    )
    const confirm = screen.getByRole('group', { name: '移出確認' })
    fireEvent.click(within(confirm).getByRole('button', { name: '確認移出' }))
    expect(
      await within(confirm).findByText('降級或移出專案經理須填寫原因。'),
    ).toBeVisible()
    // 漏填原因時，焦點回到原因欄，不讓使用者自己找。
    await waitForFocus(() => within(confirm).getByLabelText(/移出原因/))
    expect(calls(fetchMock, 'DELETE', /members/)).toHaveLength(0)

    fireEvent.change(within(confirm).getByLabelText(/移出原因/), {
      target: { value: '  專案改由新經理負責  ' },
    })
    fireEvent.click(within(confirm).getByRole('button', { name: '確認移出' }))
    await waitFor(() =>
      expect(calls(fetchMock, 'DELETE', /members/)).toHaveLength(1),
    )
    const url = new URL(
      String(calls(fetchMock, 'DELETE', /members/)[0][0]),
      'http://localhost',
    )
    expect(url.searchParams.get('reason')).toBe('專案改由新經理負責')
  })

  it('shows a server-side /reason field error on the remove form and focuses it', async () => {
    projectFetch({
      members: [{ ...memberAnna, role_id: 'manager', role_name: '專案經理' }],
      failWith: {
        match: /\/members\//,
        method: 'DELETE',
        code: 'request.validation_failed',
        status: 422,
        fields: [{ path: '/reason', code: 'field.too_long' }],
      },
    })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(screen.getByRole('button', { name: /移出專案/ }))
    const confirm = screen.getByRole('group', { name: '移出確認' })
    fireEvent.change(within(confirm).getByLabelText(/移出原因/), {
      target: { value: '專案改由新經理負責' },
    })
    fireEvent.click(within(confirm).getByRole('button', { name: '確認移出' }))
    expect(
      await within(confirm).findByText('原因請在 500 字以內。'),
    ).toBeVisible()
    await waitForFocus(() => within(confirm).getByLabelText(/移出原因/))
    expect(within(confirm).getByLabelText(/移出原因/)).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('shows a server-side /reason field error on the demote form and focuses it', async () => {
    projectFetch({
      members: [{ ...memberAnna, role_id: 'manager', role_name: '專案經理' }],
      failWith: {
        match: /\/roles$/,
        method: 'PUT',
        code: 'request.validation_failed',
        status: 422,
        fields: [{ path: '/reason', code: 'field.required' }],
      },
    })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    await screen.findByLabelText('專案工程師')
    fireEvent.click(screen.getByLabelText('專案工程師'))
    fireEvent.change(screen.getByLabelText(/降級原因/), {
      target: { value: '轉由工程師負責' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))
    expect(
      await screen.findByText('降級或移出專案經理須填寫原因。'),
    ).toBeVisible()
    await waitForFocus(() => screen.getByLabelText(/降級原因/))
  })

  it('requires an Admin to give a reason before demoting a manager', async () => {
    const fetchMock = projectFetch({
      members: [{ ...memberAnna, role_id: 'manager', role_name: '專案經理' }],
    })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    await screen.findByLabelText('專案工程師')
    // 仍選專案經理（不降級）時不出現原因欄。
    expect(screen.queryByLabelText(/降級原因/)).toBeNull()
    fireEvent.click(screen.getByLabelText('專案工程師'))
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))
    expect(
      await screen.findByText('降級或移出專案經理須填寫原因。'),
    ).toBeVisible()
    expect(calls(fetchMock, 'PUT', /\/roles$/)).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(/降級原因/), {
      target: { value: '轉由工程師負責' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))
    await waitFor(() =>
      expect(calls(fetchMock, 'PUT', /\/roles$/)).toHaveLength(1),
    )
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', /\/roles$/)[0][1]?.body)),
    ).toEqual({ role_id: 'engineer', reason: '轉由工程師負責' })
  })

  it('asks for confirmation before removing a member', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    // 列內操作依畫面補充標準採文字與圖示；實心紅只留給確認框。
    // 列內操作是有框按鈕，不是只靠底線的文字連結。
    const editLink = screen.getByRole('link', { name: /修改「.*」的角色/ })
    expect(editLink).toHaveClass('btn')
    expect(editLink).not.toHaveClass('btn-text')
    const removeTrigger = screen.getByRole('button', { name: /移出專案/ })
    expect(removeTrigger).toHaveClass('member-remove-action')
    expect(removeTrigger).toHaveAccessibleName(
      '將「鄧安娜（anna.deng）」移出專案',
    )
    expect(removeTrigger).toHaveAttribute(
      'title',
      '將「鄧安娜（anna.deng）」移出專案',
    )
    expect(removeTrigger.querySelector('svg')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    // UDS-R26 危險操作矩陣：觸發鈕是紅色外框，實心紅只給確認框內的最終確認。
    expect(removeTrigger).not.toHaveClass('btn-danger')
    expect(removeTrigger).toHaveClass('btn-danger-outline')
    fireEvent.click(removeTrigger)
    expect(calls(fetchMock, 'DELETE', /members/)).toHaveLength(0)
    const confirm = screen.getByRole('group', { name: '移出確認' })
    expectCancelThenDanger(confirm, ['取消', '確認移出'])
    // 一段話講完後果：看不到專案、紀錄保留、未完成的單要改派、可以再加入。
    expect(confirm).toHaveTextContent('他會看不到這個專案')
    expect(confirm).toHaveTextContent('他做過的紀錄會保留')
    expect(confirm).toHaveTextContent(
      '名下未完成的查驗單要改派給別人。之後可以再加入。',
    )
    expect(
      within(confirm).getByRole('button', { name: '確認移出' }),
    ).toBeEnabled()
    // ConfirmBox 的初始焦點由 effect 設定，等待它完成後再檢查。
    await waitFor(() =>
      expect(
        within(confirm).getByRole('button', { name: '取消' }),
      ).toHaveFocus(),
    )
    fireEvent.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('button', { name: '確認移出' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /移出專案/ }))
    fireEvent.keyDown(screen.getByRole('group', { name: '移出確認' }), {
      key: 'Escape',
    })
    expect(screen.queryByRole('button', { name: '確認移出' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /移出專案/ }))
    fireEvent.click(screen.getByRole('button', { name: '確認移出' }))
    expect(await screen.findByText('還沒有成員')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent('已將')
    expect(calls(fetchMock, 'DELETE', /\/members\/user-1$/)).toHaveLength(1)
  })

  it('shows a duplicate member error next to the add form', async () => {
    projectFetch({
      failWith: {
        match: /\/members$/,
        method: 'POST',
        code: 'project.member_conflict',
        status: 409,
      },
    })
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()

    await pickMember(anna.id)
    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('這個帳號已經是此專案的成員。')
    expect(addForm().contains(alert)).toBe(true)
  })

  it('does not keep an old message after the next action', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()

    await pickMember(bob.id)
    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      /已將.*加入 DEMO-001/,
    )

    fireEvent.click(
      await screen.findByRole('button', {
        name: /林鮑伯.*移出專案/,
      }),
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('guards leaving a draft add form and keeps it when continuing', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()

    await pickMember(bob.id)
    fireEvent.click(within(addForm()).getByLabelText('專案工程師'))
    fireEvent.click(screen.getByRole('link', { name: '取消' }))
    const prompt = screen.getByRole('group', {
      name: '有尚未儲存的變更',
    })
    fireEvent.click(within(prompt).getByRole('button', { name: '繼續編輯' }))

    expect(screen.getByRole('combobox', { name: '成員' })).toHaveValue(bob.id)
    expect(within(addForm()).getByLabelText('專案工程師')).toBeChecked()
  })

  it('clears an add draft after discard and reopening the same route', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()

    await pickMember(bob.id)
    fireEvent.click(within(addForm()).getByLabelText('專案工程師'))
    fireEvent.click(screen.getByRole('link', { name: '取消' }))
    const prompt = screen.getByRole('group', {
      name: '有尚未儲存的變更',
    })
    fireEvent.click(within(prompt).getByRole('button', { name: '捨棄變更' }))
    expect(screen.getByRole('heading', { name: '成員' })).toBeVisible()

    await openMemberAddForm()
    expect(screen.getByRole('combobox', { name: '成員' })).toHaveValue('')
    expect(within(addForm()).getByLabelText('專案查核人員')).not.toBeChecked()
    expect(within(addForm()).getByLabelText('專案工程師')).not.toBeChecked()
  })

  it('clears add field errors after cancel and reopening the route', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()
    await screen.findByRole('combobox', { name: '成員' })
    await screen.findByLabelText('專案查核人員')
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )

    expect(screen.getByText('請選擇要加入的成員。')).toBeVisible()
    expect(screen.getByText('請選擇一個角色。')).toBeVisible()
    expect(screen.getByRole('combobox', { name: '成員' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(within(addForm()).getByLabelText('專案查核人員')).toHaveAttribute(
      'aria-invalid',
      'true',
    )

    fireEvent.click(screen.getByRole('link', { name: '取消' }))
    expect(screen.getByRole('heading', { name: '成員' })).toBeVisible()
    await openMemberAddForm()

    expect(screen.queryByText('請選擇要加入的成員。')).toBeNull()
    expect(screen.queryByText('請選擇一個角色。')).toBeNull()
    expect(screen.getByRole('combobox', { name: '成員' })).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(
      within(addForm()).getByLabelText('專案查核人員'),
    ).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('closes a removal confirmation when opening the add route', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(screen.getByRole('button', { name: /移出專案/ }))
    expect(screen.getByRole('group', { name: '移出確認' })).toBeVisible()

    fireEvent.click(screen.getByRole('link', { name: '加入成員' }))
    await screen.findByRole('heading', { name: '加入成員' })
    fireEvent.click(screen.getByRole('link', { name: '取消' }))

    await screen.findByRole('heading', { name: '成員' })
    expect(screen.queryByRole('group', { name: '移出確認' })).toBeNull()
  })

  it('does not return to the add form after saving and going Back', async () => {
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members', adminUser, {
      entries: ['/projects', '/projects/project-1/members'],
      index: 1,
    })
    await screen.findByText('鄧安娜')
    await openMemberAddForm()
    await pickMember(bob.id)
    fireEvent.click(screen.getByLabelText('專案查核人員'))
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )
    await screen.findByRole('status')

    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    await waitFor(() =>
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        /^\/projects\/project-1\/members$/,
      ),
    )
    expect(screen.queryByRole('heading', { name: '加入成員' })).toBeNull()
  })

  it('discards edit changes on Back before reopening the same member', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')

    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    await screen.findByRole('heading', { name: /修改「.*」的角色/ })
    fireEvent.click(screen.getByLabelText('專案查核人員'))
    fireEvent.click(screen.getByLabelText('專案工程師'))
    expect(screen.getByLabelText('專案工程師')).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('heading', { name: '成員' })).toBeVisible()

    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    await screen.findByRole('heading', { name: /修改「.*」的角色/ })
    expect(screen.getByLabelText('專案查核人員')).toBeChecked()
    expect(screen.getByLabelText('專案工程師')).not.toBeChecked()
  })

  it('uses mock shapes that match the backend member schema', async () => {
    projectFetch({ members: [memberAnna] })
    // 清單列的欄位必須等於後端 ProjectRosterEntryResponse 的欄位。
    expect(Object.keys(memberAnna).sort()).toEqual(
      contract.member_list_item_keys,
    )
  })

  it('uses candidate and role mocks that match the backend schema', async () => {
    projectFetch({ members: [memberAnna] })
    const base = '/api/v1/projects/project-1'
    const candidates = (await (
      await fetch(`${base}/member-candidates?q=示範`)
    ).json()) as { items: Record<string, unknown>[] }
    expect(Object.keys(candidates).sort()).toEqual(
      contract.candidate_page_keys,
    )
    expect(candidates.items.length).toBeGreaterThan(0)
    for (const row of candidates.items) {
      expect(Object.keys(row).sort()).toEqual(
        contract.member_candidate_item_keys,
      )
    }
    const roles = (await (await fetch(`${base}/assignable-roles`)).json()) as {
      items: Record<string, unknown>[]
    }
    expect(Object.keys(roles).sort()).toEqual(contract.candidate_page_keys)
    for (const row of roles.items) {
      expect(Object.keys(row).sort()).toEqual(
        contract.assignable_role_item_keys,
      )
    }
  })

  it('follows role pagination until every role is loaded', async () => {
    const fetchMock = projectFetch({ rolePages: [[roleA], [roleB]] })
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()

    expect(screen.getByLabelText('專案工程師')).toBeVisible()
    expect(calls(fetchMock, 'GET', /\/assignable-roles/)).toHaveLength(2)
  })

  it('shows the not-found message when the project is missing', async () => {
    projectFetch({
      failWith: {
        match: /\/projects\/missing$/,
        method: 'GET',
        code: 'resource.not_found',
        status: 404,
      },
    })
    renderAt('/projects/missing/members')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '找不到這筆資料',
    )
  })
})

describe('project members for an office user (not admin, #481)', () => {
  const path = '/projects/project-1/members'
  const globalReads = /\/api\/v1\/(users|roles)(\?|$)/

  it('shows the member list without any global admin API call', async () => {
    const fetchMock = projectFetch({ office: true, members: [memberAnna] })
    renderAt(path, officeUser)

    expect(await screen.findByText('鄧安娜')).toBeVisible()
    await openMemberAddForm()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(calls(fetchMock, 'GET', globalReads)).toHaveLength(0)
    expect(calls(fetchMock, 'GET', /\/projects\/project-1$/)).toHaveLength(0)
    // 候選人改為搜尋才查：開表單時不打 API（至少 2 字才查）。
    expect(calls(fetchMock, 'GET', /\/member-candidates/)).toHaveLength(0)
    expect(calls(fetchMock, 'GET', /\/assignable-roles/)).toHaveLength(1)
    // 角色說明由後端的白話描述提供，不顯示代碼（#449）。
    expect(screen.getByLabelText('專案查核人員')).toHaveAccessibleDescription(
      '查看資料並執行查核、拍照與填寫結果，適合現場人員。',
    )
  })

  it('does not submit the add form when Enter is pressed in the search box', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()
    const input = await screen.findByLabelText('搜尋成員')
    // fireEvent 回傳 false 代表預設動作（隱含送出表單）被取消。
    expect(fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })).toBe(
      false,
    )
    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(0)
  })

  it('tells the user to narrow the search when only the first page is listed', async () => {
    projectFetch({ members: [], candidatesNextCursor: 'more' })
    renderAt('/projects/project-1/members')
    await screen.findByText('還沒有成員')
    await openMemberAddForm()
    await searchMembers()

    expect(
      await screen.findByText('只列出前 20 位，請輸入更多字縮小範圍。'),
    ).toBeVisible()
  })

  it('searches candidates on the server only from 2 characters, 20 per page', async () => {
    const fetchMock = projectFetch({ office: true, members: [memberAnna] })
    renderAt(path, officeUser)
    await screen.findByText('鄧安娜')
    await openMemberAddForm()

    const box = await screen.findByLabelText('搜尋成員')
    fireEvent.change(box, { target: { value: '林' } })
    expect(
      await screen.findByText(/^輸入至少 2 個字後顯示符合的人員。/),
    ).toBeVisible()
    expect(calls(fetchMock, 'GET', /\/member-candidates/)).toHaveLength(0)

    fireEvent.change(box, { target: { value: ' 林鮑 ' } })
    await waitFor(() =>
      expect(calls(fetchMock, 'GET', /\/member-candidates/)).toHaveLength(1),
    )
    const url = new URL(
      String(calls(fetchMock, 'GET', /\/member-candidates/)[0][0]),
      'http://localhost',
    )
    expect(url.searchParams.get('q')).toBe('林鮑')
    expect(url.searchParams.get('limit')).toBe('20')
    expect(url.searchParams.get('cursor')).toBeNull()
  })

  it('adds a member by clicking, with a required role', async () => {
    const fetchMock = projectFetch({ office: true, members: [memberAnna] })
    renderAt(path, officeUser)
    await screen.findByText('鄧安娜')
    await openMemberAddForm()

    await searchMembers()
    const select = screen.getByRole('combobox', { name: '成員' })
    await waitFor(() =>
      expect(
        within(select)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(['請選擇成員', '林鮑伯（bob.lin） · 尚未填寫公司資料']),
    )
    fireEvent.change(select, { target: { value: bob.id } })
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )
    // 沒選角色：擋下，錯誤在角色欄（沿用 #449）。
    expect(await screen.findByText('請選擇一個角色。')).toBeVisible()
    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(0)

    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
    fireEvent.click(
      within(addForm()).getByRole('button', { name: '加入成員' }),
    )
    expect(await screen.findByText('林鮑伯', { selector: 'p' })).toBeVisible()
    expect(
      JSON.parse(String(calls(fetchMock, 'POST', /\/members$/)[0][1]?.body)),
    ).toEqual({ user_id: bob.id, role_id: roleA.id })
    expect(await screen.findByRole('status')).toHaveTextContent(
      '已將「林鮑伯（bob.lin）」以「專案查核人員」加入 DEMO-001。',
    )
  })

  it('changes roles on the separate screen by clicking', async () => {
    const fetchMock = projectFetch({ office: true, members: [memberAnna] })
    renderAt(path, officeUser)
    await screen.findByText('鄧安娜')

    const editLink = screen.getByRole('link', {
      name: '修改「鄧安娜（anna.deng）」的角色',
    })
    await waitFor(() =>
      expect(editLink).not.toHaveAttribute('aria-disabled', 'true'),
    )
    fireEvent.click(editLink)
    expect(
      await screen.findByRole('heading', {
        name: '修改「鄧安娜（anna.deng）」的角色',
      }),
    ).toBeVisible()
    fireEvent.click(screen.getByLabelText('專案工程師'))
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))

    expect(
      await screen.findByText(
        /已將「鄧安娜（anna.deng）」在 DEMO-001 的角色改為「專案工程師」/,
      ),
    ).toBeVisible()
    expect(
      JSON.parse(
        String(calls(fetchMock, 'PUT', /\/members\/.*\/roles$/)[0][1]?.body),
      ),
    ).toEqual({ role_id: roleB.id })
  })

  it('removes a member after confirming', async () => {
    const fetchMock = projectFetch({ office: true, members: [memberAnna] })
    renderAt(path, officeUser)
    await screen.findByText('鄧安娜')

    fireEvent.click(
      screen.getByRole('button', {
        name: '將「鄧安娜（anna.deng）」移出專案',
      }),
    )
    expect(calls(fetchMock, 'DELETE', /\/members\//)).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '確認移出' }))

    expect(await screen.findByText(/已將「.*」移出專案/)).toBeVisible()
    expect(calls(fetchMock, 'DELETE', /\/members\/user-1$/)).toHaveLength(1)
    await waitFor(() => expect(screen.queryByText('鄧安娜')).toBeNull())
    expect(
      screen.getByText('示範內業', { selector: 'p.member-card-name' }),
    ).toBeVisible()
  })

  it('keeps the member list when the candidate list fails', async () => {
    projectFetch({
      office: true,
      members: [memberAnna],
      failWith: {
        match: /\/member-candidates/,
        method: 'GET',
        code: 'internal.error',
        status: 500,
      },
    })
    renderAt(path, officeUser)

    expect(await screen.findByText('鄧安娜')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.getByRole('link', { name: '修改「鄧安娜（anna.deng）」的角色' }),
    ).toBeEnabled()
    await openMemberAddForm()
    await searchMembers()
    expect(await screen.findByText(/無法搜尋成員/)).toBeVisible()
    // 新增表單的角色選擇仍可用；取消後回到原清單。
    expect(within(addForm()).getByLabelText('專案查核人員')).toBeVisible()
    fireEvent.click(screen.getByRole('link', { name: '取消' }))
    expect(await screen.findByRole('heading', { name: '成員' })).toBeVisible()
    expect(
      screen.getByRole('link', { name: '修改「鄧安娜（anna.deng）」的角色' }),
    ).toBeEnabled()
  })

  it('keeps the member list when the role list fails', async () => {
    projectFetch({
      office: true,
      members: [memberAnna],
      failWith: {
        match: /\/assignable-roles/,
        method: 'GET',
        code: 'permission.denied',
        status: 403,
      },
    })
    renderAt(path, officeUser)

    expect(await screen.findByText('鄧安娜')).toBeVisible()
    expect(await screen.findByRole('alert')).toHaveTextContent('無法載入角色')
    expect(screen.getByRole('button', { name: '重新載入' })).toBeVisible()
    // 名稱由成員清單直接帶來，角色清單失敗也不影響顯示。
    expect(screen.getByText('專案查核人員')).toBeVisible()
    expect(screen.queryByText('（角色名稱無法顯示）')).toBeNull()
    expect(screen.queryByRole('combobox', { name: '成員' })).toBeNull()
    expect(
      screen.getByRole('link', { name: '修改「鄧安娜（anna.deng）」的角色' }),
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('retries every failed block with the reload button', async () => {
    let failing = true
    const base = projectFetch({ office: true, members: [memberAnna] })
    const inner = base.getMockImplementation()
    base.mockImplementation(async (input, init) => {
      if (failing && /\/member-candidates/.test(String(input))) {
        return Response.json({ error: { code: 'x' } }, { status: 500 })
      }
      return (inner as NonNullable<typeof inner>)(input, init)
    })
    renderAt(path, officeUser)
    await screen.findByRole('heading', { name: '成員' })
    await openMemberAddForm()
    await searchMembers()
    await screen.findByText(/無法搜尋成員/)

    failing = false
    fireEvent.click(screen.getByRole('button', { name: '重新搜尋' }))
    await waitFor(() => expect(screen.queryByText(/無法搜尋成員/)).toBeNull())
    expect(
      await within(screen.getByRole('combobox', { name: '成員' })).findByText(
        /林鮑伯/,
      ),
    ).toBeInTheDocument()
  })

  it('shows access denied when a non-member roster request returns 403', async () => {
    projectFetch({
      members: [memberAnna],
      failWith: {
        match: /\/projects\/project-1\/members$/,
        method: 'GET',
        code: 'permission.denied',
        status: 403,
      },
    })
    renderAt(path, officeUser)

    expect(
      await screen.findByRole('heading', { name: '無權限', level: 2 }),
    ).toBeVisible()
    expect(await screen.findByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限。如需使用，請洽系統管理員。',
    )
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/welcome',
    )
    expect(screen.queryByRole('button', { name: '加入成員' })).toBeNull()
    expect(screen.queryByRole('link', { name: /修改「/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /移出專案/ })).toBeNull()
    expect(
      screen.queryByRole('button', {
        name: '將「鄧安娜（anna.deng）」移出專案',
      }),
    ).toBeNull()
    expect(screen.queryByText('鄧安娜')).toBeNull()
  })

  it('shows a viewer member the roster without member management actions', async () => {
    const viewer = {
      ...officeUser,
      id: 'viewer-id',
      username: 'demo-viewer',
      name_zh: '查閱人員',
      project_roles: ['viewer'],
    }
    const viewerMember: ProjectMember = {
      ...memberAnna,
      id: 'membership-viewer-id',
      user_id: viewer.id,
      username: viewer.username,
      name_zh: viewer.name_zh,
      role_id: 'viewer',
      role_name: '專案查閱人員',
    }
    const fetchMock = projectFetch({
      members: [viewerMember, memberAnna],
      viewerPermissions: ['project.read'],
    })
    renderAt('/projects/project-1/members', viewer)

    expect(await screen.findByRole('row', { name: /查閱人員/ })).toBeVisible()
    expect(screen.getByText('鄧安娜')).toBeVisible()
    expect(screen.queryByRole('link', { name: '加入成員' })).toBeNull()
    expect(screen.queryByRole('button', { name: /修改「/ })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: '操作' })).toBeNull()
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/assignable-roles'),
      ),
    ).toBe(false)
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/member-candidates'),
      ),
    ).toBe(false)
  })

  it('tells an office user without candidates who to ask', async () => {
    projectFetch({
      office: true,
      members: [
        memberAnna,
        { ...memberAnna, id: 'member-2', user_id: bob.id },
      ],
    })
    renderAt(path, officeUser)
    await screen.findByRole('heading', { name: '成員' })
    await openMemberAddForm()
    await searchMembers()

    expect(await screen.findByText('沒有符合的成員。')).toBeVisible()
    expect(screen.getByText(/需要新增人員請洽系統管理員/)).toBeVisible()
    expect(screen.getByText(/可加入尚未參與這個專案的成員/)).toBeVisible()
    expect(screen.queryByText(/只能加入和你同公司/)).toBeNull()
    // 內業沒有系統管理頁，不放連結。
    expect(screen.queryByRole('link', { name: '帳號' })).toBeNull()
  })
})

// 防連點與輸入法選字的 Enter（#507）。
// 請求還沒回來時再送出只會送一次；選字的 Enter 不送出。
function holdRequests(
  fetchMock: ReturnType<typeof projectFetch>,
  method: string,
  pattern: RegExp,
): Deferred<void> & { requestFinished: Promise<void> } {
  const gate = deferred()
  const requestFinished = deferred<void>()
  const original = fetchMock.getMockImplementation()
  fetchMock.mockImplementation(async (input, init) => {
    if ((init?.method ?? 'GET') === method && pattern.test(String(input))) {
      await gate.promise
    }
    try {
      return await (original as NonNullable<typeof original>)(input, init)
    } finally {
      requestFinished.resolve()
    }
  })
  return { ...gate, requestFinished: requestFinished.promise }
}

function formOf(element: HTMLElement): HTMLFormElement {
  return element.closest('form') as HTMLFormElement
}

describe('project members forms guard (#507)', () => {
  async function fillAdd() {
    await pickMember(bob.id)
    fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
  }

  it('adds one member when Enter is pressed twice quickly', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()
    await fillAdd()
    const gate = holdRequests(fetchMock, 'POST', /\/members$/)
    const form = formOf(addForm())

    fireEvent.submit(form)
    fireEvent.submit(form)
    gate.resolve()

    expect(await screen.findByRole('status')).toHaveTextContent(
      /已將.*加入 DEMO-001/,
    )
    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('accepts another add after a failed one', async () => {
    const fetchMock = projectFetch({
      members: [memberAnna],
      failWith: {
        match: /\/members$/,
        method: 'POST',
        code: 'server.error',
        status: 500,
      },
    })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()
    await fillAdd()
    const form = formOf(addForm())

    fireEvent.submit(form)
    await screen.findByRole('alert')
    fireEvent.submit(form)

    await waitFor(() =>
      expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(2),
    )
  })

  it('does not add when Enter only confirms an IME choice', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    await openMemberAddForm()
    await fillAdd()

    expectImeEnterIgnored(screen.getByRole('combobox', { name: '成員' }))

    expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(0)
  })

  it('saves roles once when Enter is pressed twice quickly', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    fireEvent.click(screen.getByLabelText('專案工程師'))
    const gate = holdRequests(fetchMock, 'PUT', /\/roles$/)
    const form = formOf(screen.getByRole('button', { name: '儲存角色' }))

    fireEvent.submit(form)
    fireEvent.submit(form)
    gate.resolve()

    expect(await screen.findByRole('status')).toHaveTextContent(
      /已將.*在 DEMO-001 的角色改為/,
    )
    expect(calls(fetchMock, 'PUT', /\/roles$/)).toHaveLength(1)
  })

  it('ignores IME Enter when saving roles', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    fireEvent.click(screen.getByRole('link', { name: /修改「.*」的角色/ }))
    fireEvent.click(screen.getByLabelText('專案工程師'))

    expectImeEnterIgnored(screen.getByLabelText('專案工程師'))

    expect(calls(fetchMock, 'PUT', /\/roles$/)).toHaveLength(0)
  })

  it('removes once when the confirm button is clicked twice', async () => {
    const fetchMock = projectFetch({ members: [memberAnna] })
    renderAt('/projects/project-1/members')
    await screen.findByText('鄧安娜')
    fireEvent.click(screen.getByRole('button', { name: /移出專案/ }))
    const gate = holdRequests(fetchMock, 'DELETE', /\/members\//)
    const confirm = screen.getByRole('button', { name: '確認移出' })

    fireEvent.click(confirm)
    fireEvent.click(confirm)
    gate.resolve()

    expect(await screen.findByText('還沒有成員')).toBeVisible()
    expect(calls(fetchMock, 'DELETE', /\/members\//)).toHaveLength(1)
  })

  it('creates through the dedicated page and replaces the form history entry', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/new', adminUser, {
      entries: ['/projects', '/projects/new'],
      index: 1,
    })

    const form = await screen.findByRole('heading', { name: '新增專案' })
    expect(form).toBeVisible()
    expect(screen.getByLabelText(/本公司在這個案子的角色/)).toHaveValue(
      'contractor',
    )
    expect(await screen.findByLabelText(/專案經理/)).toBeVisible()
    fillProjectForm()
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))

    expect(await screen.findByRole('status', { name: '' })).toHaveTextContent(
      '已新增專案「第二示範工程」',
    )
    expect(calls(fetchMock, 'POST', /\/projects$/)).toHaveLength(1)
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      '/projects/project-2',
    )
    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    await waitFor(() =>
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        /^\/projects\/manage$/,
      ),
    )
    expect(screen.queryByRole('heading', { name: '新增專案' })).toBeNull()
  })

  it('新頁首次顯示即返回，不受舊表單或成功訊息清理攔截', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/new', adminUser, {
      entries: ['/projects', '/projects/new'],
      index: 1,
      backOnCreated: true,
    })
    await screen.findByRole('heading', { name: '新增專案' })
    fillProjectForm()
    await waitForNewProjectSubmit()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增專案' }))
    })

    expect(calls(fetchMock, 'POST', /\/projects$/)).toHaveLength(1)
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      /^\/projects\/manage$/,
    )
    expect(screen.queryByRole('heading', { name: '新增專案' })).toBeNull()
  })

  it('gives both Admin and creators one h1 on the new-project page', async () => {
    projectFetch()
    const adminView = renderAt('/projects/new', adminUser)
    await screen.findByRole('heading', { name: '新增專案' })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole('heading', { name: 'Admin', level: 1 }),
    ).toBeVisible()

    adminView.unmount()
    projectFetch()
    renderAt('/projects/new', { ...officeUser, can_create_project: true })
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: '新增專案',
      }),
    ).toBeVisible()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('shows the project edit entry to Admin and scoped editors only', async () => {
    projectFetch({ viewerPermissions: ['project.update'] })
    const adminView = renderAt('/projects/project-1', adminUser)

    expect(
      await screen.findByRole('link', { name: '修改專案' }),
    ).toHaveAttribute('href', '/projects/project-1/edit')

    adminView.unmount()
    projectFetch({ viewerPermissions: ['project.update'] })
    const scopedEditor = { ...officeUser, has_project_access: true }
    const scopedView = renderAt('/projects/project-1', scopedEditor)
    expect(
      await screen.findByRole('link', { name: '修改專案' }),
    ).toHaveAttribute('href', '/projects/project-1/edit')

    scopedView.unmount()
    projectFetch({ viewerPermissions: ['project.read'] })
    const readonlyMember = { ...officeUser, has_project_access: true }
    renderAt('/projects/project-1', readonlyMember)
    await screen.findByRole('heading', { name: '概況' })
    expect(
      screen.queryByRole('link', { name: '修改專案' }),
    ).not.toBeInTheDocument()
  })

  it('edits a project on its route and returns to its safe list target', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/project-1/edit', adminUser, {
      entries: ['/projects', '/projects/project-1/edit'],
      index: 1,
    })

    expect(
      await screen.findByRole('heading', { name: '修改專案' }),
    ).toBeVisible()
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '修改後工程' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    // 儲存後頁面同時有「正在載入相關公司…」這則載入中狀態，只等任一則
    // status 會抓到它；要等儲存結果本身出現，再確認它是 status 通知。
    expect(
      await screen.findByText('專案「修改後工程」已儲存。'),
    ).toHaveAttribute('role', 'status')
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
    expect(screen.getByTestId('member-path')).toHaveTextContent(
      '/projects/project-1',
    )
    fireEvent.click(screen.getByRole('button', { name: '成員頁上一頁' }))
    await waitFor(() =>
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        /^\/projects\/manage$/,
      ),
    )
    expect(screen.queryByRole('heading', { name: /修改專案/ })).toBeNull()
  })

  it('allows scoped project creators and denies unauthorized direct form routes', async () => {
    projectFetch()
    const creator: CurrentUser = {
      ...officeUser,
      can_create_project: true,
    }
    const creatorView = renderAt('/projects/new', creator)
    expect(
      await screen.findByRole('heading', { name: '新增專案' }),
    ).toBeVisible()
    expect(await screen.findByLabelText(/專案經理/)).toBeVisible()
    creatorView.unmount()

    const deniedUser: CurrentUser = {
      ...officeUser,
      has_project_access: true,
    }
    renderAt('/projects/new', deniedUser)
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(screen.queryByLabelText(/專案代號/)).toBeNull()
  })

  it.each(['https://x', '//x', '/roles', 42])(
    'returns to this project for unsafe return target %s',
    async (returnTo) => {
      projectFetch()
      renderAt('/projects/project-1/edit', adminUser, {
        entries: [
          '/projects',
          {
            pathname: '/projects/project-1/edit',
            state: { returnTo },
          },
        ],
        index: 1,
      })
      await screen.findByRole('heading', { name: /修改專案/ })

      fireEvent.click(screen.getByRole('button', { name: '取消' }))
      await screen.findByRole('heading', {
        name: 'DEMO-001｜示範工程',
        level: 1,
      })
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        /^\/projects\/project-1$/,
      )
    },
  )

  it.each(['https://x', '//x', '/roles', 42])(
    'discards unsafe project query state already on the list route %s',
    async (projectQuery) => {
      projectFetch()
      renderAt('/projects', adminUser, {
        entries: [
          {
            pathname: '/projects',
            state: { projectQuery },
          },
        ],
        index: 0,
      })

      expect(await screen.findByLabelText('搜尋專案')).toHaveValue('')
    },
  )

  it('keeps plain project query state already on the list route', async () => {
    projectFetch()
    renderAt('/projects', adminUser, {
      entries: [
        {
          pathname: '/projects',
          state: { projectQuery: '示範' },
        },
      ],
      index: 0,
    })

    expect(await screen.findByLabelText('搜尋專案')).toHaveValue('示範')
  })

  it.each(['https://x', '//x', '/roles', 42])(
    'discards unsafe project query state %s',
    async (projectQuery) => {
      projectFetch()
      renderAt('/projects/project-1/edit', adminUser, {
        entries: [
          '/projects',
          {
            pathname: '/projects/project-1/edit',
            state: {
              returnTo: ROUTES.projectListManage.path,
              returnQuery: projectQuery,
            },
          },
        ],
        index: 1,
      })
      await screen.findByRole('heading', { name: /修改專案/ })

      fireEvent.click(screen.getByRole('button', { name: '取消' }))
      const search = await screen.findByLabelText('搜尋專案')
      await waitFor(() => expect(search).toHaveValue(''))
      expect(screen.getByTestId('member-path')).toHaveTextContent(
        /^\/projects\/manage$/,
      )
    },
  )

  it('explains the report impact of the company role on edit', async () => {
    projectFetch()
    renderAt('/projects/project-1/edit')
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)

    expect(role).toHaveAttribute(
      'aria-describedby',
      'edit-company-role-description',
    )
    expect(
      screen.getByText(
        '選您公司在這個工地的身分，會決定報表種類。同一工地要用另一種身分，請另開專案。',
      ),
    ).toBeVisible()
  })

  it('allows scoped project updates and denies a readonly member edit URL', async () => {
    projectFetch({ viewerPermissions: ['project.update'] })
    const scopedEditor: CurrentUser = {
      ...officeUser,
      has_project_access: true,
    }
    const editor = renderAt('/projects/project-1/edit', scopedEditor)
    expect(
      await screen.findByRole('heading', { name: '修改專案' }),
    ).toBeVisible()
    editor.unmount()

    projectFetch()
    const readonlyMember: CurrentUser = {
      ...officeUser,
      has_project_access: true,
    }
    renderAt('/projects/project-1/edit', readonlyMember)
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('focuses a server field error and keeps the edited draft', async () => {
    const fetchMock = projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: 'validation.failed',
        status: 422,
        fields: [{ path: '/name', code: 'field.too_long' }],
      },
    })
    renderAt('/projects/project-1/edit')
    await screen.findByRole('heading', { name: '修改專案' })
    const name = screen.getByLabelText(/工程名稱/)
    fireEvent.change(name, { target: { value: '保留草稿名稱' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    const summary = await screen.findByRole('alert', {
      name: '請修正以下問題',
    })
    expect(summary).toHaveTextContent('工程名稱')
    expect(
      within(summary).getByRole('link', { name: /工程名稱.*輸入內容太長/ }),
    ).toHaveAttribute('href', '#edit-project-name')
    expect(
      await screen.findByText('輸入內容太長。', {
        selector: '.form-pattern-field-error',
      }),
    ).toBeVisible()
    expect(name).toHaveAttribute('aria-invalid', 'true')
    await waitForFocus(name)
    expect(name).toHaveValue('保留草稿名稱')
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
  })

  it('rejects an invalid project ID before calling a project API', async () => {
    const fetchMock = projectFetch()
    renderAt('/projects/not.a.resource/edit')

    expect(
      await screen.findByRole('heading', { name: '找不到這個專案' }),
    ).toBeVisible()
    expect(
      calls(fetchMock, 'GET', /\/projects\/not\.a\.resource/),
    ).toHaveLength(0)
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('shows the not-found page when project loading returns 404', async () => {
    const fetchMock = projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'GET',
        code: 'project.not_found',
        status: 404,
      },
    })
    renderAt('/projects/project-1/edit')

    expect(
      await screen.findByRole('heading', { name: '找不到這個專案' }),
    ).toBeVisible()
    expect(calls(fetchMock, 'GET', /\/projects\/project-1$/)).toHaveLength(1)
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('denies editing when saving returns 403', async () => {
    const fetchMock = projectFetch({
      failWith: {
        match: /\/projects\/project-1$/,
        method: 'PATCH',
        code: 'permission.denied',
        status: 403,
      },
    })
    renderAt('/projects/project-1/edit')
    await screen.findByRole('heading', { name: '修改專案' })
    fireEvent.change(await screen.findByLabelText(/工程名稱/), {
      target: { value: '權限撤回後的草稿' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))

    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(calls(fetchMock, 'PATCH', /\/projects\/project-1$/)).toHaveLength(1)
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
  })

  it('retries a transient project load error without exposing the form', async () => {
    const fetchMock = projectFetch()
    const fetchImplementation = fetchMock.getMockImplementation()
    let failFirstProjectLoad = true
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (
        failFirstProjectLoad &&
        (init?.method ?? 'GET') === 'GET' &&
        /\/projects\/project-1$/.test(url)
      ) {
        failFirstProjectLoad = false
        return Response.json(
          { error: { code: 'server.error' } },
          { status: 503 },
        )
      }
      return fetchImplementation!(input, init)
    })
    renderAt('/projects/project-1/edit')

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.queryByLabelText(/工程名稱/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))

    expect(
      await screen.findByRole('heading', { name: '修改專案' }),
    ).toBeVisible()
    expect(calls(fetchMock, 'GET', /\/projects\/project-1$/)).toHaveLength(2)
  })
})

describe('B4a 專案清單與流程表單驗收', () => {
  it('每列保留兩個安全動作，開啟後可進入成員與查核項目', async () => {
    projectFetch({
      viewerPermissions: [
        'project.read',
        'project.update',
        'project_member.manage',
        'project_inspection_item.read',
      ],
    })
    renderAt('/projects')
    const name = await screen.findByRole('heading', { name: '示範工程' })
    const row = name.closest('tr')!
    expect(screen.getByRole('table', { name: '專案工作台' })).toBeVisible()
    expect(within(row).getAllByRole('link')).toHaveLength(2)
    fireEvent.click(within(row).getByRole('link', { name: '開啟專案' }))
    await screen.findByRole('heading', { name: '概況' })
    expect(screen.getByRole('link', { name: '成員' })).toHaveAttribute(
      'href',
      '/projects/project-1/members',
    )
    expect(screen.getByRole('link', { name: '檢查表' })).toHaveAttribute(
      'href',
      '/projects/project-1/checklists',
    )
  })

  it('修改操作列位於頁面底部並透過 form 關聯提交', async () => {
    projectFetch()
    renderAt('/projects')
    await screen.findAllByText('示範工程')
    await openProjectEdit()

    const bar = screen.getByRole('group', { name: '專案表單操作' })
    expect(bar.closest('.project-settings-card')).toBeNull()
    expect(bar.parentElement).toHaveClass('project-edit-page')
    expect(bar.parentElement?.lastElementChild).toBe(bar)
    expect(bar).toHaveAttribute('data-desktop-sticky')
    expect(
      within(bar).getByRole('button', { name: '儲存專案' }),
    ).toHaveAttribute('form', 'project-edit-form')
  })

  it('新增表單只有一個底部操作列，欄位必填與下拉語意完整', async () => {
    projectFetch()
    renderAt('/projects/new')
    await screen.findByLabelText(/工程名稱/)
    const bar = screen.getByRole('group', { name: '專案表單操作' })
    expect(bar).toHaveAttribute('data-bottom-bar')
    expect(
      within(bar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['取消', '新增專案'])
    for (const label of [
      /專案代號/,
      /工程名稱/,
      /業主／委託單位/,
      /整體工程地點/,
    ]) {
      expect(screen.getByLabelText(label)).toBeRequired()
      expect(screen.getByLabelText(label)).toHaveAttribute(
        'aria-required',
        'true',
      )
    }
    expect(
      screen.getByRole('combobox', { name: /本公司在這個案子的角色/ }),
    ).toBeRequired()
    fireEvent.click(within(bar).getByRole('button', { name: '取消' }))
    expect(
      await screen.findByRole('table', { name: '專案工作台' }),
    ).toBeVisible()
  })
})

it('B4a 加入成員送出時呈現進行式、busy 與同交易取消停用', async () => {
  const fetchMock = projectFetch({ members: [memberAnna] })
  renderAt('/projects/project-1/members')
  await screen.findByText('鄧安娜')
  await openMemberAddForm()
  await pickMember(bob.id)
  fireEvent.click(within(addForm()).getByLabelText('專案查核人員'))
  const gate = holdRequests(fetchMock, 'POST', /\/members$/)
  const button = within(addForm()).getByRole('button', { name: '加入成員' })
  fireEvent.click(button)
  expect(button).toHaveAttribute('aria-busy', 'true')
  expect(button).toHaveTextContent('正在加入成員…')
  expect(
    within(addForm()).getByRole('link', { name: '取消' }),
  ).toHaveAttribute('aria-disabled', 'true')
  fireEvent.submit(formOf(button))
  gate.resolve()
  expect(await screen.findByRole('status')).toHaveTextContent(
    /已將.*加入 DEMO-001/,
  )
  expect(calls(fetchMock, 'POST', /\/members$/)).toHaveLength(1)
})

describe('R1 兩區草稿保護', () => {
  function setup() {
    const base = projectFetch()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/companies/candidates'))
          return Response.json({
            items: [{ id: 'company-1', name: 'DEMO 公司', is_active: true }],
            next_cursor: null,
          })
        if (
          init?.method === 'PUT' &&
          /\/projects\/[^/]+\/companies$/.test(String(input))
        ) {
          const body = JSON.parse(String(init.body))
          return Response.json({
            revision: body.expected_revision + 1,
            items: body.items.map(
              (row: { role_key: string; company_id: string }) => ({
                ...row,
                company_name: 'DEMO 公司',
                company_is_active: true,
                company_deleted_at: null,
              }),
            ),
          })
        }
        return base(input, init)
      }),
    )
    renderAt('/projects/project-1/edit')
    return base
  }
  it('R1-4 角色確認期間選的公司不會在確認後消失', async () => {
    const fetchMock = setup()
    fireEvent.change(await screen.findByLabelText(/本公司在這個案子的角色/), {
      target: { value: 'supervisor' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    fireEvent.change(await screen.findByLabelText('設計單位'), {
      target: { value: 'company-1' },
    })
    fireEvent.change(within(box).getByLabelText(/變更原因/), {
      target: { value: 'DEMO 原因' },
    })
    fireEvent.click(within(box).getByRole('button', { name: '確認修改角色' }))
    await screen.findByText(/相關公司還沒儲存/)
    expect(calls(fetchMock, 'PATCH', /\/projects\//)).toHaveLength(0)
    expect(screen.getByLabelText('設計單位')).toHaveValue('company-1')
  })
  it('R1-5 每次儲存都聚焦公司卡片旁的未存提醒', async () => {
    setup()
    fireEvent.change(await screen.findByLabelText('設計單位'), {
      target: { value: 'company-1' },
    })
    const submit = screen.getByRole('button', { name: '儲存專案' })
    for (let index = 0; index < 2; index++) {
      submit.focus()
      fireEvent.click(submit)
      const message = await screen.findByText(/相關公司還沒儲存/)
      await waitFor(() =>
        expect(message.closest('[role="alert"]')).toHaveFocus(),
      )
      expect(
        screen.getByRole('region', { name: '專案相關公司' }),
      ).toContainElement(message)
    }
  })
  it('R2-8 公司存好後再改別的角色，不會自己跳出未儲存提醒或搶焦點', async () => {
    setup()
    fireEvent.change(await screen.findByLabelText('設計單位'), {
      target: { value: 'company-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await screen.findByText(/相關公司還沒儲存/)
    fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
    await screen.findByText('專案相關公司已儲存。')
    await waitFor(() =>
      expect(screen.queryByText(/相關公司還沒儲存/)).toBeNull(),
    )
    const owner = screen.getByLabelText('業主')
    owner.focus()
    fireEvent.change(owner, { target: { value: 'company-1' } })
    expect(screen.queryByText(/相關公司還沒儲存/)).toBeNull()
    expect(owner).toHaveFocus()
    // 再按一次儲存專案才重新提醒；存好後再改仍不會自己跳出。
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await screen.findByText(/相關公司還沒儲存/)
    fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
    await waitFor(() =>
      expect(screen.queryByText(/相關公司還沒儲存/)).toBeNull(),
    )
    const supervisor = screen.getByLabelText('監造')
    supervisor.focus()
    fireEvent.change(supervisor, { target: { value: 'company-1' } })
    expect(screen.queryByText(/相關公司還沒儲存/)).toBeNull()
    expect(supervisor).toHaveFocus()
  })
  it('R2-8 改回原值後再改，同樣不會自己跳出提醒', async () => {
    setup()
    const designer = await screen.findByLabelText('設計單位')
    fireEvent.change(designer, { target: { value: 'company-1' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    await screen.findByText(/相關公司還沒儲存/)
    fireEvent.change(designer, { target: { value: '' } })
    await waitFor(() =>
      expect(screen.queryByText(/相關公司還沒儲存/)).toBeNull(),
    )
    fireEvent.change(designer, { target: { value: 'company-1' } })
    expect(screen.queryByText(/相關公司還沒儲存/)).toBeNull()
  })
  it('R2-9 角色確認框留在專案資料卡，頁級儲存可讀取提示，取消後下拉在畫面內', async () => {
    setup()
    const scroll = mockScrollIntoView()
    const role = await screen.findByLabelText(/本公司在這個案子的角色/)
    await waitFor(() => expect(role).toBeEnabled())
    fireEvent.change(role, { target: { value: 'supervisor' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存專案' }))
    const box = await screen.findByRole('group', { name: '修改本公司角色' })
    const projectCard = screen.getByRole('region', { name: '專案資料' })
    const companyCard = screen.getByRole('region', { name: '專案相關公司' })
    expect(projectCard).toContainElement(box)
    expect(companyCard).not.toContainElement(box)
    const actions = screen.getByLabelText('專案表單操作')
    expect(projectCard).not.toContainElement(actions)
    expect(companyCard).not.toContainElement(actions)
    expect(actions.parentElement).toHaveClass('project-edit-page')
    expect(
      box.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const hint = within(projectCard).getByText('請先回答上方的確認')
    expect(projectCard).toContainElement(hint)
    expect(
      screen.getByRole('button', { name: '儲存專案' }),
    ).toHaveAccessibleDescription('請先回答上方的確認')
    scroll.scrollIntoView.mockClear()
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(role).toHaveFocus()
    expect(scroll.scrollIntoView.mock.contexts).toContain(role)
  })
  it('R2 角色下拉按 Enter 不會送出表單', async () => {
    setup()
    const designer = await screen.findByLabelText('設計單位')
    expect(fireEvent.keyDown(designer, { key: 'Enter' })).toBe(false)
    const role = screen.getByLabelText(/本公司在這個案子的角色/)
    expect(fireEvent.keyDown(role, { key: 'Enter' })).toBe(false)
  })
})

describe('R1 結案及封存公司畫面', () => {
  it.each(['CLOSED', 'ARCHIVED'] as const)(
    '%s 按生命週期提供公司操作',
    async (state) => {
      const fetchMock = projectFetch({
        projects: [makeProject({ lifecycle_state: state })],
      })
      renderAt('/projects/project-1/edit')
      const companyArea = await screen.findByRole('region', {
        name: '專案相關公司',
      })
      if (state === 'CLOSED') {
        expect(
          await within(companyArea).findByRole('button', {
            name: '儲存相關公司',
          }),
        ).toBeVisible()
      } else {
        await within(companyArea).findAllByText('未設定')
        expect(
          within(companyArea).queryByRole('button', { name: '儲存相關公司' }),
        ).toBeNull()
      }
      expect(screen.queryByRole('button', { name: '儲存專案' })).toBeNull()
      // 結案／封存的修改頁也要有專案名稱與和入口一致的標題。
      expect(
        screen.getByRole('heading', { level: 1, name: /示範工程/ }),
      ).toBeVisible()
      expect(
        screen.getByRole('heading', {
          level: 2,
          name: state === 'CLOSED' ? '修改相關公司' : '查看相關公司',
        }),
      ).toBeVisible()
      if (state === 'ARCHIVED')
        expect(
          fetchMock.mock.calls.some(([url]) =>
            String(url).includes('/companies/candidates'),
          ),
        ).toBe(false)
    },
  )
})

it('R1 結案後的工程師依公司能力旗標編輯，不依已移除的專案修改碼', async () => {
  const base = projectFetch({
    projects: [makeProject({ lifecycle_state: 'CLOSED' })],
    viewerPermissions: ['project.read'],
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await base(input, init)
      if (String(input).endsWith('/workflow-summary')) {
        return Response.json({
          ...(await response.json()),
          can_update_companies: true,
        })
      }
      return response
    }),
  )
  renderAt('/projects/project-1/edit', officeUser)
  expect(
    await screen.findByRole('button', { name: '儲存相關公司' }),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '儲存專案' })).toBeNull()
})

it('R1 非 Admin 封存專案也顯示唯讀公司卡片', async () => {
  const fetchMock = projectFetch({
    projects: [makeProject({ lifecycle_state: 'ARCHIVED' })],
    viewerPermissions: ['project.read'],
  })
  renderAt('/projects/project-1/edit', officeUser)
  const area = await screen.findByRole('region', { name: '專案相關公司' })
  await within(area).findAllByText('未設定')
  expect(
    within(area).queryByRole('button', { name: '儲存相關公司' }),
  ).toBeNull()
  expect(
    fetchMock.mock.calls.some(([url]) =>
      String(url).includes('/companies/candidates'),
    ),
  ).toBe(false)
})
