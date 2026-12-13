import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Link } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import buttonStyles from '../../components/components.module.css'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import ModulePermissionsPage, {
  projectMemberRoleDiagnostic,
} from './ModulePermissionsPage'

const currentUserMock = vi.hoisted(() => vi.fn())

vi.mock('../../auth/useCurrentUser', () => ({
  useCurrentUser: currentUserMock,
}))

interface FixtureOptions {
  permissionCodes?: string[]
  failBundleOnce?: boolean
  failRevokeOnce?: boolean
  missingBundle?: boolean
  missingRole?: boolean
  openWizard?: boolean
  openWizardRequest?: number
  customOvergrantRole?: boolean
  extraFieldRead?: boolean
  renamedDefaults?: boolean
  tamperedNamedBundle?: boolean
  loseMemberResponseOnce?: boolean
  conflictMembershipState?: 'matching' | 'absent' | 'wrong-role'
  memberRoleIds?: string[]
  failMemberWriteOnce?: boolean
  embedded?: boolean
  selectedUserId?: string
  delegateMode?: boolean
  candidateRoleComparison?: boolean
  externalAccount?: boolean
  permissionOptions?: Array<{
    code: string
    module: string
    description: string
  }>
  testNavigation?: boolean
  onTemporaryPassword?: (username: string, password: string) => void
  onTemporaryPasswordVisible?: (visible: boolean) => void
  onRequestTemporaryPasswordLeave?: (action: () => void) => void
  onWizardBackToList?: () => void
  onWizardViewUser?: (id: string) => void
  onCreationComplete?: (created: import('../api').CreatedUser) => void
  failCreate?: boolean
  createUserResponse?: Promise<Response>
  failUserAccess?: boolean
  failUserAccessOnce?: boolean
  failUserCatalogOnce?: boolean
  failPermissionCatalogOnce?: boolean
  userCatalogResponse?: () => Promise<Response>
  permissionCatalogResponse?: () => Promise<Response>
  failCreatorWrite?: boolean
  diagnosticResponse?: () => Promise<Response>
  accessResponse?: (userId: string) => Promise<Response>
  participationResponse?: (path: string) => Promise<Response>
  bundleApplyResponse?: (path: string) => Promise<Response>
  projectCatalogResponse?: () => Promise<Response>
  bundleCatalogResponse?: () => Promise<Response>
  zeroRevokeImpact?: boolean
}

