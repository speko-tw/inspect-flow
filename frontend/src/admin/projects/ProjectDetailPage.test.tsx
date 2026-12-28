import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ROLE_LABELS } from '../../terms'
import type { CurrentUser } from '../../auth/api'
import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import ProjectDetailPage from './ProjectDetailPage'
import { ProjectLifecycleContext } from '../projectHome/ProjectSectionShell'
import type { ProjectLifecycleState } from '../../projects/lifecycle'
import { deferred, type Deferred } from '../../testing/submitGuard'

const currentUser: CurrentUser = {
  id: 'user-1',
  username: 'anna.deng',
  email: null,
  name_en: null,
  name_zh: '鄧安娜',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
  must_change_password: false,
  has_office_access: true,
  project_roles: ['manager'],
  has_field_access: false,
  can_inspect_tasks: false,
  has_template_access: false,
  can_create_project: false,
  has_project_access: true,
  extension_1: null,
  extension_2: null,
  mobile: null,
  line_id: null,
  wechat_id: null,
  responsibilities: null,
  management_grants: { people: false, all_projects: false, templates: false },
}

const roleA = {
  id: 'role-a',
  name: '檢視者',
  role_key: 'viewer',
  description: '看進度。',
}
const roleB = {
  id: 'role-b',
  name: '管理者',
  role_key: 'manager',
  description: '管理成員。',
}

// 每位成員只有一個固定角色（DOM-R19）；roleIds 只取第一個。
function createMember(id: string, username: string, roleIds: string[]) {
  const roleId = roleIds[0] ?? null
  return {
    id: `membership-${id}`,
    user_id: id,
    username,
    role_id: roleId,
    role_name: [roleA, roleB].find((role) => role.id === roleId)?.name ?? null,
    name_zh: id === 'user-1' ? '鄧安娜' : '林鮑伯',
    company_id: null,
    company_name: null,
    is_active: true,
    is_deleted: false,
  }
}

function renderMembers(
  failBatch: boolean | 'reason' = false,
  bobRoleIds = ['role-a'],
  active = true,
  reloadGate?: Deferred<void>,
  extraMembers: ReturnType<typeof createMember>[] = [],
) {
  const members = [
    {
      ...createMember('user-1', 'anna.deng', ['role-a']),
      role_id: 'manager',
      role_name: ROLE_LABELS.manager,
    },
    createMember('user-2', 'bob.lin', bobRoleIds),
    ...extraMembers,
  ]
  members[1].is_active = active
  const calls: Array<{ method: string; path: string; body: string }> = []
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://testserver')
      const call = {
        method: init?.method ?? 'GET',
        path: url.pathname,
        body: String(init?.body ?? ''),
      }
      calls.push(call)
      if (call.method === 'GET' && call.path.endsWith('/members')) {
        if (
          calls.filter((item) => item.path.endsWith('/members')).length > 1
        ) {
          await reloadGate?.promise
        }
        return Response.json(members)
      }
      if (call.method === 'DELETE') {
        const index = members.findIndex((member) =>
          call.path.endsWith(`/members/${member.user_id}`),
        )
        if (index !== -1) members.splice(index, 1)
        return new Response(null, { status: 204 })
      }
      if (call.method === 'GET' && call.path.endsWith('/member-candidates')) {
        return Response.json({ items: [], next_cursor: null })
      }
      if (call.method === 'GET' && call.path.endsWith('/assignable-roles'))
        return Response.json({ items: [roleA, roleB], next_cursor: null })
      if (call.path.endsWith('/members:batch-roles')) {
        if (failBatch === 'reason')
          return Response.json(
            {
              error: {
                code: 'request.validation_failed',
                fields: [{ path: '/reason', code: 'field.required' }],
              },
            },
            { status: 422 },
          )
        if (failBatch)
          return Response.json(
            { error: { code: 'request.validation_failed' } },
            { status: 422 },
          )
        const body = JSON.parse(call.body) as {
          items: Array<{ user_id: string; role_id: string }>
        }
        for (const item of body.items) {
          const member = members.find(
            (entry) => entry.user_id === item.user_id,
          )
          if (member) {
            Object.assign(
              member,
              createMember(member.user_id, member.username, [item.role_id]),
            )
          }
        }
        return Response.json({ items: [] })
      }
      return Response.json({})
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <DataMemoryRouter initialEntries={['/projects/project-1/members']}>
      <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
        <Routes>
          <Route
            path="/projects/:projectId/members"
            element={<ProjectDetailPage />}
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  return { calls, members }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('結案與封存專案的成員頁（DOM-R94）', () => {
  function renderAs(state: ProjectLifecycleState, path: string) {
    const members = [
      {
        ...createMember('user-1', 'anna.deng', ['role-a']),
        role_id: 'manager',
        role_name: ROLE_LABELS.manager,
      },
      createMember('user-2', 'bob.lin', ['role-a']),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://testserver')
        if (url.pathname.endsWith('/members')) return Response.json(members)
        if (url.pathname.endsWith('/assignable-roles'))
          return Response.json({ items: [roleA, roleB], next_cursor: null })
        return Response.json({ items: [], next_cursor: null })
      }),
    )
    // 專案經理看不到專案基本資料 API，狀態只來自外層區段殼。
    render(
      <DataMemoryRouter initialEntries={[path]}>
        <CurrentUserProvider value={{ user: currentUser, clear: vi.fn() }}>
          <ProjectLifecycleContext.Provider value={state}>
            <Routes>
              <Route
                path="/projects/:projectId/members"
                element={<ProjectDetailPage />}
              />
              <Route
                path="/projects/:projectId/members/new"
                element={<ProjectDetailPage />}
              />
              <Route
                path="/projects/:projectId/members/:userId/edit"
                element={<ProjectDetailPage />}
              />
            </Routes>
          </ProjectLifecycleContext.Provider>
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
  }

  it.each(['CLOSED', 'ARCHIVED'] as const)(
    '專案經理在%s專案只能查看名冊，沒有任何修改入口',
    async (state) => {
      renderAs(state, '/projects/project-1/members')
      expect(await screen.findByText('林鮑伯')).toBeVisible()
      expect(screen.queryByRole('link', { name: '加入成員' })).toBeNull()
      expect(screen.queryByRole('button', { name: /移出專案/ })).toBeNull()
      expect(screen.queryByRole('link', { name: /修改.*的角色/ })).toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(screen.queryByRole('button', { name: '批次指派角色' })).toBeNull()
      expect(screen.queryByRole('button', { name: /轉移專案經理/ })).toBeNull()
    },
  )

  it.each([
    '/projects/project-1/members/new',
    '/projects/project-1/members/user-2/edit',
  ])('專案已結案時獨立頁 %s 也不開放', async (path) => {
    renderAs('CLOSED', path)
    await waitFor(() => expect(screen.queryByText('載入中…')).toBeNull())
    expect(screen.queryByRole('button', { name: /加入|儲存角色/ })).toBeNull()
    expect(screen.queryByLabelText('專案經理')).toBeNull()
  })

  it('進行中專案維持修改入口', async () => {
    renderAs('ACTIVE', '/projects/project-1/members')
    expect(await screen.findByText('林鮑伯')).toBeVisible()
    expect(screen.getByRole('link', { name: '加入成員' })).toBeVisible()
  })
})

