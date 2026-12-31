import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'
import { ready } from './walkthrough-ready.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const demo = path.resolve(here, '..')
const screenshots =
  process.env.DEMO_SCREENSHOTS_DIR ?? path.join(demo, 'screenshots')
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-demo-e2e'
const result = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const accounts = {
  office: ['demo-office', 'DemoOffice2026'],
  field: ['demo-field-a', 'DemoFieldA2026'],
  admin: ['admin', 'DemoAdmin2026'],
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
page.on('pageerror', (error) => console.error('browser error:', error))
page.on('requestfailed', (request) => {
  console.error('request failed:', request.url(), request.failure()?.errorText)
})

async function signIn(key) {
  const [username, password] = accounts[key]
  await page.context().clearCookies()
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(username)
  await page.getByLabel('密碼').fill(password)
  await page.getByRole('button', { name: '登入' }).click()
  const landing = {
    office: '/projects',
    field: '/sheets',
    admin: '/overview',
  }[key]
  await page.waitForURL((url) => url.pathname === landing)
}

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

async function saveScreenshot(name) {
  await mkdir(screenshots, { recursive: true })
  await ready(page)
  await page.screenshot({
    path: path.join(screenshots, name),
    fullPage: true,
  })
}

try {
  await signIn('office')
  await openMyProjects()
  const projectCard = page.getByRole('row').filter({
    hasText: '示範廠擴建機電工程',
  })
  await projectCard.getByRole('link', { name: '開啟專案' }).click()
  // 專案頁籤「查驗單」→ 開單詳情 → 派出（舊的查核計畫層已不存在）。
  await page.getByRole('link', { name: '查驗單', exact: true }).first().click()
  await page.getByRole('heading', { name: '查驗單' }).first().waitFor()
  await page.getByText('擴建廠機房派工示範').first().click()
  await page.getByRole('heading', { name: '擴建廠機房派工示範' }).waitFor()
  await page.getByRole('button', { name: '派出', exact: true }).click()
  await page.getByRole('button', { name: '確認派出' }).click()
  await page.getByRole('button', { name: '確認派出' }).waitFor({
    state: 'hidden',
  })
  await page.getByText('待填', { exact: true }).first().waitFor()
  await saveScreenshot('01-office-dispatch.png')

  await signIn('field')
  await page.getByText('擴建廠機房派工示範').first().click()
  await page.getByRole('heading', { name: '擴建廠機房派工示範' }).waitFor()
  await page.getByRole('tab', { name: /^(項目|檢查項目)（/ }).waitFor()
  await page.getByRole('button', { name: '開始填寫' }).first().waitFor()
  await saveScreenshot('02-field-task-detail.png')
  await page.getByRole('button', { name: '開始填寫' }).first().click()
  await page.getByRole('heading', { name: '排水橫管坡度' }).waitFor()
  await saveScreenshot('03-field-task-started.png')

  await signIn('admin')
  await page
    .getByRole('navigation', { name: '管理功能' })
    .getByRole('link', { name: '全部專案', exact: true })
    .click()
  await page.getByRole('heading', { name: '全部專案', exact: true }).waitFor()
  await assertDashboard(page)
  await saveScreenshot('04-dashboard-progress.png')
  const workloadFilter = page
    .getByRole('group', { name: '檢視方式' })
    .getByRole('button', { name: '依人員' })
  await workloadFilter.click()
  // 檢視方式由網址帶狀態，等人員列出現再驗按鈕狀態。
  await page.getByText('吳怡君').waitFor()
  assert.equal(await workloadFilter.getAttribute('aria-pressed'), 'true')
  await saveScreenshot('05-dashboard-workload.png')

  process.stdout.write(
    JSON.stringify(
      {
        result: 'PASS',
        browser: 'Google Chrome via Playwright',
        project: result.projects.B,
        walkthrough_task: result.tasks.B_walkthrough,
        screenshots: 5,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}

async function assertDashboard(currentPage) {
  // 等概況 API 完成，避免只依賴靜態標題就讀取尚未載入的數字。
  await currentPage.locator('[aria-label="概況"][aria-busy="false"]').waitFor({
    state: 'visible',
  })
  await currentPage.getByText('已完成').first().waitFor()
  const progressFilter = currentPage
    .getByRole('group', { name: '檢視方式' })
    .getByRole('button', { name: '依專案', exact: true })
  await progressFilter.waitFor()
  assert.equal(await progressFilter.getAttribute('aria-pressed'), 'true')
  assert.ok(result.tasks.B_completed)
  assert.ok(result.tasks.B_walkthrough)
  const dashboard = await currentPage.locator('main').innerText()
  assert.match(dashboard, /進行中\s*[1-9]/)
  assert.match(dashboard, /已完成\s*[1-9]/)
}