function permissionPage(options: FixtureOptions = {}) {
  currentUserMock.mockReturnValue({
    user: { id: 'person', is_admin: !options.delegateMode },
    clear: vi.fn(),
  })
  const permissionCodes = [...(options.permissionCodes ?? [])]
  let failBundleOnce = options.failBundleOnce ?? false
  let failRevokeOnce = options.failRevokeOnce ?? false
  let loseMemberResponseOnce = options.loseMemberResponseOnce ?? false
  let memberRoleIds = [...(options.memberRoleIds ?? [])]
  let createdMemberRoleIds: string[] | null = null
  let failMemberWriteOnce = options.failMemberWriteOnce ?? false
  let failUserAccessOnce = options.failUserAccessOnce ?? false
  let failUserCatalogOnce = options.failUserCatalogOnce ?? false
  let failPermissionCatalogOnce = options.failPermissionCatalogOnce ?? false
  const member = {
    id: 'person',
    username: 'person.one',
    email: 'person@example.test',
    name_zh: '林沐青',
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
  }
  if (options.externalAccount) member.is_external_collaborator = true
  const roles = [
    {
      id: 'current-role',
      name: '目前角色',
      permission_codes: ['project.read', 'project_member.manage'],
      user_count: 0,
      inactive_user_count: 0,
      project_count: 0,
      created_at: '',
      updated_at: '',
      is_assignable: true,
      is_external_allowed: false,
    },
    {
      id: 'office-role',
      name: '專案工程師',
      permission_codes: ['project_member.manage'],
      user_count: 0,
      inactive_user_count: 0,
      project_count: 0,
      created_at: '',
      updated_at: '',
      is_assignable: true,
      is_external_allowed: false,
    },
    {
      id: 'field-role',
      name: '現場工程師',
      permission_codes: [
        'project.read',
        'project_inspection_item.read',
        'project_zone.read',
        'inspection_plan.read',
        'inspection_task.read',
        'inspection_task.inspect',
        'inspection_task.correct',
      ],
      user_count: 0,
      inactive_user_count: 0,
      project_count: 0,
      created_at: '',
      updated_at: '',
      is_assignable: true,
      is_external_allowed: false,
    },
    {
      id: 'viewer-role',
      name: '專案查閱人員',
      permission_codes: [
        'project.read',
        'project_inspection_item.read',
        'project_zone.read',
        'inspection_plan.read',
        'inspection_task.read',
        'evidence.read',
        'inspection_result.read',
      ],
      user_count: 0,
      inactive_user_count: 0,
      project_count: 0,
      created_at: '',
      updated_at: '',
      is_assignable: true,
      is_external_allowed: true,
    },
  ]
  if (options.candidateRoleComparison) {
    roles[0].permission_codes = ['project.read']
    roles[2].permission_codes.push('project_member.manage')
  }
  if (options.customOvergrantRole) {
    roles.push({
      id: 'custom-overgrant',
      name: '自訂查核管理',
      permission_codes: ['inspection_task.read', 'project_member.manage'],
      user_count: 0,
      inactive_user_count: 0,
      project_count: 0,
      created_at: '',
      updated_at: '',
      is_assignable: true,
      is_external_allowed: false,
    })
  }
  if (options.extraFieldRead) {
    const fieldRole = roles.find((role) => role.id === 'field-role')
    fieldRole?.permission_codes.push('unrelated.read')
  }
  const bundles = [
    {
      id: 'manager-bundle',
      name: '公司主管',
      permission_codes: ['project.use', 'all_project_progress.read'],
      created_at: '',
      updated_at: '',
    },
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
    {
      id: 'field-bundle',
      name: '現場工程師常用',
      permission_codes: ['project.use', 'inspection.use'],
      created_at: '',
      updated_at: '',
    },
  ]
  if (options.tamperedNamedBundle) {
    bundles
      .find((bundle) => bundle.id === 'office-bundle')
      ?.permission_codes.push('template.manage')
  }
  if (options.renamedDefaults) {
    const officeBundle = bundles.find(
      (bundle) => bundle.id === 'office-bundle',
    )
    if (officeBundle) officeBundle.name = '內業預設授權組'
    const officeRole = roles.find((role) => role.id === 'office-role')
    if (officeRole) officeRole.name = '專案負責角色'
  }
  const calls: Array<{ path: string; method: string; body: string }> = []
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://test.local')
      const path = url.pathname.replace('/api/v1', '')
      const method = init?.method ?? 'GET'
      const body = String(init?.body ?? '')
      calls.push({ path, method, body })
      if (method === 'GET' && path === '/users') {
        if (failUserCatalogOnce) {
          failUserCatalogOnce = false
          return Response.json(
            { detail: 'users unavailable' },
            { status: 500 },
          )
        }
        return Response.json({ items: [member], next_cursor: null })
      }
      if (method === 'GET' && path === `/users/${member.id}`) {
        return Response.json(member)
      }
      if (method === 'GET' && path === '/users/other') {
        return Response.json({
          ...member,
          id: 'other',
          username: 'other.user',
          name_zh: '另一帳號',
        })
      }
      if (method === 'GET' && path === '/module-delegate/users') {
        if (failUserCatalogOnce) {
          failUserCatalogOnce = false
          return Response.json(
            { detail: 'users unavailable' },
            { status: 500 },
          )
        }
        if (options.userCatalogResponse) {
          return options.userCatalogResponse()
        }
        return Response.json({
          items: [
            {
              id: member.id,
              username: member.username,
              name_zh: member.name_zh,
              is_external_collaborator: member.is_external_collaborator,
            },
            ...(options.delegateMode
              ? [
                  {
                    id: 'candidate',
                    username: 'candidate',
                    name_zh: '候選人',
                    is_external_collaborator: false,
                  },
                ]
              : []),
          ],
          next_cursor: null,
        })
      }
      if (method === 'GET' && path === '/companies') {
        return Response.json({ items: [], next_cursor: null })
      }
      if (method === 'GET' && path === '/module-permissions') {
        if (failPermissionCatalogOnce) {
          failPermissionCatalogOnce = false
          return Response.json(
            { detail: 'permissions unavailable' },
            { status: 500 },
          )
        }
        if (options.permissionCatalogResponse) {
          return options.permissionCatalogResponse()
        }
        return Response.json({
          items:
            options.permissionOptions ??
            (options.delegateMode
              ? [
                  {
                    code: 'project.use',
                    module: 'project',
                    description: '使用專案功能',
                  },
                ]
              : [
                  {
                    code: 'project.use',
                    module: 'project',
                    description: '使用專案功能',
                  },
                  {
                    code: 'inspection.use',
                    module: 'inspection',
                    description: '使用查核功能',
                  },
                  {
                    code: 'project.create',
                    module: 'project',
                    description: '建立專案',
                  },
                  {
                    code: 'template.manage',
                    module: 'template',
                    description: '管理範本庫',
                  },
                ]),
        })
      }
      if (method === 'GET' && path === '/permission-bundles') {
        if (options.bundleCatalogResponse)
          return options.bundleCatalogResponse()
        return Response.json({
          items: options.missingBundle ? [] : bundles,
          next_cursor: null,
        })
      }
      if (method === 'GET' && path === '/roles') {
        return Response.json({
          items: options.missingRole
            ? roles.filter((role) => role.name !== '專案工程師')
            : roles,
          next_cursor: null,
        })
      }
      if (
        method === 'PATCH' &&
        path === '/roles/creator-role' &&
        options.failCreatorWrite
      ) {
        return Response.json(
          { error: { code: 'server.internal_error' } },
          { status: 500 },
        )
      }
      if (method === 'GET' && path === '/roles/creator-role') {
        return Response.json({ role_id: 'office-role' })
      }
      if (method === 'GET' && path === '/projects') {
        if (options.projectCatalogResponse)
          return options.projectCatalogResponse()
        return Response.json({
          items: [
            {
              id: 'project-1',
              project_code: 'DEMO-B',
              name: '示範工程',
            },
          ],
          next_cursor: null,
        })
      }
      if (method === 'GET' && /\/participating-projects$/.test(path)) {
        if (options.participationResponse) {
          return options.participationResponse(path)
        }
        const projectRoles = roles.filter((role) =>
          memberRoleIds.includes(role.id),
        )
        return Response.json({
          items: memberRoleIds.length
            ? [
                {
                  id: 'project-1',
                  project_code: 'PR-1',
                  name: '示範工程',
                  roles: projectRoles.map(({ id, name }) => ({ id, name })),
                },
              ]
            : [],
        })
      }
      if (
        method === 'GET' &&
        /^\/users\/[^/]+\/module-permissions$/.test(path)
      ) {
        const userId = path.split('/')[2]
        if (options.accessResponse) return options.accessResponse(userId)
        if (options.failUserAccess || failUserAccessOnce) {
          failUserAccessOnce = false
          return Response.json({ detail: 'boom' }, { status: 500 })
        }
        return Response.json({
          permission_codes: permissionCodes,
          delegated_modules: [],
        })
      }
      if (
        method === 'GET' &&
        /^\/users\/[^/]+\/effective-access$/.test(path)
      ) {
        if (options.diagnosticResponse && url.searchParams.has('project_id'))
          return options.diagnosticResponse()
        const projectRoles = roles.filter((role) =>
          memberRoleIds.includes(role.id),
        )
        const roleCodes = projectRoles.flatMap((role) => role.permission_codes)
        const rules = [
          {
            action: 'task_list',
            module: 'inspection',
            required_module_codes: ['inspection.use'],
            required_project_codes: ['inspection_task.read'],
          },
          {
            action: 'create_project',
            module: 'project',
            required_module_codes: ['project.create'],
            required_project_codes: [],
          },
          {
            action: 'manage_template_library',
            module: 'template',
            required_module_codes: ['template.manage'],
            required_project_codes: [],
          },
          {
            action: 'manage_project_members',
            module: 'project',
            required_module_codes: ['project.use'],
            required_project_codes: ['project_member.manage'],
          },
        ]
        return Response.json({
          user: { id: 'person', is_active: true, is_admin: false },
          module_permissions: permissionCodes.map((code) => ({
            code,
            module: code.startsWith('inspection')
              ? 'inspection'
              : code.startsWith('template')
                ? 'template'
                : 'project',
            source: 'manual',
          })),
          project_roles: projectRoles.map((role) => ({
            id: role.id,
            name: role.name,
            permission_codes: role.permission_codes,
          })),
          diagnostics: rules.map((rule) => {
            const missingModule = rule.required_module_codes.filter(
              (code) => !permissionCodes.includes(code),
            )
            const missingProject = rule.required_project_codes.filter(
              (code) => !roleCodes.includes(code),
            )
            const missingLayers = [
              ...(missingModule.length ? ['module'] : []),
              ...(missingProject.length ? ['project_role'] : []),
            ]
            return {
              ...rule,
              allowed: missingLayers.length === 0,
              missing_layers: missingLayers,
              missing_codes: [...missingModule, ...missingProject],
            }
          }),
        })
      }
      if (method === 'GET' && path === '/projects/project-1/members') {
        return Response.json([
          ...(memberRoleIds.length || options.memberRoleIds
            ? [{ user_id: 'person', role_ids: memberRoleIds }]
            : []),
          ...(createdMemberRoleIds !== null &&
          options.conflictMembershipState !== 'absent'
            ? [
                {
                  user_id: 'created-person',
                  role_ids:
                    options.conflictMembershipState === 'wrong-role'
                      ? ['different-role']
                      : createdMemberRoleIds,
                },
              ]
            : []),
        ])
      }
      if (method === 'GET' && path.endsWith('/revoke-impact')) {
        return Response.json({
          membership_count: options.zeroRevokeImpact ? 0 : 1,
          projects: options.zeroRevokeImpact
            ? []
            : [{ id: 'project-1', name: '示範工程' }],
          projects_becoming_unmanaged: [],
        })
      }
      if (method === 'POST' && path === '/users') {
        if (options.createUserResponse) return options.createUserResponse
        if (options.failCreate) {
          return Response.json(
            { error: { code: 'user.email_conflict' } },
            { status: 409 },
          )
        }
        const input = JSON.parse(body) as Record<string, unknown>
        return Response.json({
          ...member,
          id: 'created-person',
          username: input.username,
          email: input.email,
          name_zh: input.name_zh,
          is_external_collaborator: input.is_external_collaborator,
          is_admin: input.is_admin,
          temporary_password: 'temporary-secret',
        })
      }
      if (method === 'POST' && path.includes(':apply')) {
        if (options.bundleApplyResponse) {
          return options.bundleApplyResponse(path)
        }
        if (failBundleOnce) {
          failBundleOnce = false
          return Response.json(
            { error: { code: 'permission.bundle_invalid' } },
            { status: 422 },
          )
        }
        const bundleCodes = path.includes('manager-bundle')
          ? ['project.use', 'all_project_progress.read']
          : path.includes('office-bundle')
            ? [
                'project.use',
                'project.create',
                'inspection.use',
                'template.use',
              ]
            : ['project.use', 'inspection.use']
        for (const code of bundleCodes) {
          if (!permissionCodes.includes(code)) permissionCodes.push(code)
        }
        return Response.json({
          user_id: path.split('/')[2],
          granted_codes: permissionCodes,
        })
      }
      if (method === 'PUT' && path.includes('/module-permissions/')) {
        const code = path.split('/').at(-1) ?? ''
        if (!permissionCodes.includes(code)) permissionCodes.push(code)
        return new Response(null, { status: 204 })
      }
      if (method === 'PUT' && path.endsWith('/members/person/roles')) {
        if (failMemberWriteOnce) {
          failMemberWriteOnce = false
          return Response.json(
            { error: { code: 'project.role_not_assignable' } },
            { status: 422 },
          )
        }
        memberRoleIds = (JSON.parse(body) as { role_ids: string[] }).role_ids
        return Response.json({ user_id: 'person', role_ids: memberRoleIds })
      }
      if (method === 'DELETE' && path.includes('/module-permissions/')) {
        if (failRevokeOnce) {
          failRevokeOnce = false
          return Response.json({ detail: '收回暫時失敗' }, { status: 500 })
        }
        const code = path.split('/').at(-1) ?? ''
        const index = permissionCodes.indexOf(code)
        if (index >= 0) permissionCodes.splice(index, 1)
        return new Response(null, { status: 204 })
      }
      if (method === 'PUT' || method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      if (method === 'POST' && path.endsWith('/members')) {
        const input = JSON.parse(body) as {
          user_id: string
          role_ids: string[]
        }
        if (
          input.user_id === 'created-person' &&
          options.loseMemberResponseOnce
        ) {
          if (loseMemberResponseOnce) {
            loseMemberResponseOnce = false
            createdMemberRoleIds = input.role_ids
            throw new TypeError('Failed to fetch')
          }
          return Response.json(
            { error: { code: 'project.member_conflict' } },
            { status: 409 },
          )
        }
        if (input.user_id === 'person') memberRoleIds = input.role_ids
        return Response.json({ id: 'member-1', ...input })
      }
      if (method === 'POST' && path === '/permission-bundles') {
        const input = JSON.parse(body) as {
          name: string
          permission_codes: string[]
        }
        const bundle = {
          id: 'created-bundle',
          ...input,
          created_at: '',
          updated_at: '',
        }
        bundles.push(bundle)
        return Response.json(bundle, { status: 201 })
      }
      if (method === 'PATCH' && path.startsWith('/roles/')) {
        const role = roles.find((item) => item.id === path.split('/')[2])
        if (role) {
          Object.assign(role, JSON.parse(body))
          return Response.json(role)
        }
      }
      return Response.json(
        { error: { code: 'unexpected_request' } },
        { status: 404 },
      )
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  const renderPage = (
    selectedUserId = options.selectedUserId ??
      (options.openWizard === false &&
      options.openWizardRequest === undefined &&
      !options.embedded
        ? 'person'
        : undefined),
  ) => (
    <DataMemoryRouter>
      <>
        <ModulePermissionsPage
          embedded
          openWizardRequest={
            options.openWizardRequest ?? (options.openWizard !== false ? 1 : 0)
          }
          selectedUserId={selectedUserId}
          onTemporaryPassword={options.onTemporaryPassword}
          onTemporaryPasswordVisible={options.onTemporaryPasswordVisible}
          onRequestTemporaryPasswordLeave={
            options.onRequestTemporaryPasswordLeave
          }
          onWizardBackToList={options.onWizardBackToList}
          onWizardViewUser={options.onWizardViewUser}
          onCreationComplete={options.onCreationComplete}
        />
        {options.testNavigation && <Link to="/other">離開精靈</Link>}
      </>
    </DataMemoryRouter>
  )
  const view = render(renderPage())
  return {
    calls,
    fetchMock,
    getPermissionCodes: () => [...permissionCodes],
    rerender: view.rerender,
    rerenderSelectedUser: (userId: string) =>
      view.rerender(renderPage(userId)),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

/** 職務是下拉：以選項文字找到值再切換，與使用者的選法一致。 */
function pickProfile(job: string) {
  const select = screen.getByLabelText('選擇職務')
  const option = within(select).getByRole('option', {
    name: new RegExp(job),
  }) as HTMLOptionElement
  fireEvent.change(select, { target: { value: option.value } })
}

async function chooseProfile(profile: string, projectId?: string) {
  fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
  pickProfile(profile)
  fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
  if (projectId) {
    const projectSelect = screen.getByLabelText('加入專案（可略過）')
    await within(projectSelect).findByRole('option', {
      name: 'DEMO-B／示範工程',
    })
    fireEvent.change(projectSelect, {
      target: { value: projectId },
    })
  }
  fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
}

async function fillIdentity(username: string) {
  fireEvent.change(screen.getByLabelText('帳號名稱'), {
    target: { value: username },
  })
  fireEvent.change(screen.getByLabelText('姓名'), {
    target: { value: '林沐青' },
  })
  fireEvent.change(screen.getByLabelText('電子郵件'), {
    target: { value: `${username}@example.test` },
  })
}

function assignCandidateRole(roleName: string) {
  const chooser = screen.getByRole('region', { name: '可選專案角色' })
  const quickAction = within(chooser).queryByRole('button', {
    name: `補上「${roleName}」角色`,
  })
  if (quickAction) {
    fireEvent.click(quickAction)
    return
  }
  fireEvent.click(
    within(chooser).getByRole('radio', {
      name: new RegExp(roleName),
    }),
  )
  fireEvent.click(
    within(chooser).getByRole('button', { name: '指派所選角色' }),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('ModulePermissionsPage', () => {
  it('uses a neutral member diagnostic when data is missing', () => {
    expect(projectMemberRoleDiagnostic(undefined, '示範工程', [])).toBe(
      '目前的專案角色不能管理成員。',
    )
    expect(projectMemberRoleDiagnostic('林沐青', undefined, [])).toBe(
      '目前的專案角色不能管理成員。',
    )
    expect(projectMemberRoleDiagnostic('林沐青', '示範工程', undefined)).toBe(
      '目前的專案角色不能管理成員。',
    )
  })

  it('帳號能力頁只載入該帳號，診斷出現即載入專案選項', async () => {
    const { calls } = permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person',
    })
    await screen.findByRole('heading', { name: '能做什麼' })

    expect(calls.some((call) => call.path === '/users/person')).toBe(true)
    expect(calls.some((call) => call.path === '/users')).toBe(false)
    expect(calls.some((call) => call.path === '/companies')).toBe(false)
    expect(calls.some((call) => call.path === '/roles')).toBe(false)
    await waitFor(() =>
      expect(calls.filter((call) => call.path === '/projects')).toHaveLength(
        1,
      ),
    )
  })

  it('新增精靈依步驟載入公司、專案與職務選項', async () => {
    const { calls } = permissionPage({
      embedded: true,
      openWizard: false,
      openWizardRequest: 1,
    })
    await screen.findByRole('heading', { name: '帳號資料' })
    await waitFor(() =>
      expect(calls.some((call) => call.path === '/companies')).toBe(true),
    )
    expect(calls.some((call) => call.path === '/users')).toBe(false)
    expect(calls.some((call) => call.path === '/roles')).toBe(false)
    expect(calls.some((call) => call.path === '/projects')).toBe(false)
    expect(calls.some((call) => call.path === '/permission-bundles')).toBe(
      false,
    )

    await fillIdentity('lazy.options')
    // 精靈每一步只有「下一步」是主要按鈕，「上一步」維持次要。
    expect(screen.getByRole('button', { name: /^下一步/ })).toHaveClass(
      buttonStyles.primary,
    )
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(screen.getByRole('button', { name: '上一步' })).not.toHaveClass(
      buttonStyles.primary,
    )
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    await waitFor(() =>
      expect(calls.some((call) => call.path === '/projects')).toBe(true),
    )
    expect(calls.some((call) => call.path === '/roles')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    await waitFor(() =>
      expect(calls.some((call) => call.path === '/roles')).toBe(true),
    )
    expect(calls.some((call) => call.path === '/roles/creator-role')).toBe(
      true,
    )
    expect(calls.some((call) => call.path === '/permission-bundles')).toBe(
      true,
    )
    expect(calls.some((call) => call.path === '/users')).toBe(false)
  })

  it('resets and opens the wizard for each external add-account request', async () => {
    const page = (request: number) => (
      <DataMemoryRouter>
        <ModulePermissionsPage embedded openWizardRequest={request} />
      </DataMemoryRouter>
    )
    const { rerender } = permissionPage({
      openWizard: false,
      embedded: true,
      openWizardRequest: 0,
    })
    expect(screen.queryByRole('heading', { name: '帳號資料' })).toBeNull()

    rerender(page(1))
    await screen.findByRole('heading', { name: '帳號資料' })
    fireEvent.change(screen.getByLabelText('帳號名稱'), {
      target: { value: 'first.draft' },
    })

    rerender(page(2))
    expect(await screen.findByLabelText('帳號名稱')).toHaveValue('')
  })

  it('shows the localized account conflict after a rejected create request', async () => {
    permissionPage({ failCreate: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('conflict.account')
    await chooseProfile('系統管理')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '電子郵件已被使用。',
    )
  })

  it('hands a created account password to the containing admin page', async () => {
    const onTemporaryPassword = vi.fn()
    permissionPage({ onTemporaryPassword })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('handoff.account')
    await chooseProfile('系統管理')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    await waitFor(() =>
      expect(onTemporaryPassword).toHaveBeenCalledWith(
        'handoff.account',
        'temporary-secret',
        'created',
        '林沐青',
      ),
    )
  })

  it('guards an unfinished account wizard from SPA navigation and beforeunload', async () => {
    permissionPage({ testNavigation: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    fireEvent.change(screen.getByLabelText('帳號名稱'), {
      target: { value: 'draft.account' },
    })

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)

    fireEvent.click(screen.getByRole('link', { name: '離開精靈' }))
    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '保留編輯' }))
    expect(screen.getByRole('heading', { name: '帳號資料' })).toBeVisible()
  })

  it('loads only delegated people and permission options for a delegate', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      delegateMode: true,
    })

    await screen.findByRole('heading', { name: '權限' })

    expect(calls.some((call) => call.path === '/module-delegate/users')).toBe(
      true,
    )
    expect(calls.some((call) => call.path === '/users')).toBe(false)
    expect(calls.some((call) => call.path === '/roles')).toBe(false)
    expect(calls.some((call) => call.path === '/permission-bundles')).toBe(
      false,
    )
    expect(
      screen.getByLabelText('使用專案功能').closest('label'),
    ).toBeInTheDocument()
    expect(screen.queryByText('管理查核模組')).toBeNull()
    expect(screen.queryByRole('heading', { name: '能做什麼' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '套用權限組合' })).toBeNull()
    expect(screen.queryByText('角色治理')).toBeNull()
    expect(screen.queryByRole('heading', { name: '角色治理' })).toBeNull()
    expect(screen.queryByLabelText('使用查核功能')).toBeNull()
    expect(screen.queryByRole('heading', { name: '基本資料' })).toBeNull()
    expect(screen.queryByRole('button', { name: '修改資料' })).toBeNull()
    expect(screen.queryByRole('button', { name: '帳號資料' })).toBeNull()
    expect(screen.queryByText('操作紀錄')).toBeNull()
  })

  it('hides module permissions disallowed for external accounts', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      delegateMode: true,
      externalAccount: true,
      permissionOptions: [
        {
          code: 'project.use',
          module: 'project',
          description: '使用專案功能',
        },
        {
          code: 'project.create',
          module: 'project',
          description: '建立專案',
        },
        {
          code: 'template.use',
          module: 'template',
          description: '使用範本功能',
        },
        {
          code: 'template.manage',
          module: 'template',
          description: '管理範本庫',
        },
      ],
    })

    await screen.findByRole('heading', { name: '權限' })

    expect(screen.getByLabelText('使用專案功能')).toBeInTheDocument()
    expect(screen.getByLabelText('使用範本功能')).toBeInTheDocument()
    expect(screen.queryByLabelText('建立專案')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('管理範本庫')).not.toBeInTheDocument()
  })

  it('hides internal permissions until delegated account identity loads', async () => {
    const catalog = deferred<Response>()
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      delegateMode: true,
      externalAccount: true,
      userCatalogResponse: () => catalog.promise,
      permissionOptions: [
        {
          code: 'template.use',
          module: 'template',
          description: '使用範本功能',
        },
        {
          code: 'template.manage',
          module: 'template',
          description: '管理範本庫',
        },
      ],
    })

    await screen.findByRole('heading', { name: '權限' })
    expect(screen.queryByLabelText('管理範本庫')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('使用範本功能')).not.toBeInTheDocument()

    await act(async () => {
      catalog.resolve(
        Response.json({
          items: [
            {
              id: 'person',
              username: 'person.one',
              name_zh: '林沐青',
              is_external_collaborator: true,
            },
          ],
          next_cursor: null,
        }),
      )
    })

    expect(await screen.findByLabelText('使用範本功能')).toBeInTheDocument()
    expect(screen.queryByLabelText('管理範本庫')).not.toBeInTheDocument()
  })

  it('retries a failed delegated account catalog before showing permissions', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      delegateMode: true,
      externalAccount: true,
      failUserCatalogOnce: true,
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '伺服器暫時無法處理，請稍後再試。',
    )
    expect(
      screen.getByRole('button', { name: '重新載入帳號目錄' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('管理範本庫')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重新載入帳號目錄' }))

    expect(await screen.findByLabelText('使用專案功能')).toBeInTheDocument()
    expect(screen.queryByLabelText('管理範本庫')).not.toBeInTheDocument()
  })

  it('shows the named success notice after a delegate explicitly opens access', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      delegateMode: true,
    })
    await screen.findByRole('heading', { name: '權限' })
    expect(screen.getByRole('group', { name: '可開通的功能' })).toBeVisible()
    const checkbox = await screen.findByLabelText('使用專案功能')
    fireEvent.click(checkbox)
    expect(
      calls.filter(
        (call) =>
          call.method === 'PUT' && call.path.includes('/module-permissions/'),
      ),
    ).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '開通所選權限' }))

    expect(
      await within(
        screen.getByRole('region', { name: '權限開通' }),
      ).findByText('已為林沐青開通使用專案功能。'),
    ).toBeVisible()
    expect(
      calls.filter(
        (call) =>
          call.method === 'PUT' &&
          call.path === '/users/person/module-permissions/project.use',
      ),
    ).toHaveLength(1)
    expect(
      calls.filter(
        (call) =>
          call.method === 'GET' &&
          call.path === '/users/person/module-permissions',
      ),
    ).toHaveLength(2)
  })

  it('keeps delegate grant controls disabled when access fails to load', async () => {
    const retryAccess = deferred<Response>()
    let accessRequests = 0
    const { calls } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      delegateMode: true,
      accessResponse: () => {
        accessRequests += 1
        return accessRequests === 1
          ? Promise.resolve(Response.json({ detail: 'boom' }, { status: 500 }))
          : retryAccess.promise
      },
    })
    const delegateCard = screen.getByRole('heading', {
      name: '權限',
    }).parentElement
    expect(delegateCard).not.toBeNull()
    expect(await within(delegateCard!).findByRole('alert')).toBeVisible()
    expect(delegateCard).toHaveTextContent('目前無法載入')
    expect(delegateCard).not.toHaveTextContent('載入中')
    expect(
      within(delegateCard!).getByRole('button', {
        name: '重新載入權限',
      }),
    ).toBeVisible()
    expect(screen.getByLabelText('使用專案功能')).toBeDisabled()
    // 沒有可改的草稿，「開通」按鈕不會出現。
    expect(screen.queryByRole('button', { name: '開通所選權限' })).toBeNull()
    expect(
      calls.filter((call) => call.path === '/users/person/module-permissions'),
    ).toHaveLength(1)
    fireEvent.click(
      within(delegateCard!).getByRole('button', {
        name: '重新載入權限',
      }),
    )
    await waitFor(() => {
      expect(
        calls.filter(
          (call) => call.path === '/users/person/module-permissions',
        ),
      ).toHaveLength(2)
    })
    await act(async () => {
      retryAccess.resolve(
        Response.json({ permission_codes: [], delegated_modules: [] }),
      )
    })
    await waitFor(() => {
      expect(within(delegateCard!).queryByRole('alert')).toBeNull()
      expect(screen.getByLabelText('使用專案功能')).toBeEnabled()
    })
  })

  it('shows a retry state in the admin account capability summary', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      failUserAccess: true,
    })
    const summary = await screen.findByRole('region', {
      name: '帳號能力摘要',
    })
    expect(await within(summary).findByRole('alert')).toBeVisible()
    expect(summary).toHaveTextContent('目前無法載入')
    expect(summary).not.toHaveTextContent('載入中')
    expect(summary).not.toHaveTextContent('尚未開通功能')
    expect(
      within(summary).getByRole('button', {
        name: '重新載入權限',
      }),
    ).toBeVisible()
  })

  it('waits for permission descriptions before rendering an empty summary', async () => {
    const catalog = deferred<Response>()
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      permissionCodes: ['inspection.use'],
      permissionCatalogResponse: () => catalog.promise,
    })

    const summary = screen.getByRole('region', { name: '帳號能力摘要' })
    expect(summary).toHaveTextContent('載入中')
    expect(summary).not.toHaveTextContent('尚未開通功能')
    await act(async () => {
      catalog.resolve(
        Response.json({
          items: [
            {
              code: 'inspection.use',
              module: 'inspection',
              description: '使用查核功能',
            },
          ],
        }),
      )
    })
    expect(
      await within(summary).findByText(/可使用功能：查核功能/),
    ).toBeVisible()
  })

  it('retries only the failed permission catalog and clears its error', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      failPermissionCatalogOnce: true,
    })
    const summary = screen.getByRole('region', { name: '帳號能力摘要' })
    expect(await within(summary).findByRole('alert')).toBeVisible()
    expect(summary).not.toHaveTextContent('尚未開通功能')
    const userAccessCalls = calls.filter((call) =>
      /\/users\/[^/]+\/module-permissions$/.test(call.path),
    ).length
    const userCatalogCalls = calls.filter(
      (call) => call.path === '/users',
    ).length
    fireEvent.click(
      within(summary).getByRole('button', { name: '重新載入權限目錄' }),
    )
    expect(await within(summary).findByText(/尚未開通功能/)).toBeVisible()
    expect(
      calls.filter((call) =>
        /\/users\/[^/]+\/module-permissions$/.test(call.path),
      ),
    ).toHaveLength(userAccessCalls)
    expect(calls.filter((call) => call.path === '/users')).toHaveLength(
      userCatalogCalls,
    )
    expect(within(summary).queryByRole('alert')).toBeNull()
  })

  it('ignores a late permission response after switching accounts', async () => {
    const first = deferred<Response>()
    const { calls, rerenderSelectedUser } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      accessResponse: (userId) =>
        userId === 'person'
          ? first.promise
          : Promise.resolve(
              Response.json({
                permission_codes: ['project.use'],
                delegated_modules: [],
              }),
            ),
    })
    const summary = screen.getByRole('region', { name: '帳號能力摘要' })
    expect(summary).toHaveTextContent('載入中')
    await waitFor(() => {
      expect(
        calls.some((call) => call.path === '/users/person/module-permissions'),
      ).toBe(true)
    })
    rerenderSelectedUser('other')
    await waitFor(() => {
      expect(
        calls.some((call) => call.path === '/users/other/module-permissions'),
      ).toBe(true)
    })
    expect(summary).not.toBeInTheDocument()
    const summaryForB = await screen.findByRole('region', {
      name: '帳號能力摘要',
    })
    expect(
      await within(summaryForB).findByText(/可使用功能：專案功能/),
    ).toBeVisible()
    await act(async () => {
      first.resolve(
        Response.json({
          permission_codes: ['inspection.use'],
          delegated_modules: [],
        }),
      )
    })
    const currentSummary = screen.getByRole('region', {
      name: '帳號能力摘要',
    })
    expect(currentSummary).toHaveTextContent('可使用功能：專案功能')
    expect(currentSummary).not.toHaveTextContent('使用查核功能')
  })

  it('applies a job to an existing person without creating an account', async () => {
    const { calls, getPermissionCodes } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      permissionCodes: ['template.manage'],
      memberRoleIds: ['viewer-role'],
    })

    fireEvent.click(
      await screen.findByRole('button', { name: '重新套用職務' }),
    )
    expect(screen.getByText(/依職務補上功能/)).toBeVisible()
    expect(screen.getByText(/依職務補上功能/)).toHaveTextContent(
      '職務含專案角色',
    )
    expect(screen.getByText(/依職務補上功能/)).toHaveTextContent(
      '不移除既有功能或角色',
    )
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    const projectSelect = screen.getByLabelText('加入專案（可略過）')
    await within(projectSelect).findByRole('option', {
      name: 'DEMO-B／示範工程',
    })
    fireEvent.change(projectSelect, {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    const applyButtons = screen.getAllByRole('button', { name: '套用職務' })
    fireEvent.click(applyButtons[applyButtons.length - 1])

    expect(
      await screen.findByText('林沐青的職務與權限設定已完成。'),
    ).toBeInTheDocument()
    expect(
      calls.some((call) => call.method === 'POST' && call.path === '/users'),
    ).toBe(false)
    const membershipUpdate = calls.find(
      (call) =>
        call.method === 'PUT' &&
        call.path === '/projects/project-1/members/person/roles',
    )
    expect(membershipUpdate?.body).toContain('viewer-role')
    expect(membershipUpdate?.body).toContain('office-role')
    expect(getPermissionCodes()).toEqual(
      expect.arrayContaining([
        'template.manage',
        'project.use',
        'project.create',
        'inspection.use',
        'template.use',
      ]),
    )
    expect(
      calls.some(
        (call) =>
          call.method === 'DELETE' &&
          call.path.includes('/module-permissions/'),
      ),
    ).toBe(false)
  })

  it('rejects an external job for an internal account before any writes', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
    })

    fireEvent.click(
      await screen.findByRole('button', { name: '重新套用職務' }),
    )
    pickProfile('外部協作')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(
      screen.getAllByRole('button', { name: '套用職務' }).at(-1)!,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '帳號外部身分與所選職務不符，未變更權限。',
    )
    expect(calls.some((call) => call.method !== 'GET')).toBe(false)
  })

  it('applies the external job to an imported zero-permission account', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      externalAccount: true,
    })

    fireEvent.click(
      await screen.findByRole('button', { name: '重新套用職務' }),
    )
    pickProfile('外部協作')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(
      screen.getAllByRole('button', { name: '套用職務' }).at(-1)!,
    )

    expect(
      await screen.findByText('林沐青的職務與權限設定已完成。'),
    ).toBeInTheDocument()
    expect(
      calls.some((call) => call.method === 'POST' && call.path === '/users'),
    ).toBe(false)
    expect(
      calls.some((call) =>
        call.path.endsWith('/permission-bundles/field-bundle:apply'),
      ),
    ).toBe(true)
  })

  it('links participation in the account ability summary', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      memberRoleIds: ['viewer-role'],
    })

    const summary = await screen.findByRole('region', {
      name: '帳號能力摘要',
    })
    expect(
      within(summary).getByRole('heading', { name: '參與專案與角色' }),
    ).toBeVisible()
    expect(
      within(summary).queryByRole('heading', { name: '參與專案' }),
    ).toBeNull()
    expect(
      await within(summary).findByRole('link', {
        name: 'PR-1／示範工程',
      }),
    ).toHaveAttribute('href', '/projects/project-1/members')
  })

  it('can retry loading projects in the ability summary', async () => {
    let attempts = 0
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      participationResponse: async () => {
        attempts += 1
        return attempts === 1
          ? Response.json({ error: { code: 'forbidden' } }, { status: 403 })
          : Response.json({
              items: [
                {
                  id: 'project-1',
                  project_code: 'PR-1',
                  name: '示範工程',
                  roles: [],
                },
              ],
            })
      },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '目前無法載入參與專案。',
    )
    const retryButton = screen.getByRole('button', {
      name: '重新載入參與專案',
    })
    fireEvent.click(retryButton)
    expect(
      await screen.findByRole('link', { name: 'PR-1／示範工程' }),
    ).toBeVisible()
    expect(attempts).toBe(2)
  })

  it.each([
    ['task-list', true],
    ['create-project', false],
    ['template', false],
    ['members', true],
  ])(
    'shows a project selector for %s only when the check needs a project',
    async (action, needsProject) => {
      permissionPage({
        openWizard: false,
        embedded: true,
        selectedUserId: 'person',
      })
      const summary = await screen.findByRole('region', {
        name: '帳號能力摘要',
      })
      const heading = within(summary).getByRole('heading', {
        name: '為什麼他不能做這件事？',
      })
      const actionSelect = within(summary).getByLabelText('要檢查的操作')
      fireEvent.change(actionSelect, { target: { value: action } })

      expect(
        Boolean(
          heading.compareDocumentPosition(actionSelect) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ).toBe(true)
      if (needsProject) {
        expect(within(summary).getByLabelText('專案')).toBeVisible()
      } else {
        expect(within(summary).queryByLabelText('專案')).toBeNull()
      }
      const checkButton = within(summary).getByRole('button', {
        name: '檢查帳號權限',
      })
      expect(
        Boolean(
          heading.compareDocumentPosition(checkButton) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ).toBe(true)
    },
  )

  it('uses plain manager and external job descriptions', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('plain.jobs')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))

    const preview = () => document.getElementById('wizard-profile-preview')!
    pickProfile('主管')
    expect(preview()).toHaveTextContent('查看全公司專案進度')
    expect(preview()).not.toHaveTextContent('權限組合')
    expect(preview()).not.toHaveTextContent('外部可用功能')
    pickProfile('外部協作')
    expect(preview()).toHaveTextContent('只看被加入的專案')
    expect(preview()).not.toHaveTextContent('權限組合')
    expect(preview()).not.toHaveTextContent('外部可用功能')
    expect(screen.queryByText(/系統管理者不套用/)).toBeNull()
  })

  it('avoids repeating the account title in the embedded wizard', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      openWizardRequest: 1,
    })

    expect(
      await screen.findByRole('heading', { name: '帳號資料' }),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: '新增帳號' })).toBeNull()
  })

  it('allows previous navigation on steps two through four', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('previous.nav')

    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('職務')
    const stepTwoPrevious = screen.getByRole('button', { name: '上一步' })
    expect(stepTwoPrevious).toBeEnabled()
    fireEvent.click(stepTwoPrevious)
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('帳號資料')

    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('專案')
    const stepThreePrevious = screen.getByRole('button', { name: '上一步' })
    expect(stepThreePrevious).toBeEnabled()
    fireEvent.click(stepThreePrevious)
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('職務')

    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('確認')
    const stepFourPrevious = screen.getByRole('button', { name: '上一步' })
    expect(stepFourPrevious).toBeEnabled()
    fireEvent.click(stepFourPrevious)
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('專案')
  })

  it.each([
    ['系統管理', true, false, null],
    ['主管', false, false, '公司主管'],
    ['內業規劃', false, false, '專案工程師常用'],
    ['現場查核', false, false, '現場工程師常用'],
    ['外部協作', false, true, '現場工程師常用'],
  ])(
    'creates the %s profile with its approved access bundle',
    async (label, isAdmin, isExternal, bundleName) => {
      const { calls } = permissionPage()
      await screen.findByRole('heading', { name: '帳號資料' })
      await fillIdentity(`new.profile${String(label).length}`)
      await chooseProfile(String(label))

      expect(
        screen.getByText(
          (_, element) =>
            element?.textContent ===
            `林沐青將建立為「${String(label)}」帳號。`,
        ),
      ).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

      await waitFor(() => {
        expect(
          calls.some(
            (call) => call.method === 'POST' && call.path === '/users',
          ),
        ).toBe(true)
      })
      const createBody = JSON.parse(
        calls.find((call) => call.path === '/users' && call.method === 'POST')
          ?.body ?? '{}',
      ) as Record<string, unknown>
      expect(createBody.is_admin).toBe(isAdmin)
      expect(createBody.is_external_collaborator).toBe(isExternal)
      const applyCall = calls.find((call) => call.path.includes(':apply'))
      if (bundleName === null) {
        expect(applyCall).toBeUndefined()
      } else {
        const bundleId = {
          公司主管: 'manager-bundle',
          專案工程師常用: 'office-bundle',
          現場工程師常用: 'field-bundle',
        }[String(bundleName)]
        expect(applyCall?.path).toContain(bundleId)
      }
    },
  )

  it('keeps account setup incomplete when the first bundle application fails', async () => {
    const { calls } = permissionPage({ failBundleOnce: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('retry.user')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(await screen.findByText(/帳號已建立；後續權限/)).toBeVisible()
    expect(await screen.findByRole('heading', { name: '確認' })).toBeVisible()
    expect(
      calls.filter((call) => call.path === '/users' && call.method === 'POST'),
    ).toHaveLength(1)
  })

  it('shows progress without partial failure actions while provisioning is pending', async () => {
    const applyStarted = deferred<void>()
    const applyResponse = deferred<Response>()
    permissionPage({
      bundleApplyResponse: async () => {
        applyStarted.resolve()
        return applyResponse.promise
      },
    })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('pending.user')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    await applyStarted.promise
    expect(
      await screen.findByText('正在完成…', { selector: 'p[role="status"]' }),
    ).toBeVisible()
    expect(screen.queryByText(/後續權限或專案加入未完成/)).toBeNull()
    expect(
      screen.queryByRole('button', { name: '重試未完成的步驟' }),
    ).toBeNull()

    await act(async () => {
      applyResponse.resolve(Response.json({ granted_codes: ['project.use'] }))
      await applyResponse.promise
    })
    expect(await screen.findByRole('heading', { name: '已建立帳號：林沐青' }))
  })

  it('retries only unfinished setup steps after account creation', async () => {
    const onTemporaryPasswordVisible = vi.fn()
    const { calls } = permissionPage({
      failBundleOnce: true,
      onTemporaryPasswordVisible,
    })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('retry.only')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(
      await screen.findByRole('button', { name: '重試未完成的步驟' }),
    ).toBeVisible()
    // 按鈕出現不代表被動 effect 已通知密碼可見；等回呼進入終態。
    await waitFor(() => {
      expect(onTemporaryPasswordVisible).toHaveBeenLastCalledWith(true)
    })
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )
    expect(
      calls.filter((call) => call.path === '/users' && call.method === 'POST'),
    ).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '重試未完成的步驟' }))

    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )
    await waitFor(() => {
      expect(onTemporaryPasswordVisible).toHaveBeenLastCalledWith(true)
    })
    expect(
      calls.filter((call) => call.path === '/users' && call.method === 'POST'),
    ).toHaveLength(1)
    expect(calls.filter((call) => call.path.includes(':apply'))).toHaveLength(
      2,
    )
  })

  it('新增另一個帳號要先確認，取消保留密碼，確認後才重設精靈', async () => {
    let confirmedAction: (() => void) | undefined
    const requestLeave = vi.fn((action: () => void) => {
      confirmedAction = action
    })
    permissionPage({ onRequestTemporaryPasswordLeave: requestLeave })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('another.staff')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '新增另一個帳號' }))
    expect(requestLeave).toHaveBeenCalledOnce()
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )
    expect(
      screen.getByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()

    confirmedAction?.()
    expect(
      await screen.findByRole('heading', { name: '帳號資料' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).toBeNull()
  })

  it('回清單要先確認，取消保留密碼，確認後才離開精靈', async () => {
    let confirmedAction: (() => void) | undefined
    const requestLeave = vi.fn((action: () => void) => {
      confirmedAction = action
    })
    const onWizardBackToList = vi.fn()
    permissionPage({
      onRequestTemporaryPasswordLeave: requestLeave,
      onWizardBackToList,
    })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('back.to.list')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '返回帳號清單' }))
    expect(requestLeave).toHaveBeenCalledOnce()
    expect(onWizardBackToList).not.toHaveBeenCalled()
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )

    confirmedAction?.()
    expect(onWizardBackToList).toHaveBeenCalledOnce()
  })

  it('查看能力要先確認，取消保留密碼，確認後才導向帳號能力', async () => {
    let confirmedAction: (() => void) | undefined
    const requestLeave = vi.fn((action: () => void) => {
      confirmedAction = action
    })
    const onWizardViewUser = vi.fn()
    permissionPage({
      onRequestTemporaryPasswordLeave: requestLeave,
      onWizardViewUser,
    })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('view.account')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '查看這個帳號的能力' }))
    expect(requestLeave).toHaveBeenCalledOnce()
    expect(onWizardViewUser).not.toHaveBeenCalled()
    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )

    confirmedAction?.()
    expect(onWizardViewUser).toHaveBeenCalledOnce()
    expect(onWizardViewUser).toHaveBeenCalledWith('created-person')
  })

  it('reconciles a member conflict after the add response is lost', async () => {
    const { calls } = permissionPage({ loseMemberResponseOnce: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('member.retry')
    await chooseProfile('內業規劃', 'project-1')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(
      await screen.findByText(/帳號已建立；後續權限或專案加入未完成/),
    ).toBeVisible()
    expect(
      calls.filter((call) => call.method === 'POST' && call.path === '/users'),
    ).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '重試未完成的步驟' }))

    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()
    expect(
      calls.filter((call) => call.method === 'POST' && call.path === '/users'),
    ).toHaveLength(1)
    expect(
      calls.filter(
        (call) =>
          call.method === 'POST' &&
          call.path === '/projects/project-1/members',
      ),
    ).toHaveLength(2)
    expect(
      calls.some(
        (call) =>
          call.method === 'GET' && call.path === '/projects/project-1/members',
      ),
    ).toBe(true)
  })

  it.each(['absent', 'wrong-role'] as const)(
    'keeps a member conflict incomplete when membership is %s',
    async (conflictMembershipState) => {
      const { calls } = permissionPage({
        loseMemberResponseOnce: true,
        conflictMembershipState,
      })
      await screen.findByRole('heading', { name: '帳號資料' })
      await fillIdentity(`member.${conflictMembershipState}`)
      await chooseProfile('內業規劃', 'project-1')
      fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
      await screen.findByText(/帳號已建立；後續權限或專案加入未完成/)
      fireEvent.click(screen.getByRole('button', { name: '重試未完成的步驟' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        '這個帳號已經是此專案的成員。',
      )
      expect(
        screen.queryByRole('heading', { name: '已建立帳號：林沐青' }),
      ).toBeNull()
      expect(
        calls.filter(
          (call) => call.method === 'POST' && call.path === '/users',
        ),
      ).toHaveLength(1)
    },
  )

  it.each([
    ['權限組合', { missingBundle: true }],
    ['預設專案角色', { missingRole: true }],
  ])('preflights the %s before creating an account', async (_, options) => {
    const { calls } = permissionPage(options)
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('preflight.user')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/無法建立/)
    expect(
      calls.filter((call) => call.path === '/users' && call.method === 'POST'),
    ).toHaveLength(0)
  })

  it('resolves renamed defaults from API identity and permission signature', async () => {
    const { calls } = permissionPage({ renamedDefaults: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('renamed.defaults')
    await chooseProfile('內業規劃', 'project-1')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()
    expect(
      calls.some(
        (call) =>
          call.path ===
          '/users/created-person/permission-bundles/office-bundle:apply',
      ),
    ).toBe(true)
    expect(
      calls.some(
        (call) =>
          call.path === '/projects/project-1/members' &&
          call.method === 'POST' &&
          JSON.parse(call.body).role_ids[0] === 'office-role',
      ),
    ).toBe(true)
  })

  it('rejects a named default bundle with a changed permission signature', async () => {
    const { calls } = permissionPage({ tamperedNamedBundle: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('tampered.bundle')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/無法建立/)
    expect(
      calls.filter((call) => call.path === '/users' && call.method === 'POST'),
    ).toHaveLength(0)
  })

  // #713：第一步缺欄位就按「下一步」，要停在第一步並在欄位旁說明。
  it('stops on step one and marks each missing required field', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })

    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))

    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('帳號資料')
    const summary = screen.getByRole('alert', { name: '請修正以下問題' })
    for (const label of ['帳號名稱', '姓名', '電子郵件']) {
      expect(
        within(summary).getByRole('link', { name: new RegExp(label) }),
      ).toBeVisible()
      const field = screen.getByLabelText(label)
      expect(field).toBeInvalid()
      expect(field).toHaveAccessibleDescription(
        label === '帳號名稱'
          ? `請填寫${label}。 3–32 字，英文字母開頭，可用英文、數字、. _ -；不分大小寫。`
          : `請填寫${label}。`,
      )
    }
    await waitFor(() => expect(summary).toHaveFocus())

    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '林沐青' },
    })
    expect(screen.getByLabelText('姓名')).toBeValid()
    // 補好的欄位要從錯誤摘要消失。
    expect(within(screen.getByRole('alert')).queryByText(/姓名/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('帳號資料')
    expect(screen.getByLabelText('姓名')).toBeValid()
    expect(screen.getByLabelText('帳號名稱')).toBeInvalid()
  })

  it('treats whitespace-only required fields as missing', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('blank.email')
    fireEvent.change(screen.getByLabelText('電子郵件'), {
      target: { value: '   ' },
    })

    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))

    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('帳號資料')
    expect(screen.getByLabelText('電子郵件')).toBeInvalid()
    expect(screen.getByLabelText('帳號名稱')).toBeValid()
  })

  it('places the email field above the optional details', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })

    const email = screen.getByLabelText('電子郵件')
    const details = screen.getByText('更多資料（選填）')
    expect(
      email.compareDocumentPosition(details) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('explains beside the create button why it cannot be pressed', async () => {
    const pending = deferred<Response>()
    const { calls } = permissionPage({ createUserResponse: pending.promise })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('busy.create')
    await chooseProfile('內業規劃')

    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    const button = await screen.findByRole('button', { name: '新增帳號' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('正在建立帳號，請稍候。')
    expect(screen.getByText('正在建立帳號，請稍候。')).toBeVisible()
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1)
  })

  it('shows the temporary password first and only completion actions', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('done.page')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    const password = await screen.findByLabelText('臨時密碼')
    const done = screen.getByRole('region', { name: '建立完成' })
    expect(
      screen.queryByRole('heading', { name: '能做什麼' }),
    ).not.toBeInTheDocument()
    const doneText = done.textContent ?? ''
    expect(doneText.indexOf('臨時密碼')).toBeLessThan(
      doneText.indexOf('的帳號與權限設定已完成'),
    )
    expect(done).toContainElement(password)
    expect(doneText).not.toContain('授權')
    expect(screen.queryByText('進階設定')).not.toBeInTheDocument()
  })

  it('hides advanced settings on the account completion page', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('done.advanced')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    await screen.findByRole('region', { name: '建立完成' })
    expect(screen.queryByText('進階設定')).not.toBeInTheDocument()
  })

  it.each(['現場查核', '外部協作'])(
    'warns on the confirm step when %s has no project yet',
    async (job) => {
      permissionPage()
      await screen.findByRole('heading', { name: '帳號資料' })
      await fillIdentity('no.project')
      await chooseProfile(job)

      expect(screen.getByText('加入專案前看不到任何任務。')).toBeVisible()
    },
  )

  it('omits the no-project warning once a project is chosen or for office jobs', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('with.project')
    await chooseProfile('現場查核', 'project-1')

    expect(
      screen.queryByText('加入專案前看不到任何任務。'),
    ).not.toBeInTheDocument()
  })

  it('shows the temporary password on the completion screen', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('password.user')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )
    expect(screen.getByText(/離開此頁後就看不到這組密碼/)).toBeVisible()
  })

  it('creates a field account, adds it to a project, and shows its password', async () => {
    const { calls } = permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('field.account')
    await chooseProfile('現場查核', 'project-1')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(await screen.findByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )
    expect(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.path === '/projects/project-1/members' &&
          JSON.parse(call.body).role_ids[0] === 'field-role',
      ),
    ).toBe(true)
  })

  it('submits all supported account profile fields from the wizard', async () => {
    const { calls } = permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('profile.fields')
    fireEvent.change(screen.getByLabelText('英文姓名'), {
      target: { value: 'Muqing Lin' },
    })
    fireEvent.change(screen.getByLabelText('部門'), {
      target: { value: '工程部' },
    })
    fireEvent.change(screen.getByLabelText('地點'), {
      target: { value: '台北' },
    })
    fireEvent.change(screen.getByLabelText('工號'), {
      target: { value: 'E-123' },
    })
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    await waitFor(() => {
      const create = calls.find(
        (call) => call.path === '/users' && call.method === 'POST',
      )
      expect(JSON.parse(create?.body ?? '{}')).toMatchObject({
        name_en: 'Muqing Lin',
        department: '工程部',
        location: '台北',
        employee_no: 'E-123',
      })
    })
  })

  it('marks the active step for assistive technology', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })

    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('帳號資料')
    expect(screen.queryByText('尚未開始')).toBeNull()
  })

  it('orders advanced permission groups before delegation', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
    })
    fireEvent.click(await screen.findByText('進階設定'))
    const bundle = await screen.findByRole('heading', {
      name: '套用權限組合',
    })
    const delegation = screen.getByRole('heading', { name: '委派管理' })
    expect(
      Boolean(
        bundle.compareDocumentPosition(delegation) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true)
  })

  it('keeps summary visible and grants advanced', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      permissionCodes: ['project.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    const summaryText = /可使用功能：/
    const capabilitySummary = await screen.findByText(summaryText)
    expect(capabilitySummary).toBeVisible()
    const advancedSummary = screen.getByText('進階設定')
    expect(
      screen
        .getByRole('heading', { name: '能做什麼' })
        .compareDocumentPosition(advancedSummary) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(advancedSummary.closest('details')).not.toHaveAttribute('open')
    const permissionsPanel = screen.getByRole('heading', {
      name: '已設定的權限',
    }).parentElement!
    expect(permissionsPanel).toHaveTextContent(
      '專案內能力請查看「參與專案與角色」。',
    )
    expect(permissionsPanel.closest('details')).not.toHaveAttribute('open')

    fireEvent.click(advancedSummary)
    const grant = within(permissionsPanel).getByRole('checkbox', {
      name: '使用查核功能',
    })
    expect(grant).toBeVisible()
    fireEvent.click(grant)
    await waitFor(() => expect(grant).toBeChecked())
    expect(
      calls.some(
        (call) =>
          call.method === 'PUT' && call.path.endsWith('/inspection.use'),
      ),
    ).toBe(false)
    fireEvent.click(screen.getAllByRole('button', { name: '開通所選權限' })[0])
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.method === 'PUT' && call.path.endsWith('/inspection.use'),
        ),
      ).toBe(true),
    )

    const permission = within(permissionsPanel).getByRole('checkbox', {
      name: '使用專案功能',
    })
    fireEvent.click(permission)
    expect(permission).not.toBeChecked()
    expect(
      calls.some(
        (call) =>
          call.method === 'DELETE' && call.path.endsWith('/project.use'),
      ),
    ).toBe(false)
    fireEvent.click(
      within(permissionsPanel).getByRole('button', { name: '收回所選權限' }),
    )
    expect(
      await screen.findByRole('heading', {
        name: '收回這項權限？',
      }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    await waitFor(() => {
      expect(
        screen.queryByRole('heading', {
          name: '收回這項權限？',
        }),
      ).not.toBeInTheDocument()
    })
    expect(calls.some((call) => call.path.endsWith('/revoke-impact'))).toBe(
      true,
    )
    expect(
      calls.some(
        (call) =>
          call.method === 'DELETE' && call.path.endsWith('/project.use'),
      ),
    ).toBe(false)
  })

  it('diagnoses module and project-role layers before allowing task access', async () => {
    const { calls } = permissionPage({ openWizard: false })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText(/可使用功能：/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))
    expect(await screen.findByText(/缺少查核功能的權限/)).toBeVisible()
    const summary = screen.getByRole('region', {
      name: '為什麼他不能做這件事？',
    })
    expect(within(summary).getByRole('status')).toHaveTextContent(
      '沒有可以查看或執行任務的角色',
    )
    const missingLayer = within(summary)
      .getByRole('button', {
        name: '開通查核功能',
      })
      .closest('li') as HTMLElement
    expect(missingLayer).toHaveTextContent('缺少查核功能')
    fireEvent.click(
      within(missingLayer).getByRole('button', {
        name: '開通查核功能',
      }),
    )
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.method === 'PUT' && call.path.endsWith('/inspection.use'),
        ),
      ).toBe(true)
    })
    expect(
      await within(summary).findByText('已補上功能權限；還缺專案角色。'),
    ).toBeVisible()
    // T6：補上功能後自動重查，無須再按檢查，並只列剩下的角色缺口。
    expect(
      await within(summary).findByText(
        '這個專案裡沒有可以查看或執行任務的角色。',
      ),
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: '前往專案成員設定' }),
    ).toHaveAttribute('href', '/projects/project-1/members')
    assignCandidateRole('現場工程師')
    expect(await screen.findByText(/具備此操作所需的有效權限/)).toBeVisible()
    expect(
      calls.filter((call) => call.path.endsWith('/effective-access')),
    ).toHaveLength(3)
    const memberWrite = calls.find(
      (call) => call.path.endsWith('/members') && call.method === 'POST',
    )
    expect(memberWrite).toBeDefined()
    expect(JSON.parse(memberWrite?.body ?? '{}')).toEqual({
      user_id: 'person',
      role_ids: ['field-role'],
    })
  })

  it('shows the diagnosis result after the check button', async () => {
    permissionPage({ openWizard: false })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText(/可使用功能：/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))

    const result = await screen.findByText(/缺少查核功能的權限/)
    const heading = screen.getByRole('heading', {
      name: '為什麼他不能做這件事？',
    })
    const check = screen.getByRole('button', { name: '檢查帳號權限' })
    const follows = (earlier: Element, later: Element) =>
      Boolean(
        earlier.compareDocumentPosition(later) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    expect(follows(heading, check)).toBe(true)
    expect(follows(check, result)).toBe(true)
  })

  it('never auto-selects a custom role that adds member management', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      customOvergrantRole: true,
      extraFieldRead: true,
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText(/可使用功能：/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))

    expect(
      await screen.findByText(/沒有可以查看或執行任務的角色/),
    ).toBeVisible()
    expect(
      screen.getByRole('region', { name: '帳號能力摘要' }),
    ).toHaveTextContent('可使用功能：查核功能')
    const candidateChooser = screen.getByRole('region', {
      name: '可選專案角色',
    })
    expect(
      within(candidateChooser).getByRole('radio', { name: /現場工程師/ }),
    ).toBeVisible()
    expect(
      within(candidateChooser).getAllByText(/管理專案成員/).length,
    ).toBeGreaterThan(0)
    expect(
      within(candidateChooser).queryByRole('button', {
        name: '補上「現場工程師」角色',
      }),
    ).toBeNull()
    fireEvent.click(
      within(candidateChooser).getByRole('radio', { name: /現場工程師/ }),
    )
    fireEvent.click(
      within(candidateChooser).getByRole('button', { name: '指派所選角色' }),
    )
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.method === 'POST' &&
            call.path.endsWith('/members') &&
            JSON.parse(call.body).role_ids[0] === 'field-role',
        ),
      ).toBe(true)
    })
    expect(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.path.endsWith('/members') &&
          JSON.parse(call.body).role_ids.includes('custom-overgrant'),
      ),
    ).toBe(false)
  })

  it('auto-selects only a unique exact task-list permission role', async () => {
    permissionPage({
      openWizard: false,
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText(/可使用功能：/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))

    expect(
      await screen.findByRole('button', { name: '補上「現場工程師」角色' }),
    ).toBeVisible()
    expect(
      screen.getByRole('region', { name: '帳號能力摘要' }),
    ).toHaveTextContent('可使用功能：查核功能')
    expect(screen.queryByRole('button', { name: '指派所選角色' })).toBeNull()
  })

  it('offers all five jobs without a separate identity step', async () => {
    const { calls } = permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('five.jobs')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))

    for (const job of [
      '系統管理',
      '主管',
      '內業規劃',
      '現場查核',
      '外部協作',
    ]) {
      expect(
        within(screen.getByLabelText('選擇職務')).getByRole('option', {
          name: new RegExp(job),
        }),
      ).toBeInTheDocument()
    }
    // 還沒選時不預設任何職務。
    expect(screen.getByLabelText('選擇職務')).toHaveValue('')
    expect(screen.queryByLabelText('身分')).toBeNull()
    expect(calls.some((call) => call.method === 'POST')).toBe(false)
  })

  it('previews abilities and project role in plain language', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('preview.user')
    await chooseProfile('內業規劃', 'project-1')

    expect(screen.getByRole('region', { name: '可以做' })).toHaveTextContent(
      '建立專案',
    )
    expect(screen.getByRole('region', { name: '可以做' })).toHaveTextContent(
      '在「示範工程」擁有「專案工程師」角色',
    )
    expect(screen.getByRole('region', { name: '不能做' })).toHaveTextContent(
      '查看未授權的專案',
    )
    expect(screen.getByText(/預設專案角色/, { selector: 'p' })).toBeVisible()
    expect(screen.getByText(/預設專案角色「專案工程師」/)).toBeVisible()
  })

  it('assigns Admin the selected project role', async () => {
    const { calls } = permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('admin.new')
    await chooseProfile('系統管理', 'project-1')
    expect(screen.getByText(/預設專案角色「專案工程師」/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    expect(
      await screen.findByRole('heading', { name: '已建立帳號：林沐青' }),
    ).toBeVisible()
    const memberWrite = calls.find(
      (call) => call.path.endsWith('/members') && call.method === 'POST',
    )
    expect(JSON.parse(memberWrite?.body ?? '{}')).toEqual({
      user_id: 'created-person',
      role_ids: ['office-role'],
    })
    expect(calls.some((call) => call.path.includes(':apply'))).toBe(false)
  })

  it('adds a missing role and preserves existing roles', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      memberRoleIds: ['office-role'],
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText(/可使用功能：/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))
    expect(
      await screen.findByText(/沒有可以查看或執行任務的角色/),
    ).toBeVisible()
    assignCandidateRole('現場工程師')
    expect(await screen.findByText(/具備此操作所需的有效權限/)).toBeVisible()

    const write = calls.find(
      (call) => call.method === 'PUT' && call.path.endsWith('/roles'),
    )
    expect(write?.method).toBe('PUT')
    expect(JSON.parse(write?.body ?? '{}')).toEqual({
      role_ids: ['office-role', 'field-role'],
    })
  })

  it('reloads participation after adding a missing role to a member', async () => {
    permissionPage({
      openWizard: false,
      memberRoleIds: ['office-role'],
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    const link = await screen.findByRole('link', { name: 'PR-1／示範工程' })
    expect(link.closest('tr')).toHaveTextContent('專案工程師')
    expect(link.closest('tr')).not.toHaveTextContent('現場工程師')
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))
    expect(
      await screen.findByText(/沒有可以查看或執行任務的角色/),
    ).toBeVisible()
    assignCandidateRole('現場工程師')
    expect(await screen.findByText(/具備此操作所需的有效權限/)).toBeVisible()

    await waitFor(() => {
      const refreshed = screen.getByRole('link', { name: 'PR-1／示範工程' })
      expect(refreshed.closest('tr')).toHaveTextContent(
        '專案工程師、現場工程師',
      )
    })
  })

  it('reloads participation after a first role creates the membership', async () => {
    permissionPage({
      openWizard: false,
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText('還沒有參與的專案')).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))
    expect(
      await screen.findByText(/沒有可以查看或執行任務的角色/),
    ).toBeVisible()
    assignCandidateRole('現場工程師')
    expect(await screen.findByText(/具備此操作所需的有效權限/)).toBeVisible()

    const refreshed = await screen.findByRole('link', {
      name: 'PR-1／示範工程',
    })
    expect(refreshed.closest('tr')).toHaveTextContent('現場工程師')
    expect(screen.queryByText('還沒有參與的專案')).toBeNull()
  })

  it('keeps membership when role assignment fails', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      failMemberWriteOnce: true,
      memberRoleIds: ['office-role'],
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    expect(await screen.findByText(/可使用功能：/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))
    expect(
      await screen.findByText(/沒有可以查看或執行任務的角色/),
    ).toBeVisible()
    assignCandidateRole('現場工程師')

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(
      calls.filter(
        (call) => call.method === 'PUT' && call.path.endsWith('/roles'),
      ),
    ).toHaveLength(1)
    expect(
      screen.getByRole('region', { name: '帳號能力摘要' }),
    ).toHaveTextContent(/PR-1／示範工程.*專案工程師/)
  })

  it('retains direct grants when delegated authority is removed', async () => {
    const { calls } = permissionPage({
      embedded: false,
      openWizard: false,
      selectedUserId: 'person',
      delegateMode: false,
      permissionCodes: ['inspection.use'],
    })
    await screen.findByRole('heading', {
      name: '能做什麼',
    })
    fireEvent.click(screen.getByText('進階設定'))
    const delegation = screen.getByLabelText('可管理專案權限')
    fireEvent.click(delegation)
    await waitFor(() => {
      expect(screen.getByLabelText('可管理專案權限')).toBeChecked()
    })
    fireEvent.click(delegation)
    await waitFor(() => {
      expect(screen.getByLabelText('可管理專案權限')).not.toBeChecked()
    })

    expect(
      calls.some(
        (call) =>
          call.method === 'DELETE' &&
          call.path.includes('/module-delegations/project'),
      ),
    ).toBe(true)
    expect(
      calls.some(
        (call) =>
          call.method === 'DELETE' && call.path.endsWith('/inspection.use'),
      ),
    ).toBe(false)
  })

  it('hides prior participation while the selected account loads', async () => {
    const firstResponse = deferred<Response>()
    const secondResponse = deferred<Response>()
    const { calls, rerenderSelectedUser } = permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person-one',
      participationResponse: (path) =>
        path.includes('person-one')
          ? firstResponse.promise
          : secondResponse.promise,
    })

    await waitFor(() => {
      expect(
        calls.some((call) => call.path.includes('person-one/participating')),
      ).toBe(true)
    })
    rerenderSelectedUser('person-two')

    expect(await screen.findByText('載入參與專案…')).toBeVisible()
    expect(screen.queryByText(/PR-1／示範工程/)).toBeNull()
    await act(async () => {
      secondResponse.resolve(
        Response.json({
          items: [
            {
              id: 'project-two',
              project_code: 'PR-2',
              name: '第二個工程',
              roles: [],
            },
          ],
        }),
      )
    })
    expect(await screen.findByText(/PR-2／第二個工程/)).toBeVisible()

    await act(async () => {
      firstResponse.resolve(
        Response.json({
          items: [
            {
              id: 'project-one',
              project_code: 'PR-1',
              name: '第一個工程',
              roles: [],
            },
          ],
        }),
      )
    })
    expect(screen.queryByText(/PR-1／第一個工程/)).toBeNull()
  })

  it('shows the role-first wizard and plain-language access help', async () => {
    permissionPage()

    expect(
      await screen.findByRole('heading', { name: '帳號資料' }),
    ).toBeVisible()
    expect(screen.queryByText('帳號清單')).toBeNull()
    expect(
      screen
        .getByRole('navigation', { name: '新增帳號步驟' })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent('帳號資料')
  })

  it('compares candidate and current project permissions', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      permissionCodes: ['inspection.use'],
      memberRoleIds: ['current-role'],
      candidateRoleComparison: true,
    })
    fireEvent.change(screen.getByLabelText('要檢查的操作'), {
      target: { value: 'members' },
    })
    const projectSelect = await screen.findByLabelText('專案')
    fireEvent.focus(projectSelect)
    await within(projectSelect).findByRole('option', {
      name: 'DEMO-B／示範工程',
    })
    fireEvent.change(projectSelect, {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))

    expect(
      await screen.findByText(
        '缺少專案管理功能的權限；林沐青在「示範工程」的角色（目前角色）不能管理成員。',
      ),
    ).toBeVisible()
    const chooser = await screen.findByRole('region', {
      name: '可選專案角色',
    })
    const candidate = within(chooser)
      .getByRole('radio', { name: /現場工程師/ })
      .closest('.role-candidate')! as HTMLElement
    expect(candidate).not.toHaveTextContent('角色可用權限')
    expect(
      within(candidate).getByRole('button', {
        name: '查看完整權限（現場工程師比目前多給的能力）',
      }),
    ).toBeVisible()
    const summaries = candidate.querySelectorAll('.role-permission-summary')
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).not.toHaveTextContent('檢視專案基本資料')
  })

  it('shows user and project when no role is assigned', async () => {
    permissionPage({ openWizard: false, memberRoleIds: [] })
    await screen.findByText(/可使用功能：/)
    const area = screen.getByRole('region', {
      name: '為什麼他不能做這件事？',
    })
    fireEvent.change(within(area).getByLabelText('要檢查的操作'), {
      target: { value: 'members' },
    })
    fireEvent.change(within(area).getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))

    expect(await within(area).findByRole('status')).toHaveTextContent(
      '林沐青在「示範工程」尚未被指派角色，所以不能管理成員。',
    )
  })

  it('orders capability summary before advanced settings', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
    })

    await screen.findByRole('region', { name: '帳號能力摘要' })
    const root = document.querySelector('.permission-management')!
    const advanced = root.querySelector('.permission-advanced-settings')
    const capabilities = root.querySelector('.permission-capabilities')
    expect(advanced).not.toBeNull()
    expect(capabilities).not.toBeNull()
    expect(advanced!.compareDocumentPosition(capabilities!)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    )
  })

  it('aligns each permission-bundle apply button in a list row', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
    })
    fireEvent.click(screen.getByText('進階設定', { exact: true }))
    await screen.findAllByRole('button', { name: /^套用(?!職務)/ })

    const bundleButton = screen.getAllByRole('button', {
      name: /^套用(?!職務)/,
    })[0]
    expect(bundleButton.closest('li')).toHaveClass('permission-bundle-row')
  })
})