describe('專案成員批次角色（#414）', () => {
  it('依後端刪除欄位顯示佔位，合法 deleted- 帳號仍可操作', async () => {
    const normal = createMember('normal', 'deleted-legitimate', ['role-a'])
    normal.name_zh = '正常示範人員'
    const deleted = {
      ...createMember('gone', 'legacy-account', ['role-a']),
      is_active: false,
      is_deleted: true,
    }
    renderMembers(false, ['role-a'], true, undefined, [normal, deleted])
    const normalRow = (await screen.findByText('正常示範人員')).closest('tr')!
    expect(within(normalRow).getByText(/deleted-legitimate/)).toBeVisible()
    expect(
      within(normalRow).getByRole('button', { name: /移出專案/ }),
    ).toBeEnabled()
    const deletedRow = screen.getByText('已刪除人員').closest('tr')!
    expect(within(deletedRow).queryByRole('link')).not.toBeInTheDocument()
    expect(within(deletedRow).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(deletedRow).queryByRole('button')).not.toBeInTheDocument()
  })

  it.each(['批次改角色', '移出'] as const)(
    '%s 成功後等待重查期間保留成員清單，完成後顯示新資料',
    async (action) => {
      const gate = deferred()
      const { calls } = renderMembers(false, ['role-a'], true, gate)
      const name = await screen.findByText('林鮑伯')
      const card = name.closest('tr')!
      const list = card.parentElement!
      let scrollIntoView: ReturnType<typeof vi.fn> | undefined
      if (action === '批次改角色') {
        fireEvent.click(screen.getByRole('checkbox', { name: /林鮑伯/ }))
        fireEvent.change(await screen.findByLabelText('批次角色'), {
          target: { value: 'role-b' },
        })
        fireEvent.click(
          screen.getByLabelText('我確認要將選取成員指派為專案經理'),
        )
        fireEvent.click(screen.getByRole('button', { name: '批次指派角色' }))
      } else {
        scrollIntoView = vi.fn()
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
          configurable: true,
          value: scrollIntoView,
        })
        fireEvent.click(within(card).getByRole('button', { name: /移出專案/ }))
        fireEvent.click(
          await screen.findByRole('button', { name: '確認移出' }),
        )
      }
      await waitFor(() =>
        expect(
          calls.filter((call) => call.path.endsWith('/members')),
        ).toHaveLength(2),
      )
      expect(screen.queryByText('載入中…')).toBeNull()
      expect(list).toBeVisible()
      expect(name).toBeVisible()
      expect(within(card).getByText('檢視者')).toBeVisible()

      await act(async () => gate.resolve())
      if (action === '批次改角色') {
        expect(await within(card).findByText('管理者')).toBeVisible()
        expect(card.parentElement).toBe(list)
      } else {
        await waitFor(() => expect(screen.queryByText('林鮑伯')).toBeNull())
        expect(screen.getByText('鄧安娜')).toBeVisible()
        expect(list).toBeVisible()
        const notice = screen.getByRole('status')
        expect(notice).toHaveTextContent('已將「林鮑伯（bob.lin）」移出專案。')
        expect(scrollIntoView?.mock.contexts).toContain(notice)
      }
    },
  )

  it('不能勾選停用成員的角色，並說明原因', async () => {
    renderMembers(false, ['role-a'], false)
    expect(
      await screen.findByRole('checkbox', {
        name: /選取 林鮑伯/,
      }),
    ).toBeDisabled()
    expect(screen.getByText('此帳號已停用，不能批次修改角色。')).toBeVisible()
  })

  it('不能選取自己的角色，其他成員可批次指派白名單角色', async () => {
    const { calls } = renderMembers()
    await screen.findByText('林鮑伯')

    expect(screen.getByRole('checkbox', { name: /鄧安娜/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /林鮑伯/ }))
    fireEvent.change(await screen.findByLabelText('批次角色'), {
      target: { value: 'role-b' },
    })
    fireEvent.click(screen.getByLabelText('我確認要將選取成員指派為專案經理'))
    fireEvent.click(
      await screen.findByRole('button', { name: '批次指派角色' }),
    )

    await waitFor(() =>
      expect(
        calls.find((call) => call.path.endsWith('/members:batch-roles')),
      ).toMatchObject({
        method: 'POST',
        body: JSON.stringify({
          items: [{ user_id: 'user-2', role_id: 'role-b' }],
        }),
      }),
    )
  })

  it('批次角色端點失敗時不改畫面角色且保留操作以便重試', async () => {
    const { calls } = renderMembers(true)
    await screen.findByText('林鮑伯')
    fireEvent.click(screen.getByRole('checkbox', { name: /林鮑伯/ }))
    fireEvent.change(await screen.findByLabelText('批次角色'), {
      target: { value: 'role-b' },
    })
    fireEvent.click(screen.getByLabelText('我確認要將選取成員指派為專案經理'))
    fireEvent.click(
      await screen.findByRole('button', { name: '批次指派角色' }),
    )

    const section = screen.getByRole('region', { name: '批次角色操作' })
    const alert = await within(section).findByRole('alert')
    expect(alert).toBeVisible()
    await waitFor(() => expect(alert).toHaveFocus())
    expect(
      within(screen.getByRole('row', { name: /林鮑伯/ })).getByText('檢視者'),
    ).toBeVisible()
    expect(screen.getByRole('checkbox', { name: /林鮑伯/ })).toBeChecked()
    expect(
      calls.filter((call) => call.path.endsWith('/members:batch-roles')),
    ).toHaveLength(1)
  })
  it('Admin 批次降級經理被要求原因時，提示改用「修改角色」', async () => {
    renderMembers('reason')
    await screen.findByText('林鮑伯')
    fireEvent.click(screen.getByRole('checkbox', { name: /林鮑伯/ }))
    fireEvent.change(await screen.findByLabelText('批次角色'), {
      target: { value: 'role-b' },
    })
    fireEvent.click(screen.getByLabelText('我確認要將選取成員指派為專案經理'))
    fireEvent.click(
      await screen.findByRole('button', { name: '批次指派角色' }),
    )

    const section = screen.getByRole('region', { name: '批次角色操作' })
    expect(await within(section).findByRole('alert')).toHaveTextContent(
      '降級專案經理須填寫原因，請改用該成員的「修改角色」。',
    )
    expect(screen.getByRole('checkbox', { name: /林鮑伯/ })).toBeChecked()
  })
})

