import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const demo = path.resolve(here, '..')
const screenshots =
  process.env.DEMO_SCREENSHOTS_DIR ?? path.join(demo, 'screenshots')
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-demo-e2e'
const result = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const consultantLanding = `/projects/${result.projects.B}/progress`
const accounts = [
  ['admin', 'DemoAdmin2026', '/overview'],
  ['demo-manager', 'DemoManager2026', '/overview'],
  ['demo-office', 'DemoOffice2026', '/projects'],
  ['demo-field-a', 'DemoFieldA2026', '/tasks'],
  ['demo-field-b', 'DemoFieldB2026', '/tasks'],
  ['demo-template-manager', 'DemoTemplate2026', '/templates'],
  ['demo-people-manager', 'DemoPeople2026', '/accounts'],
  ['demo-consultant', 'DemoConsultant2026', consultantLanding],
  ['demo-no-access', 'DemoNoAccess2026', '/welcome'],
]
// 逐身分的導覽預期：依 frontend/src/routes.ts 與 seed 實際權限推得，
// 由真實畫面核對「連結集合」與「管理 ▾」是否與角色相符。
const expectedNavigation = {
  admin: {
    links: [
      '全部專案',
      '我的任務',
      '我的專案',
      '範本',
      '人員與公司',
      '操作紀錄',
    ],
  },
  'demo-manager': { links: ['全部專案'] },
  'demo-office': { links: ['我的專案'] },
  'demo-field-a': { links: ['我的任務', '我的專案'] },
  'demo-field-b': { links: ['我的任務', '我的專案'] },
  'demo-template-manager': { links: ['範本'] },
  'demo-people-manager': { links: ['人員與公司'] },
  'demo-consultant': { links: ['我的專案'] },
  'demo-no-access': { links: [] },
}
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--no-sandbox'],
})
const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
})
page.setDefaultTimeout(15000)

/**
 * 導覽的「我的專案」；麵包屑也有同名連結，所以限定在導覽內。
 * 導覽名稱依身分不同：管理者「管理功能」、現場「我的功能」、其他「全站導覽」。
 */
async function openMyProjects() {
  await page
    .getByRole('navigation', { name: /^(全站導覽|管理功能|我的功能)$/ })
    .getByRole('link', { name: '我的專案', exact: true })
    .click()
}