describe('帳號審查修正（#414）', () => {
  it('同一帳號重新套用職務後查看能力會重新載入並可檢查', async () => {
    const { calls } = permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person',
      permissionCodes: ['project.use'],
    })
    await screen.findByText(/可使用功能：專案功能/)
    const accessCalls = () =>
      calls.filter((c) => c.path === '/users/person/module-permissions').length
    const beforeApply = accessCalls()
    fireEvent.click(screen.getByRole('button', { name: '重新套用職務' }))
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(
      screen.getAllByRole('button', { name: '套用職務' }).at(-1)!,
    )
    await screen.findByText('林沐青的職務與權限設定已完成。')
    await waitFor(() => expect(accessCalls()).toBe(beforeApply + 1))
    const beforeView = accessCalls()
    fireEvent.click(screen.getByRole('button', { name: '查看這個帳號的能力' }))
    const summary = await screen.findByRole('region', { name: '帳號能力摘要' })
    await waitFor(() => expect(summary).not.toHaveTextContent('載入中'))
    expect(summary).toHaveTextContent('可使用功能：專案功能')
    const select = within(summary).getByLabelText('專案')
    await within(select).findByRole('option', {
      name: 'DEMO-B／示範工程',
    })
    fireEvent.change(select, { target: { value: 'project-1' } })
    expect(
      within(summary).getByRole('button', { name: '檢查帳號權限' }),
    ).toBeEnabled()
    expect(accessCalls()).toBe(beforeView + 1)
  })

  it('建立成功但組合失敗時以已知帳號顯示能力，不無限載入', async () => {
    permissionPage({
      embedded: true,
      openWizard: false,
      openWizardRequest: 1,
      failBundleOnce: true,
    })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('partial.summary')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    await screen.findByText(/帳號已建立；後續權限/)
    const summary = screen.getByRole('region', { name: '帳號能力摘要' })
    expect(await within(summary).findByText(/尚未開通功能/)).toBeVisible()
    expect(summary).not.toHaveTextContent('載入中')
    expect(
      screen.getByRole('button', { name: '重試未完成的步驟' }),
    ).toBeVisible()
  })

  it('診斷出現即載入一次專案，等候時有停用的載入選項', async () => {
    const projects = deferred<Response>()
    const { calls } = permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person',
      projectCatalogResponse: () => projects.promise,
    })
    const select = screen.getByLabelText('專案')
    expect(
      await within(select).findByRole('option', { name: '載入專案中…' }),
    ).toBeDisabled()
    expect(select).toBeDisabled()
    await act(async () =>
      projects.resolve(
        Response.json({
          items: [
            {
              id: 'project-1',
              project_code: 'DEMO-B',
              name: '示範工程',
            },
          ],
          next_cursor: null,
        }),
      ),
    )
    expect(
      await within(select).findByRole('option', {
        name: 'DEMO-B／示範工程',
      }),
    ).toBeVisible()
    expect(select).toBeEnabled()
    fireEvent.focus(select)
    fireEvent.blur(select)
    fireEvent.focus(select)
    expect(calls.filter((c) => c.path === '/projects')).toHaveLength(1)
  })

  it('進階設定載入時有提示，重新展開沿用第一次的資料', async () => {
    const bundles = deferred<Response>()
    const { calls } = permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person',
      bundleCatalogResponse: () => bundles.promise,
    })
    const toggle = screen.getByText('進階設定', { exact: true })
    const details = toggle.closest('details')!
    fireEvent.click(toggle)
    expect(await within(details).findByRole('status')).toBeVisible()
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    await act(async () =>
      bundles.resolve(
        Response.json({
          items: [
            {
              id: 'cached',
              name: '快取組合',
              permission_codes: ['project.use'],
            },
          ],
          next_cursor: null,
        }),
      ),
    )
    expect(await within(details).findByText('快取組合')).toBeVisible()
    await waitFor(() =>
      expect(within(details).queryByText('載入中…')).toBeNull(),
    )
    fireEvent.click(toggle)
    await waitFor(() => expect(details).not.toHaveAttribute('open'))
    fireEvent.click(toggle)
    await waitFor(() => expect(details).toHaveAttribute('open'))
    expect(within(details).queryByText('載入中…')).toBeNull()
    expect(calls.filter((c) => c.path === '/permission-bundles')).toHaveLength(
      1,
    )
  })
})