// UDS-R18：成功後批次列卸載，結果必須接住鍵盤使用者的焦點。
it('批次指派成功後結果捲入視窗並接手焦點', async () => {
  const scrollIntoView = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  renderMembers(false, ['role-b'])
  fireEvent.click(await screen.findByRole('checkbox', { name: /bob.lin/ }))
  fireEvent.change(await screen.findByLabelText('批次角色'), {
    target: { value: 'role-a' },
  })
  const toolbar = screen.getByRole('region', { name: '批次角色操作' })
  const trigger = within(toolbar).getByRole('button', {
    name: '批次指派角色',
  })
  trigger.focus()
  fireEvent.click(trigger)
  const result = await screen.findByRole('status')
  expect(result).toHaveTextContent('指派角色「專案查閱人員」')
  await waitFor(() => expect(result).toHaveFocus())
  expect(scrollIntoView.mock.contexts).toContain(result)
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  expect(screen.queryByRole('region', { name: '批次角色操作' })).toBeNull()
})

function ProjectNoticeDestination() {
  const location = useLocation()
  const state = location.state as { notice?: string } | null
  return <p role="status">{state?.notice}</p>
}

async function openTransferForm() {
  fireEvent.click(
    await screen.findByRole('button', {
      name: '轉移專案經理',
    }),
  )
  return screen.findByRole('combobox', { name: '目前的專案經理' })
}

