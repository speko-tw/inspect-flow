import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'
import { ready } from './walkthrough-ready.mjs'

const base = demoBaseUrl()
const output = process.env.DEMO_SCREENSHOTS_DIR ?? '/private/tmp/931-shots-r1'
const work = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-demo-e2e'
const seed = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const roles = [
  [
    'admin',
    'DemoAdmin2026',
    '/overview',
    [
      '全部專案',
      '我的查驗單',
      '我的專案',
      '檢查表範本',
      '人員與公司',
      '操作紀錄',
    ],
    false,
  ],
  [
    'demo-manager',
    'DemoManager2026',
    '/overview',
    ['全部專案', '我的專案'],
    false,
  ],
  [
    'demo-office',
    'DemoOffice2026',
    '/projects',
    ['我的查驗單', '我的專案', '檢查表範本'],
    false,
  ],
  [
    'demo-field-a',
    'DemoFieldA2026',
    '/sheets',
    ['我的查驗單', '我的專案'],
    false,
  ],
  [
    'demo-field-b',
    'DemoFieldB2026',
    '/sheets',
    ['我的查驗單', '我的專案'],
    false,
  ],
  [
    'demo-template-manager',
    'DemoTemplate2026',
    '/templates',
    ['檢查表範本'],
    false,
  ],
  [
    'demo-people-manager',
    'DemoPeople2026',
    '/accounts',
    ['人員與公司'],
    false,
  ],
  [
    'demo-consultant',
    'DemoConsultant2026',
    `/projects/${seed.projects.B}/sheets`,
    ['我的專案'],
    false,
  ],
  ['demo-no-access', 'DemoNoAccess2026', '/welcome', [], false],
]
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--no-sandbox'],
})

try {
  await mkdir(output, { recursive: true })
  for (const [username, password, landing, nav, hasManagement] of roles) {
    const context = await browser.newContext({
      colorScheme: 'light',
      viewport: { width: 1280, height: 900 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(base)
    await page.getByLabel('帳號名稱或 Email').fill(username)
    await page.getByLabel('密碼', { exact: true }).fill(password)
    await page.getByRole('button', { name: '登入', exact: true }).click()
    await page.waitForURL((url) => url.pathname === landing)
    await page.locator('main h1').first().waitFor()
    assert.ok(await page.locator('main h1').first().innerText())
    await page.locator('.app-header-personal-trigger').waitFor()
    const navigation = page.locator('nav.app-header-nav')
    await navigation.waitFor({ state: 'attached' })
    if (nav.length) {
      await navigation.waitFor({ state: 'visible' })
    } else {
      await navigation.waitFor({ state: 'hidden' })
    }
    await page.waitForFunction(
      ({ expected, wantsManagement }) => {
        const nav = document.querySelector('nav.app-header-nav')
        const actual = [...(nav?.querySelectorAll(':scope > a') ?? [])].map(
          (link) => link.textContent?.trim(),
        )
        return (
          JSON.stringify(actual) === JSON.stringify(expected) &&
          Boolean(nav?.querySelector('.app-header-management-trigger')) ===
            wantsManagement
        )
      },
      { expected: nav, wantsManagement: hasManagement },
    )
    const appearance = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      prefersLight: matchMedia('(prefers-color-scheme: light)').matches,
    }))
    assert.ok(
      appearance.theme === 'light' ||
        (appearance.theme === 'system' && appearance.prefersLight),
      `${username} should render light: ${JSON.stringify(appearance)}`,
    )

    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          }),
      )
      // 頁首先於概況資料出現；必須等真實數字完成。
      if (landing === '/overview') {
        await page.locator('[aria-label="概況"][aria-busy="false"]').waitFor()
      }
      const filename = `${username}-${width}.png`
      await ready(page)
      await page.screenshot({
        path: path.join(output, filename),
        fullPage: true,
      })
      process.stdout.write(`${username}\t${landing}\t${width}\t${filename}\n`)
    }
    await context.close()
  }
} finally {
  await browser.close()
}