describe('第二輪審查的區塊錯誤恢復（#414）', () => {
  it.each([1, 2])(
    '專案選項失敗 %i 次後重試成功會清除區塊錯誤',
    async (failures) => {
      let attempts = 0
      permissionPage({
        embedded: true,
        openWizard: false,
        selectedUserId: 'person',
        projectCatalogResponse: async () => {
          attempts += 1
          return attempts <= failures
            ? Response.json({ error: { code: 'x' } }, { status: 500 })
            : Response.json({
                items: [
                  {
                    id: 'project-1',
                    project_code: 'DEMO-B',
                    name: '示範工程',
                  },
                ],
                next_cursor: null,
              })
        },
      })
      const summary = await screen.findByRole('region', {
        name: '帳號能力摘要',
      })
      for (let attempt = 0; attempt < failures; attempt += 1) {
        expect(await within(summary).findByRole('alert')).toHaveTextContent(
          '專案選項載入失敗',
        )
        expect(screen.getAllByRole('alert')).toHaveLength(1)
        fireEvent.click(
          within(summary).getByRole('button', {
            name: '重新載入專案選項',
          }),
        )
      }
      expect(
        await within(summary).findByRole('option', {
          name: 'DEMO-B／示範工程',
        }),
      ).toBeVisible()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(attempts).toBe(failures + 1)
    },
  )

  it('進階設定失敗後可在區塊內重試，成功清除錯誤', async () => {
    let attempts = 0
    permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person',
      bundleCatalogResponse: async () => {
        attempts += 1
        return attempts === 1
          ? Response.json({ error: { code: 'x' } }, { status: 500 })
          : Response.json({ items: [], next_cursor: null })
      },
    })
    const toggle = screen.getByText('進階設定', { exact: true })
    const details = toggle.closest('details')!
    fireEvent.click(toggle)
    expect(await within(details).findByRole('alert')).toHaveTextContent(
      '進階設定載入失敗',
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    fireEvent.click(
      within(details).getByRole('button', {
        name: '重新載入進階設定',
      }),
    )
    await waitFor(() => {
      expect(within(details).queryByRole('alert')).toBeNull()
      expect(within(details).queryByText('載入中…')).toBeNull()
    })
    expect(attempts).toBe(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('專案選項失敗不會阻止 embedded 進階設定載入', async () => {
    const { calls } = permissionPage({
      embedded: true,
      openWizard: false,
      selectedUserId: 'person',
      projectCatalogResponse: async () =>
        Response.json({ error: { code: 'x' } }, { status: 500 }),
    })
    const summary = await screen.findByRole('region', { name: '帳號能力摘要' })
    await within(summary).findByRole('alert')
    const toggle = screen.getByText('進階設定', { exact: true })
    const details = toggle.closest('details')!
    fireEvent.click(toggle)
    expect(await within(details).findByText('專案工程師常用')).toBeVisible()
    expect(within(details).queryByRole('alert')).toBeNull()
    expect(within(details).queryByText('載入中…')).toBeNull()
    fireEvent.click(toggle)
    await waitFor(() => expect(details).not.toHaveAttribute('open'))
    fireEvent.click(toggle)
    await waitFor(() => expect(details).toHaveAttribute('open'))
    expect(calls.filter((c) => c.path === '/permission-bundles')).toHaveLength(
      1,
    )
    expect(calls.filter((c) => c.path === '/projects')).toHaveLength(1)
  })
})

describe('#727 診斷錯誤白話', () => {
  it.each([404, 'network'])('診斷 %s 保留修正方向', async (failure) => {
    permissionPage({
      openWizard: false,
      diagnosticResponse: async () => {
        if (failure === 'network') throw new TypeError('Failed to fetch')
        return Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      },
    })
    await screen.findByText(/可使用功能：/)
    await screen.findByText(/可使用功能：/)
    fireEvent.change(await screen.findByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查帳號權限' }))
    const alert = await screen.findByText(
      failure === 404
        ? '他還不是這個專案的成員，請先到專案成員頁加入。'
        : '無法連線到伺服器，請稍後再試。',
      { exact: false },
    )
    expect(alert).not.toHaveTextContent(/API 錯誤|Failed to fetch/)
    if (failure === 404) {
      expect(alert).toHaveTextContent(
        '他還不是這個專案的成員，請先到專案成員頁加入。',
      )
      expect(within(alert).getByRole('link')).toHaveAttribute(
        'href',
        '/projects/project-1/members',
      )
    } else {
      expect(alert).toHaveTextContent(/連線|網路/)
    }
  })
})

describe('#734 T5/T6 診斷區塊與完整缺口', () => {
  async function openDiagnostic() {
    await screen.findByText(/可使用功能：/)
    await screen.findByText(/可使用功能：/)
    const area = screen.getByRole('region', {
      name: '為什麼他不能做這件事？',
    })
    fireEvent.change(within(area).getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
    return area
  }

  it('非成員與未開通查核一起列出；補上功能後只保留成員缺口', async () => {
    const { calls } = permissionPage({
      openWizard: false,
      diagnosticResponse: async () =>
        Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        ),
    })
    const area = await openDiagnostic()
    await within(area).findByText(/他也還沒開通查核功能/)
    const result = within(area).getByRole('status')
    expect(result).toHaveAttribute('role', 'status')
    expect(result).toHaveTextContent('他還不是這個專案的成員')
    expect(
      within(result).getByRole('link', {
        name: '前往專案成員頁',
      }),
    ).toHaveAttribute('href', '/projects/project-1/members')
    expect(within(area).queryByRole('alert')).toBeNull()
    fireEvent.click(
      within(area).getByRole('button', {
        name: '開通查核功能',
      }),
    )
    expect(
      await within(area).findByText(
        '他還不是這個專案的成員，請先到專案成員頁加入。',
      ),
    ).toBeVisible()
    expect(
      within(area).getByText('已補上功能權限；還缺專案成員身分。'),
    ).toBeVisible()
    expect(within(area).queryByText(/他也還沒開通查核功能/)).toBeNull()
    expect(
      within(area).queryByRole('button', { name: '開通查核功能' }),
    ).toBeNull()
    expect(
      calls.filter(
        (call) =>
          call.method === 'PUT' && call.path.endsWith('/inspection.use'),
      ),
    ).toHaveLength(1)
  })

  function repairDiagnosticResponse(layer: string) {
    return Response.json({
      user: { id: 'person', is_active: true, is_admin: false },
      module_permissions:
        layer === 'module'
          ? []
          : [
              {
                code: 'inspection.use',
                module: 'inspection',
                source: 'manual',
              },
            ],
      project_roles: [],
      diagnostics: [
        {
          action: 'task_list',
          module: 'inspection',
          required_module_codes: ['inspection.use'],
          required_project_codes: ['inspection_task.read'],
          allowed: false,
          missing_layers: [layer],
          missing_codes: [
            layer === 'module' ? 'inspection.use' : 'inspection_task.read',
          ],
        },
      ],
    })
  }

  it.each(['module', 'project_role'])(
    '補救 %s 寫入成功但重查失敗仍保留補救結果',
    async (layer) => {
      let checks = 0
      permissionPage({
        openWizard: false,
        permissionCodes: layer === 'module' ? [] : ['inspection.use'],
        diagnosticResponse: async () => {
          if (++checks > 1)
            return Response.json({ detail: 'boom' }, { status: 500 })
          return repairDiagnosticResponse(layer)
        },
      })
      const area = await openDiagnostic()
      const label = layer === 'module' ? '功能權限' : '「現場工程師」角色'
      fireEvent.click(
        await within(area).findByRole('button', {
          name: layer === 'module' ? '開通查核功能' : `補上${label}`,
        }),
      )
      expect(
        await within(area).findByText(
          `已補上${label}，但重新檢查失敗，請重試檢查。`,
        ),
      ).toBeVisible()
      expect(within(area).getByRole('alert')).toBeVisible()
    },
  )

  it.each(['module', 'project_role'])(
    '重查仍缺 %s 時不能宣稱已補上',
    async (layer) => {
      const { calls } = permissionPage({
        openWizard: false,
        permissionCodes: layer === 'module' ? [] : ['inspection.use'],
        diagnosticResponse: async () => repairDiagnosticResponse(layer),
      })
      const area = await openDiagnostic()
      fireEvent.click(
        await within(area).findByRole('button', {
          name: layer === 'module' ? '開通查核功能' : '補上「現場工程師」角色',
        }),
      )
      expect(
        await within(area).findByText(
          `補救已送出，但仍缺${layer === 'module' ? '功能權限' : '專案角色'}，請重試檢查。`,
        ),
      ).toBeVisible()
      expect(within(area).queryByText(/已補上/)).toBeNull()
      expect(calls.some((call) => call.method !== 'GET')).toBe(true)
    },
  )

  it('非成員補功能後實際仍缺功能時保留兩項缺口', async () => {
    permissionPage({
      openWizard: false,
      diagnosticResponse: async () =>
        Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        ),
      accessResponse: async () =>
        Response.json({ permission_codes: [], delegated_modules: [] }),
    })
    const area = await openDiagnostic()
    fireEvent.click(
      await within(area).findByRole('button', {
        name: '開通查核功能',
      }),
    )
    expect(
      await within(area).findByText(
        '補救已送出，但仍缺功能權限與專案成員身分，請重試檢查。',
      ),
    ).toBeVisible()
    expect(within(area).queryByText(/已補上/)).toBeNull()
  })

  it('補完角色直接 allowed 時留下角色補救結果', async () => {
    permissionPage({ openWizard: false, permissionCodes: ['inspection.use'] })
    const area = await openDiagnostic()
    fireEvent.click(
      await within(area).findByRole('button', {
        name: '補上「現場工程師」角色',
      }),
    )
    expect(
      await within(area).findByText('這個人具備此操作所需的有效權限。'),
    ).toBeVisible()
    expect(within(area).getByText('已補上「現場工程師」角色。')).toBeVisible()
  })

  it('先補角色也會自動只顯示剩餘的功能缺口', async () => {
    const { calls } = permissionPage({ openWizard: false })
    const area = await openDiagnostic()
    const result = await within(area).findByRole('status')
    expect(result).toHaveTextContent('缺少查核功能的權限')
    expect(result).toHaveTextContent(
      '缺少查核功能的權限；這個專案裡沒有可以查看或執行任務的角色。',
    )
    fireEvent.click(
      within(area).getByRole('button', {
        name: '補上「現場工程師」角色',
      }),
    )
    expect(await within(area).findByText('缺少查核功能的權限。')).toBeVisible()
    expect(within(area).queryByText(/沒有可以查看或執行任務的角色/)).toBeNull()
    expect(
      await within(area).findByText(
        '已補上「現場工程師」角色；還缺功能權限。',
      ),
    ).toBeVisible()
    expect(
      calls.filter(
        (call) => call.method === 'POST' && call.path.endsWith('/members'),
      ),
    ).toHaveLength(1)
    expect(
      calls.filter(
        (call) =>
          call.method === 'PUT' && call.path.endsWith('/inspection.use'),
      ),
    ).toHaveLength(0)
    fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
    await within(area).findByText('缺少查核功能的權限。')
    expect(within(area).queryByText(/已補上.*角色；還缺/)).toBeNull()
  })
})

it('T5：較晚回來的舊問題不能覆蓋目前區塊的診斷', async () => {
  let finish: (response: Response) => void = () => undefined
  const delayed = new Promise<Response>((resolve) => {
    finish = resolve
  })
  permissionPage({ openWizard: false, diagnosticResponse: () => delayed })
  await screen.findByText(/可使用功能：/)
  await screen.findByText(/可使用功能：/)
  const area = screen.getByRole('region', {
    name: '為什麼他不能做這件事？',
  })
  fireEvent.change(within(area).getByLabelText('專案'), {
    target: { value: 'project-1' },
  })
  fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
  fireEvent.change(within(area).getByLabelText('要檢查的操作'), {
    target: { value: 'create-project' },
  })
  fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
  expect(await within(area).findByText('缺少建立專案的權限。')).toBeVisible()
  await act(async () => {
    finish(
      Response.json(
        { error: { code: 'resource.not_found' } },
        { status: 404 },
      ),
    )
    await delayed
  })
  expect(within(area).getByText('缺少建立專案的權限。')).toBeVisible()
  expect(
    within(area).queryByRole('link', { name: '前往專案成員頁' }),
  ).toBeNull()
})

describe('#734 T7 其他權限寫入的就近回饋', () => {
  async function prepare() {
    permissionPage({ openWizard: false })
    await screen.findByText(/可使用功能：/)
    await screen.findByText(/可使用功能：/)
    const summary = screen.getByText('進階設定', { selector: 'summary' })
    const details = summary.closest('details') as HTMLDetailsElement
    if (!details.open) fireEvent.click(summary)
    await waitFor(() => expect(details).toHaveAttribute('open'))
    await screen.findByLabelText(/可管理.*專案.*權限/)
  }

  it('套用組合的結果留在該組合列', async () => {
    permissionPage({
      embedded: true,
      selectedUserId: 'person',
      openWizard: false,
    })
    await screen.findByText(/可使用功能：/)
    fireEvent.click(screen.getByText('進階設定', { selector: 'summary' }))
    const row = (
      await screen.findByText('公司主管', { selector: 'span' })
    ).closest('li') as HTMLElement
    fireEvent.click(
      within(row).getByRole('button', {
        name: /^套用/,
      }),
    )
    expect(await within(row).findByRole('status')).toHaveTextContent(
      '權限組合已完整套用。',
    )
  })

  it('委派結果留在對應勾選列，提示不改變勾選欄位名稱', async () => {
    await prepare()
    const input = screen.getByLabelText(/可管理.*專案.*權限/)
    const label = input.closest('label') as HTMLElement
    const area = label.parentElement as HTMLElement
    fireEvent.click(input)
    expect(await within(area).findByRole('status')).toHaveTextContent(
      '已委派權限管理。',
    )
    expect(within(label).queryByRole('status')).toBeNull()
    expect(input).toBeChecked()
  })
})

it('T6 直接補救只送 API 需求差集，不提交或遺失其他權限草稿', async () => {
  const { calls } = permissionPage({
    openWizard: false,
    permissionCodes: ['project.use'],
    diagnosticResponse: async () => {
      const granted = [
        'project.use',
        ...calls
          .filter(
            (call) =>
              call.method === 'PUT' &&
              call.path.includes('/module-permissions/'),
          )
          .map((call) => decodeURIComponent(call.path.split('/').at(-1)!)),
      ]
      const required = ['project.use', 'inspection.use', 'project.create']
      const missing = required.filter((code) => !granted.includes(code))
      return Response.json({
        user: { id: 'person', is_active: true, is_admin: false },
        module_permissions: granted.map((code) => ({
          code,
          module: 'inspection',
          source: 'manual',
        })),
        project_roles: [],
        diagnostics: [
          {
            action: 'task_list',
            module: 'inspection',
            required_module_codes: required,
            required_project_codes: [],
            allowed: missing.length === 0,
            missing_layers: missing.length ? ['module'] : [],
            missing_codes: missing,
          },
        ],
      })
    },
  })
  await screen.findByText(/可使用功能：/)
  fireEvent.click(screen.getByText('進階設定', { selector: 'summary' }))
  const access = await screen.findByRole('region', { name: '已設定的權限' })
  const draft = within(access).getByLabelText('管理範本庫')
  fireEvent.click(draft)
  expect(draft).toBeChecked()
  const area = screen.getByRole('region', { name: '為什麼他不能做這件事？' })
  fireEvent.change(within(area).getByLabelText('專案'), {
    target: { value: 'project-1' },
  })
  fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
  const direct = await within(area).findByRole('button', {
    name: '開通查核功能',
  })
  expect(direct.closest('li')).toHaveTextContent('缺少查核功能')
  fireEvent.click(direct)
  await within(area).findByText('這個人具備此操作所需的有效權限。')
  expect(
    calls
      .filter(
        (call) =>
          call.method === 'PUT' && call.path.includes('/module-permissions/'),
      )
      .map((call) => call.path),
  ).toEqual([
    '/users/person/module-permissions/inspection.use',
    '/users/person/module-permissions/project.create',
  ])
  expect(within(access).getByLabelText('管理範本庫')).toBeChecked()
})

it('診斷缺功能後套用組合會自動重查，缺口與開通鈕消失', async () => {
  const { fetchMock } = permissionPage({
    openWizard: false,
    embedded: true,
    selectedUserId: 'person',
    memberRoleIds: ['field-role'],
  })
  await screen.findByText(/可使用功能：/)
  const area = screen.getByRole('region', {
    name: '為什麼他不能做這件事？',
  })
  fireEvent.change(within(area).getByLabelText('專案'), {
    target: { value: 'project-1' },
  })
  fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
  expect(await within(area).findByText('缺少查核功能的權限。')).toBeVisible()
  expect(
    within(area).getByRole('button', { name: '開通查核功能' }),
  ).toBeVisible()
  const diagnosticRequests = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('project_id=project-1'),
    ).length
  const before = diagnosticRequests()
  fireEvent.click(screen.getByText('進階設定'))
  const row = (
    await screen.findByText('現場工程師常用', { selector: 'span' })
  ).closest('li')!
  fireEvent.click(
    within(row).getByRole('button', {
      name: /^套用/,
    }),
  )
  await within(area).findByText('這個人具備此操作所需的有效權限。')
  expect(within(area).queryByText('缺少查核功能的權限。')).toBeNull()
  expect(
    within(area).queryByRole('button', { name: '開通查核功能' }),
  ).toBeNull()
  expect(diagnosticRequests()).toBe(before + 1)
})

it.each([['inspection.use'], []])(
  '舊診斷未列 required 模組時仍呈現缺口：%j',
  async (...codes) => {
    permissionPage({
      openWizard: false,
      diagnosticResponse: async () =>
        Response.json({
          module_permissions: [],
          project_roles: [],
          diagnostics: [
            {
              action: 'task_list',
              allowed: false,
              required_module_codes: [],
              required_project_codes: [],
              missing_layers: ['module'],
              missing_codes: codes,
            },
          ],
        }),
    })
    await screen.findByText(/可使用功能：/)
    await screen.findByText(/可使用功能：/)
    const area = screen.getByRole('region', {
      name: '為什麼他不能做這件事？',
    })
    fireEvent.change(within(area).getByLabelText('專案'), {
      target: { value: 'project-1' },
    })
    fireEvent.click(within(area).getByRole('button', { name: '檢查帳號權限' }))
    const result = await within(area).findByRole('status')
    expect(result).toHaveTextContent('缺少查核功能的權限。')
    expect(within(result).getAllByRole('listitem')).toHaveLength(1)
    expect(
      within(result).queryByRole('button', { name: '開通查核功能' }) !== null,
    ).toBe(codes.length > 0)
  },
)

it('收回失敗取消後重開清舊錯誤，成功後回到區塊標題', async () => {
  const { calls } = permissionPage({
    openWizard: false,
    permissionCodes: ['project.use'],
    failRevokeOnce: true,
  })
  await screen.findByText(/可使用功能：/)
  await screen.findByText(/可使用功能：/)
  fireEvent.click(screen.getByText('進階設定'))
  const area = screen.getByRole('region', { name: '已設定的權限' })
  const assigned = within(area).getByRole('checkbox', { name: '使用專案功能' })
  await waitFor(() => expect(assigned).toBeChecked())
  fireEvent.click(assigned)
  const trigger = within(area).getByRole('button', { name: '收回所選權限' })
  fireEvent.click(trigger)
  let box = await within(area).findByRole('region', { name: '收回這項權限？' })
  expect(box).toHaveTextContent('要收回的權限：使用專案功能')
  fireEvent.click(within(box).getByRole('button', { name: '確認收回' }))
  await within(box).findByRole('alert')
  fireEvent.click(within(box).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(trigger).toHaveFocus())
  fireEvent.click(trigger)
  box = await within(area).findByRole('region', { name: '收回這項權限？' })
  expect(within(box).queryByRole('alert')).toBeNull()
  fireEvent.click(within(box).getByRole('button', { name: '確認收回' }))
  const heading = within(area).getByRole('heading', { name: '已設定的權限' })
  await waitFor(() => expect(heading).toHaveFocus())
  expect(await screen.findByText('已收回林沐青的使用專案功能。')).toBeVisible()
  expect(trigger).not.toBeInTheDocument()
  expect(
    calls.filter(
      (call) => call.method === 'DELETE' && call.path.endsWith('/project.use'),
    ),
  ).toHaveLength(2)
})

it('沒有影響成員或管理權專案時不顯示影響行', async () => {
  permissionPage({
    openWizard: false,
    permissionCodes: ['project.use'],
    zeroRevokeImpact: true,
  })
  await screen.findByText(/可使用功能：/)
  fireEvent.click(screen.getByText('進階設定'))
  const area = screen.getByRole('region', { name: '已設定的權限' })
  const assigned = within(area).getByRole('checkbox', { name: '使用專案功能' })
  await waitFor(() => expect(assigned).toBeChecked())
  fireEvent.click(assigned)
  fireEvent.click(within(area).getByRole('button', { name: '收回所選權限' }))
  const box = await within(area).findByRole('region', {
    name: '收回這項權限？',
  })
  expect(within(box).queryByText(/影響 .* 位專案成員/)).toBeNull()
})

it('收回成功仍有其他未送出草稿時，焦點回到原觸發鈕', async () => {
  permissionPage({ openWizard: false, permissionCodes: ['project.use'] })
  await screen.findByText(/可使用功能：/)
  await screen.findByText(/可使用功能：/)
  fireEvent.click(screen.getByText('進階設定'))
  const area = screen.getByRole('region', { name: '已設定的權限' })
  const assigned = within(area).getByRole('checkbox', { name: '使用專案功能' })
  await waitFor(() => expect(assigned).toBeChecked())
  fireEvent.click(assigned)
  fireEvent.click(within(area).getByRole('checkbox', { name: '使用查核功能' }))
  const trigger = within(area).getByRole('button', { name: '儲存權限變更' })
  fireEvent.click(trigger)
  const box = await within(area).findByRole('region', {
    name: '收回這項權限？',
  })
  fireEvent.click(within(box).getByRole('button', { name: '確認收回' }))
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(
    within(area).getByRole('checkbox', { name: '使用查核功能' }),
  ).toBeChecked()
  expect(
    within(area).queryByRole('region', { name: '收回這項權限？' }),
  ).toBeNull()
})

describe('W-635-b6-r2 精靈回歸', () => {
  it('未選職務停在職務步驟，錯誤關聯職務下拉且不載入專案', async () => {
    const { calls } = permissionPage()
    await fillIdentity('profile.required')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    const select = screen.getByRole('combobox', { name: '選擇職務' })
    expect(select).toHaveAccessibleDescription(
      /請先選一個職務，系統才知道要開通哪些功能。/,
    )
    expect(select).toBeInvalid()
    expect(screen.getByRole('alert')).toHaveFocus()
    expect(calls.some((call) => call.path === '/projects')).toBe(false)
    expect(screen.queryByRole('button', { name: '重新載入選項' })).toBeNull()
  })

  it.each([
    ['1bad', 'valid@example.test', '帳號名稱'],
    ['ab', 'valid@example.test', '帳號名稱'],
    ['a'.repeat(33), 'valid@example.test', '帳號名稱'],
    ['bad中文', 'valid@example.test', '帳號名稱'],
    ['valid.name', 'no-at', '電子郵件'],
    ['valid.name', 'a b@example.test', '電子郵件'],
  ])('第一步攔截格式 %s / %s', async (username, email, label) => {
    const { calls } = permissionPage()
    await fillIdentity(username)
    fireEvent.change(screen.getByLabelText('電子郵件'), {
      target: { value: email },
    })
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(screen.getByLabelText(label)).toBeInvalid()
    expect(screen.getByRole('alert', { name: '請修正以下問題' })).toHaveFocus()
    expect(calls.some((call) => call.method === 'POST')).toBe(false)
  })

  it.each([
    ['user.username_conflict', '帳號名稱', undefined],
    ['user.email_conflict', '電子郵件', undefined],
    ['user.employee_no_conflict', '工號', undefined],
    [
      'request.validation_failed',
      '電子郵件',
      [{ path: '/email', code: 'invalid' }],
    ],
  ])('建立失敗 %s 回第一步並聚焦欄位摘要', async (code, label, fields) => {
    permissionPage({
      createUserResponse: Promise.resolve(
        Response.json(
          { error: { code, fields } },
          { status: code === 'request.validation_failed' ? 422 : 409 },
        ),
      ),
    })
    await fillIdentity('conflict.account')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    const summary = await screen.findByRole('alert', {
      name: '請修正以下問題',
    })
    expect(screen.getByRole('heading', { name: '帳號資料' })).toBeVisible()
    expect(screen.getByLabelText(String(label))).toBeInvalid()
    await waitFor(() => expect(summary).toHaveFocus())
    if (label === '工號')
      expect(
        screen.getByText('更多資料（選填）').closest('details'),
      ).toHaveAttribute('open')
    expect(screen.queryByRole('button', { name: '重新載入選項' })).toBeNull()
  })

  it('主管專案停用、確認省略專案，取消與上一步在建立之前', async () => {
    permissionPage()
    await fillIdentity('manager.account')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    pickProfile('主管')
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    expect(screen.getByLabelText('加入專案（可略過）')).toBeDisabled()
    expect(
      screen.getByText('主管只看全公司進度，不需要加入專案。'),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /^下一步/ }))
    // 確認資料是 description list：欄名與值分開，不再是一整句。
    const summary = screen.getByText('帳號名稱').closest('dl')!
    expect(within(summary).getByText('manager.account')).toBeVisible()
    expect(
      within(summary).getByText('公司').nextElementSibling,
    ).toHaveTextContent('未連結公司')
    expect(within(summary).queryByText('加入專案')).toBeNull()
    expect(screen.queryByText(/預設專案角色/)).toBeNull()
    expect(screen.queryByText('進階設定')).toBeNull()
    const create = screen.getByRole('button', { name: '新增帳號' })
    expect(
      within(create.closest('[data-bottom-bar]') as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['上一步', '新增帳號'])
  })

  it('套用組合 403 留在操作旁邊且頁面不換', async () => {
    permissionPage({
      openWizard: false,
      embedded: true,
      selectedUserId: 'person',
      bundleApplyResponse: async () =>
        Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        ),
    })
    await screen.findByText(/可使用功能：/)
    fireEvent.click(screen.getByText('進階設定', { selector: 'summary' }))
    const row = (
      await screen.findByText('公司主管', { selector: 'span' })
    ).closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: /^套用(?!職務)/ }))
    expect(await within(row).findByRole('alert')).toHaveTextContent(
      '你沒有權限執行這項操作。',
    )
    expect(screen.getByRole('heading', { name: '能做什麼' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: '無權限' })).toBeNull()
  })

  it('建立後授權 403 保留密碼，重試成功交付詳情結果且不重建帳號', async () => {
    let attempts = 0
    const onCreationComplete = vi.fn()
    const { calls } = permissionPage({
      onCreationComplete,
      bundleApplyResponse: async () =>
        ++attempts === 1
          ? Response.json(
              { error: { code: 'permission.denied' } },
              { status: 403 },
            )
          : Response.json({ user_id: 'created-person', granted_codes: [] }),
    })
    await fillIdentity('retry.forbidden')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '你沒有權限執行這項操作。',
    )
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'temporary-secret',
    )
    expect(screen.queryByRole('heading', { name: '無權限' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重試未完成的步驟' }))
    await waitFor(() =>
      expect(onCreationComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'created-person',
          temporary_password: 'temporary-secret',
        }),
      ),
    )
    expect(
      calls.filter((call) => call.method === 'POST' && call.path === '/users'),
    ).toHaveLength(1)
  })
})