/** #1081 使用固定角色與有效狀態驗證真實名冊契約。 */
function renderGovernance(
  role: string,
  admin = false,
  route = '/projects/project-1/members',
  transferFailure: string | string[] = '',
  options: { membersFailOnce?: boolean; rolesFailOnce?: boolean } = {},
) {
  const gate = deferred()
  const failures = Array.isArray(transferFailure)
    ? [...transferFailure]
    : [transferFailure]
  const requests: string[] = []
  const calls: Array<{ path: string; body: string }> = []
  let memberRequests = 0
  let roleRequests = 0
  const members = [
    {
      ...createMember('user-1', 'anna.deng', [role]),
      role_name: role,
      is_effectively_active: true,
      company_name: '本公司',
      email: 'roster-private@example.test',
      phone: '0988123456',
    },
    {
      ...createMember('user-2', 'bob.lin', ['viewer']),
      role_name: '專案查閱人員',
      is_effectively_active: true,
    },
    {
      ...createMember('user-3', 'chen', ['manager']),
      name_zh: '陳經理',
      role_name: ROLE_LABELS.manager,
      is_effectively_active: true,
    },
  ]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://testserver').pathname
      requests.push(path)
      if (path.endsWith('/manager-transfer')) {
        calls.push({ path, body: String(init?.body) })
        await gate.promise
        const failure = failures.shift()
        if (failure)
          return Response.json(
            { error: { code: failure } },
            { status: failure.endsWith('_invalid') ? 422 : 409 },
          )
        return Response.json({ items: members })
      }
      if (init?.method && init.method !== 'GET') {
        calls.push({ path, body: String(init.body) })
        return Response.json({ items: [], id: 'added' })
      }
      if (path.endsWith('/users/user-1'))
        return Response.json({ company_name: '本公司' })
      if (path.endsWith('/member-candidates')) {
        return Response.json({
          items: [
            {
              id: 'candidate',
              username: 'outside',
              name_zh: '外公司人員',
              company_name: '其他公司',
            },
            {
              id: 'candidate-2',
              username: 'outside2',
              name_zh: '另一人員',
              company_name: '其他公司',
            },
          ],
          next_cursor: null,
        })
      }
      if (path.endsWith('/members')) {
        memberRequests += 1
        if (options.membersFailOnce && memberRequests === 1)
          return Response.json({}, { status: 500 })
        return Response.json(members)
      }
      if (path.endsWith('/assignable-roles')) {
        roleRequests += 1
        if (options.rolesFailOnce && roleRequests === 1)
          return Response.json({}, { status: 500 })
        return Response.json({
          items: [
            {
              id: 'viewer',
              role_key: 'viewer',
              name: '專案查閱人員',
              description: '只能看',
            },
            {
              id: 'manager',
              role_key: 'manager',
              name: ROLE_LABELS.manager,
              description: '管理成員',
            },
          ],
        })
      }
      if (path === '/api/v1/projects/project-1')
        return Response.json({
          project_code: 'DEMO',
          lifecycle_state: 'ACTIVE',
        })
      return Response.json({})
    }),
  )
  render(
    <DataMemoryRouter initialEntries={[route]}>
      <CurrentUserProvider
        value={{
          user: { ...currentUser, is_admin: admin, project_roles: [role] },
          clear: vi.fn(),
        }}
      >
        <Routes>
          <Route
            path="/projects/:projectId/members/new"
            element={<ProjectDetailPage />}
          />
          <Route
            path="/projects/:projectId/members/:userId/edit"
            element={<ProjectDetailPage />}
          />
          <Route
            path="/projects/:projectId/members"
            element={<ProjectDetailPage />}
          />
          <Route path="/projects" element={<ProjectNoticeDestination />} />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
  return { calls, gate, members, requests }
}

