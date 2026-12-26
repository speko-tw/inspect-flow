import { describe, expect, it } from 'vitest'

import {
  canVisit,
  landingPath,
  loginTarget,
  resolveLandingPath,
} from './landing'

const NONE = {
  id: 'u1',
  is_admin: false,
  has_office_access: false,
  project_roles: [],
  has_field_access: false,
  can_inspect_tasks: false,
  has_template_access: false,
  has_project_access: false,
  can_create_project: false,
}
const ADMIN = { ...NONE, is_admin: true }
const OFFICE = { ...NONE, has_project_access: true }
const FIELD = { ...NONE, has_field_access: true, can_inspect_tasks: true }
const FIELD_PROJECT = {
  ...FIELD,
  project_roles: ['manager'],
  has_project_access: true,
}
const FIELD_READ_ONLY_PROJECT = {
  ...FIELD,
  has_project_access: true,
}
const FIELD_PLANNING = {
  ...FIELD_READ_ONLY_PROJECT,
  project_roles: ['manager'],
}
const TEMPLATE = {
  ...NONE,
  has_template_access: true,
  can_manage_template_library: true,
}
const TEMPLATE_USE_ONLY = {
  ...NONE,
  can_browse_templates: true,
  can_manage_template_library: false,
}
const DELEGATE = { ...NONE }
const PEOPLE_MANAGER = {
  ...NONE,
  management_rights: { people: true, all_projects: false, templates: false },
}
const SUPERVISOR = {
  ...NONE,
  has_project_access: true,
  management_rights: { people: false, all_projects: true, templates: false },
}
const EXTERNAL = {
  ...NONE,
  has_project_access: true,
}

describe('canVisit：新帳號看得到的頁面（#489）', () => {
  it.each([
    [ADMIN, '/accounts'],
    [ADMIN, '/accounts/user-1'],
    [PEOPLE_MANAGER, '/accounts'],
    [PEOPLE_MANAGER, '/accounts/user-1'],
    [ADMIN, '/sheets/t1?scope=all'],
    [OFFICE, '/projects'],
    [OFFICE, '/projects/p1/sheets/planning?x=1#top'],
    [OFFICE, '/projects/p1/reports'],
    [FIELD_PROJECT, '/projects'],
    [FIELD_PROJECT, '/projects/p1'],
    [FIELD, '/sheets'],
    [FIELD, '/sheets/t1'],
    [TEMPLATE, '/templates'],
    [TEMPLATE, '/projects/p1/checklists/library'],
    [TEMPLATE_USE_ONLY, '/projects/p1/checklists/library'],
    [NONE, '/welcome'],
  ])('可以：%j → %s', (user, path) => {
    expect(canVisit(user, path)).toBe(true)
  })

  it.each([
    [FIELD, '/projects'],
    [FIELD, '/accounts'],
    [FIELD, '/accounts/user-1'],
    [FIELD, '/projects/p1'],
    [OFFICE, '/sheets'],
    [OFFICE, '/templates'],
    [OFFICE, '/accounts'],
    [OFFICE, '/accounts/user-1'],
    [DELEGATE, '/companies'],
    [DELEGATE, '/accounts'],
    [DELEGATE, '/accounts/user-1'],
    [DELEGATE, '/roles'],
    [DELEGATE, '/logs'],
    [OFFICE, '/accounts'],
    [TEMPLATE, '/projects'],
    [TEMPLATE, '/projects/p1/members'],
    [TEMPLATE, '/projects/p1/checklists'],
    [NONE, '/projects'],
    [NONE, '/somewhere-else'],
    [FIELD, '/administrator'],
    [OFFICE, '/fieldwork'],
  ])('不可以：%j → %s', (user, path) => {
    expect(canVisit(user, path)).toBe(false)
  })
})