describe('B9b 新設計的行為（UDS-AC22、AC23、AC25、AC26）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('精靈的前進鈕說出下一步名稱，最後一步與入口同詞', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    // 第一步沒有上一步，只有前進鈕。
    expect(screen.queryByRole('button', { name: '上一步' })).toBeNull()
    expect(
      screen.getByRole('button', { name: '下一步：職務' }),
    ).toBeInTheDocument()
    await fillIdentity('wording.check')
    fireEvent.click(screen.getByRole('button', { name: '下一步：職務' }))
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '下一步：專案' }))
    fireEvent.click(screen.getByRole('button', { name: '下一步：確認' }))
    // 新增表單的送出鈕與入口「新增帳號」同詞，不再用「建立」。
    expect(
      screen.getByRole('button', { name: '新增帳號' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '建立帳號' })).toBeNull()
  })

  it('精靈操作列：退出類在前、主要鈕在最後，至多兩個區塊，且只有一個主要鈕', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('layout.check')
    fireEvent.click(screen.getByRole('button', { name: '下一步：職務' }))
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '下一步：專案' }))

    const bar = screen.getByRole('group', { name: '精靈操作' })
    expect(bar).toHaveAttribute('data-actions', '2')
    expect(bar).not.toHaveAttribute('data-first-step')
    const labels = within(bar)
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toEqual(['上一步', '下一步：確認'])
    expect(
      within(bar).getByRole('button', { name: '下一步：確認' }),
    ).toHaveClass(buttonStyles.primary)
    expect(
      within(bar).getByRole('button', { name: '上一步' }),
    ).not.toHaveClass(buttonStyles.primary)
  })

  it('第一步的操作列標示 data-first-step，手機版據此不留空的退出欄', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    expect(screen.getByRole('group', { name: '精靈操作' })).toHaveAttribute(
      'data-first-step',
      'true',
    )
  })

  it('新增中：按鈕換進行式文字、設 aria-busy，快速連按只送一次', async () => {
    const pending = deferred<Response>()
    const { calls } = permissionPage({ createUserResponse: pending.promise })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('double.click')
    await chooseProfile('內業規劃')

    const create = screen.getByRole('button', { name: '新增帳號' })
    // 同一個 tick 內連按：busy 尚未重繪，擋重複要靠提交端守門。
    fireEvent.click(create)
    fireEvent.click(create)
    const busy = await screen.findByRole('button', { name: '新增中…' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy).toBeDisabled()
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1)
  })

  it('失敗訊息出現在操作列上方，而不是列的下面', async () => {
    permissionPage({ failCreate: true })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('message.order')
    await chooseProfile('系統管理')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    const alert = await screen.findByRole('alert')
    const bar = screen.getByRole('group', { name: '精靈操作' })
    expect(
      alert.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('新增中的原因文字在操作列上方，並以 aria-describedby 關聯到按鈕', async () => {
    const pending = deferred<Response>()
    permissionPage({ createUserResponse: pending.promise })
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('reason.order')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))

    const busy = await screen.findByRole('button', { name: '新增中…' })
    const reason = screen.getByText('正在建立帳號，請稍候。')
    const bar = screen.getByRole('group', { name: '精靈操作' })
    expect(busy).toHaveAccessibleDescription('正在建立帳號，請稍候。')
    expect(
      reason.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('完成頁的按鈕：退出類在左，唯一的主要鈕「查看這個帳號的能力」在最右', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('done.order')
    await chooseProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    const done = await screen.findByRole('region', { name: '建立完成' })
    // 「複製」屬於臨時密碼區塊，不計入完成頁的操作列。
    const buttons = within(done)
      .getAllByRole('button')
      .filter((button) => button.textContent !== '複製')
    expect(buttons.map((button) => button.textContent)).toEqual([
      '返回帳號清單',
      '新增另一個帳號',
      '查看這個帳號的能力',
    ])
    expect(
      buttons.filter((button) => button.className.includes('primary')),
    ).toEqual([buttons[2]])
    expect(buttons[2]).toHaveClass(buttonStyles.primary)
  })

  it('收回權限的觸發鈕是外框紅，授權的觸發鈕是主要；兩者都不是實心紅', async () => {
    permissionPage({
      openWizard: false,
      permissionCodes: ['project.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    fireEvent.click(screen.getByText('進階設定'))
    const panel = screen.getByRole('region', { name: '已設定的權限' })
    const revokeBox = await within(panel).findByRole('checkbox', {
      name: '使用專案功能',
    })
    await waitFor(() => expect(revokeBox).toBeChecked())
    fireEvent.click(revokeBox)
    const revoke = within(panel).getByRole('button', {
      name: '收回所選權限',
    })
    expect(revoke).toHaveClass(buttonStyles.destructiveOutline)
    expect(revoke).toHaveAttribute('type', 'button')
    // 補回勾選後再多勾一項授權：沒有收回時是一般主要鈕。
    fireEvent.click(revokeBox)
    fireEvent.click(
      within(panel).getByRole('checkbox', { name: '使用查核功能' }),
    )
    const grant = within(panel).getByRole('button', {
      name: '開通所選權限',
    })
    expect(grant).toHaveClass(buttonStyles.primary)
    expect(grant).not.toHaveClass(buttonStyles.destructiveOutline)
  })

  it('同時授權與收回時的觸發鈕用「儲存權限變更」，不用裸的「套用」', async () => {
    permissionPage({
      openWizard: false,
      permissionCodes: ['project.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    fireEvent.click(screen.getByText('進階設定'))
    const panel = screen.getByRole('region', { name: '已設定的權限' })
    const used = await within(panel).findByRole('checkbox', {
      name: '使用專案功能',
    })
    await waitFor(() => expect(used).toBeChecked())
    fireEvent.click(used)
    fireEvent.click(
      within(panel).getByRole('checkbox', { name: '使用查核功能' }),
    )
    expect(
      within(panel).getByRole('button', { name: '儲存權限變更' }),
    ).toHaveClass(buttonStyles.primary)
  })

  it('收回確認框依確認框格式：動詞開頭的標題，取消在確認前，確認鈕是確認＋動詞', async () => {
    permissionPage({
      openWizard: false,
      permissionCodes: ['project.use'],
    })
    await screen.findByRole('heading', { name: '能做什麼' })
    await screen.findByText(/可使用功能：/)
    fireEvent.click(screen.getByText('進階設定'))
    const panel = screen.getByRole('region', { name: '已設定的權限' })
    const used = await within(panel).findByRole('checkbox', {
      name: '使用專案功能',
    })
    await waitFor(() => expect(used).toBeChecked())
    fireEvent.click(used)
    fireEvent.click(
      within(panel).getByRole('button', { name: '收回所選權限' }),
    )
    const box = await within(panel).findByRole('region', {
      name: '收回這項權限？',
    })
    const labels = within(box)
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toEqual(['取消', '確認收回'])
    // 預設焦點在取消；Esc 等同取消、不送出。
    await waitFor(() =>
      expect(within(box).getByRole('button', { name: '取消' })).toHaveFocus(),
    )
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() =>
      expect(
        within(panel).queryByRole('region', { name: '收回這項權限？' }),
      ).toBeNull(),
    )
  })

  it('診斷按鈕說出對象，且是次要層級', async () => {
    permissionPage({ openWizard: false })
    await screen.findByRole('heading', { name: '能做什麼' })
    const check = screen.getByRole('button', { name: '檢查帳號權限' })
    expect(check).not.toHaveClass(buttonStyles.primary)
    expect(screen.queryByRole('button', { name: '檢查' })).toBeNull()
  })

  it('權限套用按鈕帶出組合名稱，列內只有一顆', async () => {
    permissionPage({ openWizard: false })
    await screen.findByRole('heading', { name: '能做什麼' })
    fireEvent.click(screen.getByText('進階設定', { selector: 'summary' }))
    const row = (
      await screen.findByText('公司主管', { selector: 'span' })
    ).closest('li') as HTMLElement
    expect(within(row).getAllByRole('button')).toHaveLength(1)
    expect(
      within(row).getByRole('button', { name: '套用公司主管' }),
    ).toBeInTheDocument()
  })

  it('沒有參與專案時顯示空狀態，說明誰會出現在這裡', async () => {
    permissionPage({ openWizard: false })
    await screen.findByRole('heading', { name: '能做什麼' })
    expect(await screen.findByText('還沒有參與的專案')).toBeVisible()
    expect(
      screen.getByText('加入專案後，這裡會列出他在各專案的角色。'),
    ).toBeVisible()
  })

  it('職務下拉：label 關聯下拉，切換職務時預覽跟著換，未選時有提示', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('profile.preview')
    fireEvent.click(screen.getByRole('button', { name: '下一步：職務' }))
    const select = screen.getByRole('combobox', { name: '選擇職務' })
    const preview = document.getElementById('wizard-profile-preview')!
    expect(select).toHaveValue('')
    expect(preview).toHaveTextContent('選好職務後，這裡會說明他可以做什麼。')
    expect(select).toHaveAccessibleDescription(/選好職務後/)

    pickProfile('現場查核')
    expect(preview).toHaveTextContent('執行指派的現場查核工作')
    expect(preview).toHaveTextContent('可做：查看已加入的專案、使用查核任務')
    expect(preview).not.toHaveTextContent('選好職務後')
    pickProfile('內業規劃')
    expect(preview).toHaveTextContent('規劃與管理已授權專案')
    expect(preview).not.toHaveTextContent('執行指派的現場查核工作')
    expect(select).toHaveAccessibleDescription(/規劃與管理已授權專案/)
  })

  it('職務下拉：欄位錯誤以 aria-describedby 與 aria-invalid 關聯，選好後仍可繼續', async () => {
    permissionPage()
    await fillIdentity('profile.error')
    fireEvent.click(screen.getByRole('button', { name: '下一步：職務' }))
    fireEvent.click(screen.getByRole('button', { name: '下一步：專案' }))
    const select = screen.getByRole('combobox', { name: '選擇職務' })
    const message = '請先選一個職務，系統才知道要開通哪些功能。'
    expect(select).toBeInvalid()
    expect(select).toHaveAccessibleDescription(new RegExp(message))
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    pickProfile('主管')
    fireEvent.click(screen.getByRole('button', { name: '下一步：專案' }))
    expect(screen.getByLabelText('加入專案（可略過）')).toBeDisabled()
  })

  it('必填欄位有紅色星號、required 與 aria-required；選填欄位沒有', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    for (const label of ['帳號名稱', '姓名', '電子郵件']) {
      const input = screen.getByLabelText(label)
      expect(input).toBeRequired()
      expect(input).toHaveAttribute('aria-required', 'true')
      const mark = document
        .querySelector(`label[for="${input.id}"]`)!
        .querySelector('.required-mark')
      expect(mark).toHaveAttribute('aria-hidden', 'true')
    }
    for (const label of ['公司']) {
      const field = screen.getByLabelText(label)
      expect(field).not.toBeRequired()
      expect(field).not.toHaveAttribute('aria-required')
      expect(
        document
          .querySelector(`label[for="${field.id}"]`)!
          .querySelector('.required-mark'),
      ).toBeNull()
    }
    await fillIdentity('required.marks')
    fireEvent.click(screen.getByRole('button', { name: '下一步：職務' }))
    const job = screen.getByRole('combobox', { name: '選擇職務' })
    expect(job).toBeRequired()
    expect(job).toHaveAttribute('aria-required', 'true')
    expect(
      document
        .querySelector(`label[for="${job.id}"]`)!
        .querySelector('.required-mark'),
    ).toHaveAttribute('aria-hidden', 'true')
    pickProfile('內業規劃')
    fireEvent.click(screen.getByRole('button', { name: '下一步：專案' }))
    const project = screen.getByLabelText('加入專案（可略過）')
    expect(project).not.toBeRequired()
  })

  it('步驟列以 data-state 標示已完成、目前與未到', async () => {
    permissionPage()
    await screen.findByRole('heading', { name: '帳號資料' })
    await fillIdentity('steps.state')
    fireEvent.click(screen.getByRole('button', { name: '下一步：職務' }))
    const steps = screen.getByRole('navigation', { name: '新增帳號步驟' })
    expect(within(steps).getByText('帳號資料')).toHaveAttribute(
      'data-state',
      'done',
    )
    expect(within(steps).getByText('職務')).toHaveAttribute(
      'data-state',
      'current',
    )
    expect(within(steps).getByText('專案')).toHaveAttribute(
      'data-state',
      'todo',
    )
  })
})