describe('成員治理（#1081）', () => {
  it.each(['new', 'edit'] as const)(
    '%s 名冊載入失敗可重試後顯示表單',
    async (mode) => {
      const route =
        mode === 'new'
          ? '/projects/project-1/members/new'
          : '/projects/project-1/members/user-2/edit'
      const { requests } = renderGovernance('manager', false, route, '', {
        membersFailOnce: true,
      })
      expect(await screen.findByText(/無法載入成員：/)).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
      if (mode === 'new') {
        expect(
          await screen.findByRole('heading', { name: '加入成員' }),
        ).toBeVisible()
        expect(
          await screen.findByRole('radio', { name: ROLE_LABELS.manager }),
        ).toBeVisible()
      } else {
        expect(
          await screen.findByRole('heading', { name: /修改「/ }),
        ).toBeVisible()
        expect(
          await screen.findByRole('radio', { name: ROLE_LABELS.manager }),
        ).toBeVisible()
      }
      expect(
        requests.filter((path) => path.endsWith('/members')),
      ).toHaveLength(2)
    },
  )

  it.each(['user-1', 'user-2', 'inactive-user-2'] as const)(
    '轉移確認期間來源或接任者 %s 消失後關閉確認',
    async (removedUserId) => {
      const { members } = renderGovernance(
        'manager',
        false,
        '/projects/project-1/members',
        '',
        { rolesFailOnce: true },
      )
      const source = await openTransferForm()
      fireEvent.change(source, { target: { value: 'user-1' } })
      fireEvent.change(screen.getByLabelText('新的專案經理'), {
        target: { value: 'user-2' },
      })
      fireEvent.click(screen.getByRole('button', { name: '轉移專案經理' }))
      expect(screen.getByRole('button', { name: '確認轉移' })).toBeVisible()
      expect(screen.getByText(/新的專案經理：林鮑伯（bob.lin）/)).toBeVisible()

      if (removedUserId === 'inactive-user-2') {
        members.find(
          (member) => member.user_id === 'user-2',
        )!.is_effectively_active = false
      } else {
        members.splice(
          members.findIndex((member) => member.user_id === removedUserId),
          1,
        )
      }
      expect(await screen.findByText(/無法載入角色：/)).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: '確認轉移' })).toBeNull(),
      )
      expect(await screen.findByText('陳經理')).toBeVisible()
      if (removedUserId === 'user-2')
        expect(screen.queryByText('林鮑伯')).toBeNull()
      if (removedUserId === 'inactive-user-2') {
        const submit = screen.getByRole('button', {
          name: '轉移專案經理',
        })
        expect(submit).toBeDisabled()
        expect(submit).toHaveAccessibleDescription('請選擇新的專案經理。')
      }
      expect(screen.queryByRole('alert')).toBeNull()
    },
  )

  it.each(['viewer', 'inspector', 'engineer', 'manager', 'admin'])(
    '%s 可讀名冊，只有經理與系統管理員可操作',
    async (identity) => {
      const { requests } = renderGovernance(
        identity === 'admin' ? 'viewer' : identity,
        identity === 'admin',
      )
      expect(await screen.findByText('林鮑伯')).toBeVisible()
      const bobRow = screen.getByText('林鮑伯').closest('tr')!
      expect(within(bobRow).getByText('只能查看，不能修改。')).toBeVisible()
      expect(document.body).not.toHaveTextContent(
        'roster-private@example.test',
      )
      expect(document.body).not.toHaveTextContent('0988123456')
      const manages = ['manager', 'admin'].includes(identity)
      const ownRow = screen.getByText('鄧安娜').closest('tr')!
      if (identity === 'viewer' || identity === 'admin') {
        expect(within(ownRow).getByText('只能查看，不能修改。')).toBeVisible()
      } else {
        expect(within(ownRow).queryByText('只能查看，不能修改。')).toBeNull()
        expect(within(ownRow).queryByText('可執行查核')).toBeNull()
      }
      expect(!!screen.queryByRole('link', { name: '加入成員' })).toBe(manages)
      expect(
        !!screen.queryByRole('button', {
          name: '轉移專案經理',
        }),
      ).toBe(manages)
      if (manages) {
        expect(
          screen.getByRole('link', {
            name: '修改「林鮑伯（bob.lin）」的角色',
          }),
        ).toBeVisible()
        expect(
          screen.getByRole('button', {
            name: '將「林鮑伯（bob.lin）」移出專案',
          }),
        ).toBeVisible()
        fireEvent.click(
          screen.getByRole('checkbox', {
            name: /選取 林鮑伯/,
          }),
        )
        expect(await screen.findByLabelText('批次角色')).toBeVisible()
      } else {
        expect(screen.queryByText('操作')).toBeNull()
        expect(
          screen.queryByText('不能修改自己的角色或把自己移出專案。'),
        ).toBeNull()
        expect(screen.queryByLabelText('批次角色')).toBeNull()
        expect(screen.queryByRole('checkbox')).toBeNull()
        expect(screen.queryByRole('link', { name: /修改.*的角色/ })).toBeNull()
        expect(screen.queryByRole('button', { name: /移出專案/ })).toBeNull()
        expect(screen.queryByText(/無法載入角色/)).toBeNull()
        expect(
          requests.some((path) =>
            /assignable-roles|member-candidates/.test(path),
          ),
        ).toBe(false)
      }
      if (identity === 'manager') {
        expect(
          screen.getByRole('checkbox', { name: /選取 陳經理/ }),
        ).toBeDisabled()
      }
    },
  )

  it('轉移表單收合、展開與缺少接任者提示正確', async () => {
    renderGovernance('manager')
    expect(await screen.findByText('林鮑伯')).toBeVisible()
    expect(screen.queryByLabelText('目前的專案經理')).toBeNull()
    const toggle = screen.getByRole('button', {
      name: '轉移專案經理',
    })
    // 危險操作矩陣：轉移經理會收回原經理的管理權，觸發鈕是紅色外框。
    expect(toggle).toHaveClass('btn-danger-outline')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    const source = await screen.findByRole('combobox', {
      name: '目前的專案經理',
    })
    expect(source).toHaveValue('user-1')
    const submit = screen.getByRole('button', {
      name: '轉移專案經理',
    })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription('請選擇新的專案經理。')
    fireEvent.change(screen.getByLabelText('新的專案經理'), {
      target: { value: 'user-2' },
    })
    fireEvent.click(submit)
    expect(
      await screen.findByRole('button', { name: '確認轉移' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '收起轉移表單' }))
    expect(screen.queryByRole('button', { name: '確認轉移' })).toBeNull()
    fireEvent.click(toggle)
    expect(screen.queryByRole('button', { name: '確認轉移' })).toBeNull()
  })

  it('修改轉移內容撤銷確認；送出時鎖定欄位且只發出一次請求', async () => {
    const { calls, gate, requests } = renderGovernance('manager')
    const source = await openTransferForm()
    const target = screen.getByLabelText('新的專案經理')
    const arrangement = screen.getByLabelText('原經理之後的角色')
    fireEvent.change(source, { target: { value: 'user-1' } })
    fireEvent.change(target, { target: { value: 'user-2' } })
    fireEvent.change(arrangement, { target: { value: 'leave' } })
    fireEvent.click(screen.getByRole('button', { name: '轉移專案經理' }))
    expect(screen.getByRole('button', { name: '確認轉移' })).toBeVisible()
    fireEvent.change(arrangement, { target: { value: 'leave' } })
    expect(screen.queryByRole('button', { name: '確認轉移' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '轉移專案經理' }))
    const confirm = screen.getByRole('button', { name: '確認轉移' })
    expect(confirm).toHaveClass('btn-danger')
    expect(screen.getByText('原經理將退出專案。')).toBeVisible()
    expect(screen.getByText(/新的專案經理：林鮑伯/)).toBeVisible()
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(source).toBeDisabled()
    expect(target).toBeDisabled()
    expect(arrangement).toBeDisabled()
    expect(JSON.parse(calls[0].body)).toMatchObject({
      to_user_id: 'user-2',
      leave_project: true,
    })
    await act(async () => gate.resolve())
    expect(
      await screen.findByText('已轉移專案經理，您已退出專案。'),
    ).toBeVisible()
    expect(requests.filter((path) => path.endsWith('/members'))).toHaveLength(
      1,
    )
  })

  it('轉移失敗後重試成功會清除舊錯誤並重新載入名冊', async () => {
    const { calls, gate, requests } = renderGovernance(
      'manager',
      false,
      '/projects/project-1/members',
      ['project.manager_transfer_invalid', ''],
    )
    const source = await openTransferForm()
    fireEvent.change(source, { target: { value: 'user-1' } })
    fireEvent.change(screen.getByLabelText('新的專案經理'), {
      target: { value: 'user-2' },
    })
    const reloadsBefore = requests.filter((path) =>
      path.endsWith('/members'),
    ).length
    fireEvent.click(screen.getByRole('button', { name: '轉移專案經理' }))
    fireEvent.click(screen.getByRole('button', { name: '確認轉移' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => gate.resolve())
    expect(await screen.findByRole('alert')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '確認轉移' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(await screen.findByText(/已把專案經理交給「.*」/)).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      requests.filter((path) => path.endsWith('/members')).length,
    ).toBeGreaterThan(reloadsBefore)
  })
})