describe('各身分登入落點（role-tasks.md）', () => {
  it.each([
    ['系統管理者', ADMIN, '/overview'],
    ['全專案進度主管', SUPERVISOR, '/overview'],
    ['內業工程師', OFFICE, '/projects'],
    ['現場工程師', FIELD, '/sheets'],
    ['範本管理者', TEMPLATE, '/templates'],
    ['舊帳號委派者', DELEGATE, '/welcome'],
    ['人員管理者', PEOPLE_MANAGER, '/accounts'],
    ['外部協作', EXTERNAL, '/projects'],
    ['全無權限', NONE, '/welcome'],
  ])('%s → %s', (_label, user, expected) => {
    expect(landingPath(user)).toBe(expected)
  })
})

const NOBODY_BEFORE = { kind: 'none' } as const
const SIGNED_OUT = { kind: 'signedOut' } as const
const user = (userId: string) => ({ kind: 'user', userId }) as const

describe('loginTarget：登入後要去哪（#489）', () => {
  it('沒有任何記錄時（深層連結、重新整理後），沿用看得到的原頁面', async () => {
    expect(await loginTarget(OFFICE, '/projects/p1', NOBODY_BEFORE)).toBe(
      '/projects/p1',
    )
  })

  it('報告頁重新登入後回到原頁面', async () => {
    expect(await loginTarget(OFFICE, '/projects/p1/reports', user('u1'))).toBe(
      '/projects/p1/reports',
    )
  })

  it('上一位是同一個人時，沿用原頁面', async () => {
    expect(await loginTarget(FIELD, '/sheets/t1', user('u1'))).toBe(
      '/sheets/t1',
    )
  })

  it('上一位是別人時，一律去新帳號的落點', async () => {
    expect(await loginTarget(FIELD, '/sheets/t1', user('someone'))).toBe(
      '/sheets',
    )
    expect(
      await loginTarget(OFFICE, '/sheets', user('someone'), async () => []),
    ).toBe(landingPath(OFFICE))
  })

  it('剛主動登出時一律去落點，連同一個人與看得到的原頁面也一樣', async () => {
    expect(await loginTarget(FIELD, '/sheets/t1', SIGNED_OUT)).toBe('/sheets')
    expect(
      await loginTarget(OFFICE, '/projects/p1', SIGNED_OUT, async () => []),
    ).toBe('/projects')
  })

  it('原頁面新帳號看不到時，去落點', async () => {
    expect(await loginTarget(FIELD, '/projects', user('u1'))).toBe('/sheets')
    expect(await loginTarget(TEMPLATE, '/sheets', NOBODY_BEFORE)).toBe(
      '/templates',
    )
  })

  it('範本讀取者可回返唯讀範本頁，讀取權本身不改預設落點', async () => {
    expect(canVisit(TEMPLATE_USE_ONLY, '/templates')).toBe(true)
    expect(landingPath(TEMPLATE_USE_ONLY)).toBe('/welcome')
    expect(
      await loginTarget(TEMPLATE_USE_ONLY, '/templates', NOBODY_BEFORE),
    ).toBe('/templates')
  })

  it('管理者登入後直接進總覽', () => {
    expect(landingPath(ADMIN)).toBe('/overview')
  })

  it('全無權限帳號登入後進歡迎頁', async () => {
    expect(await loginTarget(NONE, undefined, NOBODY_BEFORE)).toBe('/welcome')
  })

  it('有專案與現場權限時以專案為落點', async () => {
    expect(landingPath(FIELD_PROJECT)).toBe('/projects')
    expect(
      await loginTarget(
        FIELD_PROJECT,
        undefined,
        NOBODY_BEFORE,
        async () => [],
      ),
    ).toBe('/projects')
  })

  it('現場查核者只有唯讀專案權限時仍落在任務', () => {
    expect(landingPath(FIELD_READ_ONLY_PROJECT)).toBe('/sheets')
  })

  it('現場查核者有規劃或成員管理權限時依一般落點順序', () => {
    expect(landingPath(FIELD_PLANNING)).toBe('/projects')
  })

  it('沒有原頁面或不安全的路徑，去落點', async () => {
    expect(
      await loginTarget(OFFICE, undefined, NOBODY_BEFORE, async () => []),
    ).toBe('/projects')
    expect(
      await loginTarget(
        OFFICE,
        '//evil.example',
        NOBODY_BEFORE,
        async () => [],
      ),
    ).toBe('/projects')
  })

  it('只有查閱權且唯一專案時進專案進度', async () => {
    await expect(
      resolveLandingPath(
        OFFICE,
        async () => [{ id: 'p1' } as never],
        async () => ({
          viewer_permission_codes: ['project.read', 'inspection_task.read'],
        }),
      ),
    ).resolves.toBe('/projects/p1/sheets')
  })

  it('只有 project.read 時落在概況，讓實際頁面依摘要顯示可讀內容', async () => {
    let lookedUpProjectId: string | null = null
    const getPermissions = async (projectId: string) => {
      lookedUpProjectId = projectId
      return { viewer_permission_codes: ['project.read'] }
    }
    await expect(
      resolveLandingPath(
        OFFICE,
        async () => [{ id: 'p1' } as never],
        getPermissions,
      ),
    ).resolves.toBe('/projects/p1')
    expect(lookedUpProjectId).toBe('p1')
  })

  it('無法確認單案有效讀取權時回我的專案', async () => {
    await expect(
      resolveLandingPath(
        OFFICE,
        async () => [{ id: 'p1' } as never],
        async () => {
          throw new Error('summary unavailable')
        },
      ),
    ).resolves.toBe('/projects')
    await expect(
      resolveLandingPath(
        OFFICE,
        async () => [{ id: 'p1' } as never],
        async () => ({ viewer_permission_codes: [] }),
      ),
    ).resolves.toBe('/projects')
  })

  it('多專案成員回到我的專案清單', async () => {
    await expect(
      resolveLandingPath(OFFICE, async () => [
        { id: 'p1' } as never,
        { id: 'p2' } as never,
      ]),
    ).resolves.toBe('/projects')
  })

  it('有查核與管理摘要時依管理者優先進單一專案概況', async () => {
    let permissionLookupCalled = false
    await expect(
      resolveLandingPath(
        FIELD_PROJECT,
        async () => [{ id: 'p1' } as never],
        async () => {
          permissionLookupCalled = true
          return { viewer_permission_codes: [] }
        },
      ),
    ).resolves.toBe('/projects/p1')
    expect(permissionLookupCalled).toBe(false)
  })

  it('跨專案主管保留全部專案，不因唯一 membership 改變落點', async () => {
    await expect(
      resolveLandingPath(SUPERVISOR, async () => [{ id: 'p1' } as never]),
    ).resolves.toBe('/overview')
  })

  it('同時有範本與人員管理權時先進範本', async () => {
    const peopleAndTemplates = {
      ...TEMPLATE,
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    }
    await expect(resolveLandingPath(peopleAndTemplates)).resolves.toBe(
      '/templates',
    )
  })

  it('只有人員管理權時進人員與公司', async () => {
    await expect(resolveLandingPath(PEOPLE_MANAGER)).resolves.toBe('/accounts')
  })
})

it('登入唯一專案只計未封存會員，不因封存會員減少角色', async () => {
  const base = {
    id: 'active-demo',
    project_code: 'DEMO',
    name: '示範',
    client_name: '示範業主',
    site_location: '示範工地',
    planned_start_date: null,
    planned_completion_date: null,
    role_id: 'manager',
    role_name: '專案經理',
    has_office_access: true,
    can_apply_templates: true,
  }
  const target = await resolveLandingPath(FIELD_PROJECT, async () => [
    { ...base, lifecycle_state: 'CLOSED' },
    { ...base, id: 'archived-demo', lifecycle_state: 'ARCHIVED' },
  ])
  expect(target).toBe('/projects/active-demo')
  const archivedOnly = await resolveLandingPath(FIELD_PROJECT, async () => [
    { ...base, lifecycle_state: 'ARCHIVED' },
  ])
  expect(archivedOnly).toBe('/projects')
})