async function api(pathname, method = 'GET', body) {
  return page.evaluate(
    async ({ pathname, method, body }) => {
      const response = await fetch(`/api/v1${pathname}`, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return {
        status: response.status,
        data: await response.json().catch(() => null),
      }
    },
    { pathname, method, body },
  )
}

async function signIn(username, password, landing) {
  await page.context().clearCookies()
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(username)
  await page.getByLabel('密碼').fill(password)
  await page.getByRole('button', { name: '登入' }).click()
  await page.waitForURL((url) => url.pathname === landing)
}

async function assertDenied(pathname, heading = '無權限') {
  await page.goto(`${base}${pathname}`)
  await page.getByRole('heading', { name: heading }).waitFor()
}

async function assertAllDenied(pathnames) {
  for (const pathname of pathnames) await assertDenied(pathname)
}

async function assertApiStatus(pathname, expected, method = 'GET', body) {
  const response = await api(pathname, method, body)
  assert.equal(
    response.status,
    expected,
    `${method} ${pathname} 應回 ${expected}，實際 ${response.status}`,
  )
}

// 以管理者身分的使用者清單查帳號 id；找不到時回傳 undefined。
async function userIdOf(username) {
  const users = await api('/users?limit=100')
  assert.equal(users.status, 200)
  return users.data.items.find((user) => user.username === username)?.id
}

async function assertDeletedSeedPerson() {
  const id = result.users.deleted_field
  assert.ok(id, 'seed result must include the referenced retired user ID')
  const [detail, directory, members] = await Promise.all([
    api(`/users/${id}`),
    api('/users?limit=100'),
    api(`/projects/${result.projects.B}/members`),
  ])
  assert.equal(detail.status, 200)
  assert.equal(detail.data.id, id)
  assert.ok(detail.data.deleted_at)
  assert.equal(detail.data.is_active, false)
  assert.equal(detail.data.name_zh, '已刪除人員')
  assert.notEqual(detail.data.username, 'demo-deleted-field')
  for (const field of [
    'email',
    'name_en',
    'company_id',
    'company_name',
    'department',
    'location',
    'employee_no',
    'extension_1',
    'extension_2',
    'mobile',
    'line_id',
    'wechat_id',
    'responsibilities',
    'account_expires_on',
  ]) {
    assert.equal(detail.data[field], null, `retired user ${field} is cleared`)
  }
  assert.equal(directory.status, 200)
  assert.ok(directory.data.items.every((item) => item.id !== id))
  assert.ok(directory.data.items.every((item) => item.name_zh !== '林家禾'))
  assert.equal(members.status, 200)
  const historicalMember = members.data.find((item) => item.user_id === id)
  assert.ok(historicalMember, 'project membership remains under the same ID')
  assert.equal(historicalMember.name_zh, '已刪除人員')
  assert.equal(historicalMember.is_active, false)
  assert.deepEqual(historicalMember.role_names, ['現場工程師'])
  assert.notEqual(historicalMember.name_zh, '林家禾')
}

async function readNavigation() {
  const nav = page.locator('nav.app-header-nav')
  await nav.waitFor({ state: 'attached' })
  const links = await nav.locator(':scope > a').allInnerTexts()
  return {
    links: links.map((text) => text.trim()),
    hasManagement:
      (await nav.locator('.app-header-management-trigger').count()) > 0,
  }
}

// 導覽可能在存取摘要載入後才補齊，因此輪詢到集合穩定或逾時。
async function assertNavigation(username) {
  const expected = expectedNavigation[username]
  const wantsMenu = expected.management !== undefined
  const deadline = Date.now() + 10000
  let actual = await readNavigation()
  while (
    Date.now() < deadline &&
    (JSON.stringify(actual.links) !== JSON.stringify(expected.links) ||
      actual.hasManagement !== wantsMenu)
  ) {
    await page.waitForTimeout(200)
    actual = await readNavigation()
  }
  assert.deepEqual(actual.links, expected.links, `${username} 導覽連結`)
  assert.equal(actual.hasManagement, wantsMenu, `${username} 管理 ▾`)
  if (!wantsMenu) return
  await page.getByRole('button', { name: '管理 ▾' }).click()
  assert.deepEqual(
    await page.locator('#app-header-management-menu a').allInnerTexts(),
    expected.management,
    `${username} 管理選單項目`,
  )
  await page.keyboard.press('Escape')
}

try {
  for (const [username, password, landing] of accounts) {
    await signIn(username, password, landing)
    assert.equal(new URL(page.url()).pathname, landing)
    await page.locator('.app-header-account').waitFor()
    await assertNavigation(username)
  }

  await signIn('demo-manager', 'DemoManager2026', '/overview')
  await page.getByRole('heading', { name: '全部專案', exact: true }).waitFor()
  await page
    .getByRole('button', {
      name: '示範廠擴建機電工程',
    })
    .click()
  await page.waitForURL(`${base}/overview/projects/${result.projects.B}/tasks`)
  await page
    .getByRole('link', {
      name: /示範廠 D 棟設備間/,
    })
    .click()
  await page
    .getByRole('heading', {
      name: '示範廠擴建機電工程',
    })
    .waitFor()
  await page
    .getByRole('heading', {
      name: '示範廠 D 棟設備間',
    })
    .waitFor()
  await assertAllDenied(['/accounts', '/companies', '/roles', '/logs'])
  await assertApiStatus('/users', 403)
  await assertApiStatus('/audit-logs', 403)

  await signIn('demo-office', 'DemoOffice2026', '/projects')
  await openMyProjects()
  const projectTable = page.getByRole('table', { name: '我的專案' })
  const officeProject = projectTable.getByRole('row').filter({
    has: page.getByRole('heading', {
      name: '示範廠擴建機電工程',
      exact: true,
    }),
  })
  await officeProject.getByRole('link', { name: '開啟專案' }).waitFor()
  await officeProject.getByRole('link', { name: '套用範本' }).waitFor()
  await assertAllDenied(['/accounts', '/companies', '/roles', '/logs'])
  for (const pathname of ['/users', '/companies', '/roles', '/audit-logs']) {
    await assertApiStatus(pathname, 403)
  }

  await signIn('demo-field-a', 'DemoFieldA2026', '/tasks')
  await page.getByRole('heading', { name: '我的任務' }).waitFor()
  await page.getByText('大樓機房排水檢查').waitFor()
  await page.goto(`${base}/templates`)
  await page.getByRole('heading', { name: '無權限' }).waitFor()
  assert.equal((await api('/template-categories')).status, 403)
  await assertDenied('/accounts')
  await assertApiStatus('/users', 403)

  await signIn('demo-field-b', 'DemoFieldB2026', '/tasks')
  await page.getByText('茶水間給水試壓').waitFor()
  await assertDenied('/accounts')
  assert.equal((await api('/users')).status, 403)

  await signIn('demo-template-manager', 'DemoTemplate2026', '/templates')
  await page.getByRole('heading', { name: '查核範本' }).waitFor()
  await page.getByRole('link', { name: '範本', exact: true }).waitFor()
  // ADM-R50：範本管理權限不包含專案入口；由無權限頁提供返回落點。
  await assertDenied('/projects')
  await page
    .getByText('你沒有使用這個頁面的權限', {
      exact: true,
    })
    .waitFor()
  assert.equal(new URL(page.url()).pathname, '/projects')
  assert.equal(
    await page
      .getByRole('link', { name: '前往我的首頁' })
      .getAttribute('href'),
    '/templates',
  )
  assert.equal((await api('/users')).status, 403)

  await signIn('demo-people-manager', 'DemoPeople2026', '/accounts')
  await page.getByRole('link', { name: '新增人員' }).waitFor()
  assert.equal(
    await page.getByRole('link', { name: '公司', exact: true }).count(),
    1,
  )
  assert.equal(
    await page.getByRole('link', { name: '範本', exact: true }).count(),
    0,
  )
  assert.equal(
    await page.getByRole('link', { name: '專案角色', exact: true }).count(),
    0,
  )
  await assertDenied('/overview')
  await assertDenied('/templates')
  await assertDenied('/roles')
  await assertDenied('/logs')
  const managerId = await userIdOf('demo-people-manager')
  const ownRights = await api(`/users/${managerId}/management-rights`)
  assert.equal(ownRights.status, 403)
  assert.equal((await api('/users')).status, 200)
  assert.equal((await api('/companies')).status, 200)
  assert.equal((await api('/admin/dashboard/summary')).status, 403)

  const noAccessId = result.users.no_access
  assert.ok(
    noAccessId,
    'seed result must include the ordinary inactive-test user',
  )
  const managerMe = await api('/auth/me')
  assert.equal(managerMe.status, 200)
  assert.equal(managerMe.data.is_admin, false)
  assert.equal(managerMe.data.management_rights.people, true)
  const targetDetail = await api(`/users/${noAccessId}`)
  assert.equal(targetDetail.status, 200)
  assert.equal(targetDetail.data.is_active, true)
  const deleteImpact = await api(`/users/${noAccessId}/delete-impact`)
  assert.equal(deleteImpact.status, 200)
  assert.deepEqual(Object.keys(deleteImpact.data).sort(), [
    'incomplete_assignment_count',
    'referenced_project_count',
    'sole_project_manager',
  ])
  const reactivationPreview = await api(
    `/users/${noAccessId}/reactivation-preview`,
  )
  const reactivationAttempt = await api(
    `/users/${noAccessId}:reactivate`,
    'POST',
    {
      restore: {
        permission_codes: [],
        delegated_modules: [],
        project_ids: [],
        task_ids: [],
      },
    },
  )
  for (const response of [reactivationPreview, reactivationAttempt]) {
    assert.equal(response.status, 403)
    assert.equal(response.data.error.code, 'permission.denied')
    assert.equal(response.data.error.details, undefined)
    assert.ok(!response.data.error.message?.includes('demo-no-access'))
    assert.ok(!response.data.error.message?.includes('周子由'))
  }
  assert.equal((await api(`/users/${noAccessId}`)).data.is_active, true)

  const managerHomeLink = page.getByRole('link', {
    name: '前往我的首頁',
  })
  const managerHomeHref = await managerHomeLink.getAttribute('href')
  assert.ok(managerHomeHref)
  assert.equal(
    new URL(managerHomeHref, page.url()).pathname,
    '/accounts',
  )
  await managerHomeLink.click()
  await page.getByRole('textbox', { name: '搜尋人員' }).waitFor({
    state: 'visible',
  })
  assert.equal(new URL(page.url()).pathname, '/accounts')
  await page
    .getByRole('textbox', { name: '搜尋人員' })
    .fill('demo-no-access')
  await page.getByRole('button', { name: '搜尋' }).click()
  const noAccessRow = page.getByRole('row').filter({
    hasText: 'demo-no-access',
  })
  await noAccessRow.getByRole('link', { name: '周子由' }).click()
  await page.getByRole('heading', { name: '周子由' }).waitFor()
  await page.getByRole('button', { name: '停用帳號' }).click()
  await page.getByRole('button', { name: '確認停用帳號' }).click()
  await page.getByText('周子由 已停用。').waitFor()
  assert.equal((await api(`/users/${noAccessId}`)).data.is_active, false)
  await page.getByRole('link', { name: '返回人員清單' }).click()
  const inactiveFilter = page
    .getByRole('group', { name: '帳號狀態' })
    .getByRole('button', { name: /^已停用（\d+）$/ })
  await inactiveFilter.click()
  const inactiveRow = page.getByRole('row').filter({
    hasText: 'demo-no-access',
  })
  await inactiveRow.waitFor({ state: 'visible' })
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({
    path: path.join(screenshots, 'people-manager-inactive-list.png'),
    fullPage: true,
  })
  await inactiveRow.getByRole('link', { name: '周子由' }).click()
  await page.getByRole('heading', { name: '周子由' }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: '啟用帳號' }).count(),
    0,
  )
  await page.getByRole('link', { name: '返回人員清單' }).click()
  await page
    .getByRole('group', { name: '帳號狀態' })
    .getByRole('button', { name: /^已停用（\d+）$/ })
    .click()
  const inactiveSelection = page.getByRole('checkbox', {
    name: '選取 demo-no-access',
  })
  await inactiveSelection.check()
  assert.equal(
    await page.getByRole('button', { name: '批次啟用帳號' }).count(),
    0,
  )

  await signIn('admin', 'DemoAdmin2026', '/overview')
  await page
    .getByRole('navigation', { name: '管理功能' })
    .getByRole('link', { name: '人員與公司', exact: true })
    .click()
  await page
    .getByRole('group', { name: '帳號狀態' })
    .getByRole('button', { name: /^已停用（\d+）$/ })
    .click()
  const adminNoAccessRow = page.getByRole('row').filter({
    hasText: 'demo-no-access',
  })
  await adminNoAccessRow.getByRole('link', { name: '周子由' }).click()
  await page.getByRole('heading', { name: '周子由' }).waitFor()
  await page.getByRole('button', { name: '啟用帳號' }).click()
  await page.getByRole('button', { name: '確認啟用帳號' }).click()
  await page.getByText('周子由 已重新啟用。').waitFor()
  assert.equal((await api(`/users/${noAccessId}`)).data.is_active, true)

  await signIn('demo-consultant', 'DemoConsultant2026', consultantLanding)
  await openMyProjects()
  const consultantProject = page
    .getByRole('table', { name: '我的專案' })
    .getByRole('row')
    .filter({
      has: page.getByRole('heading', {
        name: '示範廠擴建機電工程',
        exact: true,
      }),
    })
  await consultantProject.getByRole('link', { name: '開啟專案' }).waitFor()
  await consultantProject.getByRole('link', { name: '套用範本' }).waitFor({
    state: 'detached',
  })
  for (const name of ['示範大樓機電工程', 'DEMO 示範廠 機電空調']) {
    assert.equal(
      await page
        .getByRole('table', { name: '我的專案' })
        .getByRole('row')
        .filter({
          has: page.getByRole('heading', { name, exact: true }),
        })
        .count(),
      0,
    )
  }
  await assertAllDenied(['/accounts', '/overview'])
  assert.equal(
    (
      await api(
        `/projects/${result.projects.B}/inspection-items:apply-template`,
        'POST',
        { system_id: 'not-used' },
      )
    ).status,
    403,
  )

  await signIn('demo-no-access', 'DemoNoAccess2026', '/welcome')
  await page
    .getByRole('heading', { name: '先確認你的帳號可以使用哪些功能' })
    .waitFor()
  assert.equal((await api('/admin/dashboard/summary')).status, 403)
  await assertAllDenied(['/overview', '/accounts'])

  await signIn('admin', 'DemoAdmin2026', '/overview')
  await assertDeletedSeedPerson()
  await page
    .getByRole('navigation', { name: '管理功能' })
    .getByRole('link', { name: '人員與公司', exact: true })
    .click()
  await page.getByRole('link', { name: '新增人員' }).click()
  await page.waitForURL((url) => url.pathname === '/accounts/new')
  await page.getByRole('textbox', { name: '姓名' }).fill('林以安')
  await page.getByRole('textbox', { name: '帳號名稱' }).fill('demo-role-check')
  await page
    .getByRole('textbox', { name: '電子郵件' })
    .fill('demo-role-check@example.test')
  await page.getByRole('textbox', { name: '電話' }).fill('0912345678')
  await page.getByRole('button', { name: '新增人員' }).click()
  await page.getByRole('heading', { name: '已新增人員' }).waitFor()
  const temporaryPassword = await page.getByLabel('臨時密碼').textContent()
  assert.ok(temporaryPassword.length >= 12)
  const createdPath = new URL(page.url()).pathname
  assert.match(createdPath, /^\/accounts\/[0-9a-f-]+$/)
  const createdId = createdPath.slice('/accounts/'.length)
  await page.getByRole('heading', { name: '管理權' }).waitFor()
  assert.equal(await page.getByRole('heading', { name: '管理權' }).count(), 1)
  await page.getByRole('heading', { name: '參與專案與角色' }).waitFor()
  assert.equal(
    await page.getByRole('heading', { name: '參與專案與角色' }).count(),
    1,
  )
  await page.getByRole('heading', { name: '加入專案' }).waitFor()
  const project = page.getByRole('combobox', { name: '專案' })
  const projectOption = project.getByRole('option', {
    name: 'DEMO-B／示範廠擴建機電工程',
    exact: true,
  })
  await projectOption.waitFor({ state: 'attached' })
  assert.equal(await projectOption.count(), 1)
  await project.selectOption({
    label: 'DEMO-B／示範廠擴建機電工程',
  })
  await page.getByRole('checkbox', { name: '現場工程師' }).check()
  await page.getByRole('button', { name: '加入專案' }).click()
  await page.getByText('已加入「示範廠擴建機電工程」。').waitFor()
  const membership = await api(`/users/${createdId}/participating-projects`)
  assert.equal(membership.status, 200)
  const joinedProject = membership.data.items.find(
    (item) => item.id === result.projects.B,
  )
  assert.ok(joinedProject)
  assert.equal(joinedProject.roles.length, 1)
  assert.equal(joinedProject.roles[0].name, '現場工程師')
  assert.ok(joinedProject.roles[0].id)
  await page.getByRole('link', { name: '返回人員清單' }).click()
  await page.getByRole('heading', { name: '臨時密碼抄下了嗎？' }).waitFor()
  await page.getByRole('button', { name: '離開此頁' }).click()
  await page.getByRole('link', { name: '林以安', exact: true }).click()
  const projectRole = page
    .getByRole('region', { name: '參與專案與角色' })
    .getByRole('listitem')
    .filter({
      hasText: /^DEMO-B／示範廠擴建機電工程：\s*現場工程師$/,
    })
  await projectRole.waitFor()
  assert.equal(await projectRole.count(), 1)
  assert.match(
    (await projectRole.textContent())?.trim() ?? '',
    /^DEMO-B／示範廠擴建機電工程：\s*現場工程師$/,
  )
  assert.equal(await page.getByText(temporaryPassword).count(), 0)
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({
    path: path.join(screenshots, '09-admin-person-create.png'),
    fullPage: true,
  })
  process.stdout.write(
    JSON.stringify(
      {
        result: 'PASS',
        browser: 'Google Chrome via Playwright',
        accounts: accounts.map(([username, , landing]) => ({
          username,
          landing,
        })),
        navigation: 'link sets and the management menu verified per account',
        denied: 'direct URLs show the denied page; management APIs return 403',
        peopleManager:
          'people-only management links and denial boundaries verified',
        personCreate:
          'single-page create, project join, one-time password removal',
        temporaryPassword: 'shown once, gone after leaving the screen',
        deletedPerson:
          'same user ID pseudonymized; PII cleared; role reference retained',
        runtimeUrls: [
          '/tasks',
          '/projects',
          '/overview',
          '/templates',
          '/accounts',
          '/settings',
        ],
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