describe('治理確認不可沿用（#1081）', () => {
  it('批次指派經理須確認，角色與成員變動都撤回確認', async () => {
    const { calls } = renderGovernance('manager')
    const pick = await screen.findByRole('checkbox', { name: /選取 林鮑伯/ })
    fireEvent.click(pick)
    const role = await screen.findByLabelText('批次角色')
    fireEvent.change(role, { target: { value: 'manager' } })
    const submit = screen.getByRole('button', { name: '批次指派角色' })
    fireEvent.click(submit)
    expect(
      await screen.findByText('請確認要批次指派專案經理角色。'),
    ).toBeVisible()
    expect(calls).toHaveLength(0)
    const confirmation = () =>
      screen.getByLabelText('我確認要將選取成員指派為專案經理')
    fireEvent.click(confirmation())
    fireEvent.change(role, { target: { value: 'viewer' } })
    fireEvent.change(role, { target: { value: 'manager' } })
    expect(confirmation()).not.toBeChecked()
    fireEvent.click(confirmation())
    fireEvent.click(pick)
    fireEvent.click(pick)
    expect(confirmation()).not.toBeChecked()
    fireEvent.click(confirmation())
    fireEvent.click(screen.getByRole('button', { name: '批次指派角色' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(JSON.parse(calls[0].body)).toEqual({
      items: [{ user_id: 'user-2', role_id: 'manager' }],
    })
  })

  it.each(['user-1', 'user-3'])(
    '經理直達 %s 修改網址不會提供表單',
    async (id) => {
      const { calls } = renderGovernance(
        'manager',
        false,
        `/projects/project-1/members/${id}/edit`,
      )
      await screen.findByRole('heading', { name: '無權限' })
      expect(screen.queryByRole('button', { name: '儲存角色' })).toBeNull()
      expect(calls).toHaveLength(0)
    },
  )

  it.each(['viewer', 'inspector', 'engineer'])(
    '%s 直達加入網址不會提供表單',
    async (role) => {
      renderGovernance(role, false, '/projects/project-1/members/new')
      await screen.findByRole('heading', { name: '無權限' })
      expect(screen.queryByRole('button', { name: '加入成員' })).toBeNull()
    },
  )

  it('修改角色給經理須勾確認；改選角色撤回確認', async () => {
    const { calls } = renderGovernance(
      'manager',
      false,
      '/projects/project-1/members/user-2/edit',
    )
    const manager = await screen.findByRole('radio', {
      name: ROLE_LABELS.manager,
    })
    fireEvent.click(manager)
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))
    expect(calls).toHaveLength(0)
    expect(await screen.findByText('請確認要指派專案經理角色。')).toBeVisible()
    const confirmation = screen.getByLabelText('我確認要指派專案經理角色。')
    await waitFor(() => expect(confirmation).toHaveFocus())
    expect(confirmation).toHaveAttribute('aria-invalid', 'true')
    expect(
      document.getElementById(confirmation.getAttribute('aria-describedby')!),
    ).toHaveTextContent('請確認要指派專案經理角色。')
    expect(manager).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(confirmation)
    expect(confirmation).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText('請確認要指派專案經理角色。')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: '專案查閱人員' }))
    fireEvent.click(manager)
    expect(
      screen.getByLabelText('我確認要指派專案經理角色。'),
    ).not.toBeChecked()
    fireEvent.click(screen.getByLabelText('我確認要指派專案經理角色。'))
    fireEvent.click(screen.getByRole('button', { name: '儲存角色' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(JSON.parse(calls[0].body)).toEqual({ role_id: 'manager' })
  })

  it('加入其他公司成員提醒但不阻擋；給經理須另勾確認', async () => {
    const { calls } = renderGovernance(
      'manager',
      false,
      '/projects/project-1/members/new',
    )
    fireEvent.change(await screen.findByLabelText('搜尋成員'), {
      target: { value: '外公' },
    })
    await screen.findByRole('option', { name: /外公司人員/ })
    fireEvent.change(screen.getByRole('combobox', { name: /^成員/ }), {
      target: { value: 'candidate' },
    })
    expect(
      await screen.findByText('此人與您的公司不同，仍可加入專案。'),
    ).toBeVisible()
    fireEvent.click(
      await screen.findByRole('radio', { name: ROLE_LABELS.manager }),
    )
    fireEvent.click(screen.getByRole('button', { name: '加入成員' }))
    expect(calls).toHaveLength(0)
    expect(await screen.findByText('請確認要指派專案經理角色。')).toBeVisible()
    const confirmation = screen.getByLabelText('我確認要指派專案經理角色。')
    await waitFor(() => expect(confirmation).toHaveFocus())
    expect(confirmation).toHaveAttribute('aria-invalid', 'true')
    expect(
      document.getElementById(confirmation.getAttribute('aria-describedby')!),
    ).toHaveTextContent('請確認要指派專案經理角色。')
    expect(
      screen.getByRole('radio', { name: ROLE_LABELS.manager }),
    ).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(confirmation)
    expect(confirmation).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText('請確認要指派專案經理角色。')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '加入成員' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(JSON.parse(calls[0].body)).toEqual({
      user_id: 'candidate',
      role_id: 'manager',
    })
  })

  it('Admin 代轉須填原因，預設原經理改工程師且傳送來源', async () => {
    const { calls, gate } = renderGovernance('viewer', true)
    fireEvent.change(await openTransferForm(), {
      target: { value: 'user-3' },
    })
    fireEvent.change(screen.getByLabelText('新的專案經理'), {
      target: { value: 'user-2' },
    })
    const reason = screen.getByRole('textbox', { name: /代為轉移的原因/ })
    const submit = screen.getByRole('button', { name: '轉移專案經理' })
    expect(submit).toHaveClass('btn-danger-outline')
    expect(submit).toBeDisabled()
    fireEvent.change(reason, { target: { value: '   ' } })
    expect(submit).toBeDisabled()
    expect(calls).toHaveLength(0)
    fireEvent.change(reason, { target: { value: '  人員交接  ' } })
    fireEvent.click(submit)
    expect(screen.getByRole('button', { name: '確認轉移' })).toHaveClass(
      'btn-danger',
    )
    expect(screen.getByText('原經理將改為專案工程師。')).toBeVisible()
    expect(screen.getByText(/原經理：陳經理/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '確認轉移' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(JSON.parse(calls[0].body)).toEqual({
      to_user_id: 'user-2',
      from_user_id: 'user-3',
      previous_manager_role: 'engineer',
      leave_project: false,
      reason: '人員交接',
    })
    await act(async () => gate.resolve())
  })
})

it.each(['viewer', 'inspector', 'engineer'])(
  '%s 直達修改網址不提供表單',
  async (role) => {
    const { calls } = renderGovernance(
      role,
      false,
      '/projects/project-1/members/user-2/edit',
    )
    await screen.findByRole('heading', { name: '無權限' })
    expect(screen.queryByRole('button', { name: '儲存角色' })).toBeNull()
    expect(calls).toHaveLength(0)
  },
)

it.each([
  [
    'project.manager_transfer_invalid',
    '目前或新的專案經理不符合轉移條件，請重新選擇。',
  ],
  [
    'project.manager_already_assigned',
    '這個專案已有啟用中的專案經理，請重新載入名冊。',
  ],
])('轉移遇到 %s 在來源區塊提示且保留輸入', async (code, message) => {
  const { gate } = renderGovernance(
    'manager',
    false,
    '/projects/project-1/members',
    code,
  )
  const source = await openTransferForm()
  const target = screen.getByLabelText('新的專案經理')
  fireEvent.change(source, { target: { value: 'user-1' } })
  fireEvent.change(target, { target: { value: 'user-2' } })
  fireEvent.click(screen.getByRole('button', { name: '轉移專案經理' }))
  fireEvent.click(screen.getByRole('button', { name: '確認轉移' }))
  await act(async () => gate.resolve())
  const section = screen.getByRole('region', { name: '轉移專案經理' })
  expect(await within(section).findByRole('alert')).toHaveTextContent(message)
  expect(source).toHaveValue('user-1')
  expect(target).toHaveValue('user-2')
  expect(screen.queryByText(/已把專案經理交給/)).toBeNull()
})

describe('成員頁用詞與名冊（SHT-AC88、SHT-AC90）', () => {
  it('保留公司欄並以共用名稱顯示經理，名冊先於轉移表單', async () => {
    renderGovernance('manager')
    const table = await screen.findByRole('table', { name: '專案成員' })
    expect(
      within(table).getByRole('columnheader', { name: '公司' }),
    ).toBeVisible()
    expect(within(table).getByText('本公司')).toBeVisible()
    expect(within(table).getAllByText(ROLE_LABELS.manager)).toHaveLength(2)
    const transfer = screen.getByRole('region', { name: '轉移專案經理' })
    expect(
      table.compareDocumentPosition(transfer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('角色表單與送出摘要使用同一個共用角色名稱', async () => {
    renderGovernance('manager', true, '/projects/project-1/members/new')
    fireEvent.click(
      await screen.findByRole('radio', {
        name: ROLE_LABELS.manager,
      }),
    )
    expect(
      screen.getByText(/將以「專案經理（工地經理）」加入 DEMO/),
    ).toBeVisible()
    expect(screen.queryByRole('radio', { name: '專案經理' })).toBeNull()
  })
})

it.each(Object.entries(ROLE_LABELS))(
  'SHT-AC88：名冊的 %s 角色使用共用名稱',
  async (key, name) => {
    renderGovernance(key)
    const row = (await screen.findByText('鄧安娜')).closest('tr')!
    expect(within(row).getByText(name)).toBeVisible()
  },
)
