import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
const screenshots = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(work && screenshots, '請指定本次隔離 DEMO 與截圖目錄')
const seed = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const results = []
const errors = []

async function login(
  page,
  username = 'demo-office',
  password = 'DemoOffice2026',
) {
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(username)
  await page.getByLabel('密碼', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.getByLabel('帳號名稱或 Email').waitFor({ state: 'detached' })
}

async function edit(page) {
  await page.locator(`a[href="/projects/${seed.projects.B}"]`).first().click()
  await page
    .getByRole('region', { name: '專案相關公司' })
    .getByText('DEMO 示範業主公司')
    .waitFor()
  await page.getByRole('link', { name: '修改專案', exact: true }).click()
  await page.getByLabel('業主', { exact: true }).waitFor()
}

async function noOverflow(page) {
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  )
  const controls = await page
    .getByRole('region', { name: '專案相關公司' })
    .locator('input, select, button')
    .evaluateAll((nodes) =>
      nodes.map((el) => el.getBoundingClientRect().height),
    )
  assert.ok(
    controls.every((height) => height >= 44),
    JSON.stringify(controls),
  )
}

try {
  await mkdir(screenshots, { recursive: true })
  // 僅本次隔離 DEMO：重跑前用正式恢復操作回到進行中。
  const prepare = await browser.newContext()
  const preparePage = await prepare.newPage()
  await login(preparePage)
  await preparePage.goto(`${base}/projects/${seed.projects.B}`)
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await prepare.request.get(
      `${base}/api/v1/projects/${seed.projects.B}/lifecycle`,
    )
    assert.equal(current.status(), 200)
    if ((await current.json()).state === 'ACTIVE') break
    await preparePage
      .getByRole('region', { name: '專案狀態', exact: true })
      .getByRole('button', { name: '恢復專案', exact: true })
      .click()
    const box = preparePage.getByRole('group', {
      name: '恢復專案？',
      exact: true,
    })
    await box.getByLabel('恢復原因（必填）').fill('DEMO 重跑公司設定驗收')
    await box.getByRole('button', { name: '恢復專案', exact: true }).click()
    await box.waitFor({ state: 'detached' })
  }
  await prepare.close()
  for (const width of [1280, 375]) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        colorScheme,
      })
      const page = await context.newPage()
      await login(page)
      await edit(page)
      const designer = page.getByLabel('設計單位', { exact: true })
      // 上輪若在保存後中斷，先還原本測試角色，確保下列真有變更。
      if (await designer.inputValue()) {
        await designer.selectOption('')
        await page
          .getByRole('button', { name: '儲存相關公司', exact: true })
          .click()
        await page.getByText('專案相關公司已儲存。', { exact: true }).waitFor()
      }
      assert.equal(await designer.inputValue(), '')
      const projectName = page.getByLabel('工程名稱', { exact: true })
      const originalName = await projectName.inputValue()
      await projectName.fill(`${originalName}（未儲存測試）`)
      await designer.selectOption(seed.company_id)
      let writes = 0
      page.on('request', (request) => {
        if (request.method() === 'PUT' && request.url().endsWith('/companies'))
          writes++
      })
      const search = page.getByLabel('搜尋設計單位公司', { exact: true })
      await search.fill('示範')
      await search.press('Enter')
      assert.equal(writes, 0)
      for (let attempt = 0; attempt < 2; attempt++) {
        await page
          .getByRole('button', { name: '儲存專案', exact: true })
          .click()
        const warning = page
          .getByRole('alert')
          .filter({ hasText: '相關公司還沒儲存' })
        await warning.waitFor()
        assert.equal(
          await warning.evaluate((el) => document.activeElement === el),
          true,
        )
      }
      await designer.focus()
      await page.keyboard.press('Tab')
      assert.equal(
        await page
          .getByLabel('搜尋專案管理單位公司', { exact: true })
          .evaluate((el) => el === document.activeElement),
        true,
      )
      await page
        .getByRole('button', { name: '儲存相關公司', exact: true })
        .click()
      await page.getByText('專案相關公司已儲存。', { exact: true }).waitFor()
      const response = await context.request.get(
        `${base}/api/v1/projects/${seed.projects.B}/companies`,
      )
      assert.equal(response.status(), 200)
      const saved = await response.json()
      assert.equal(
        saved.items.find((row) => row.role_key === 'designer').company_id,
        seed.company_id,
      )
      assert.equal(
        await projectName.inputValue(),
        `${originalName}（未儲存測試）`,
      )
      await projectName.fill(originalName)
      await noOverflow(page)
      const filename = `${width}-${colorScheme}-project-companies.png`
      await page.screenshot({
        path: path.join(screenshots, filename),
        fullPage: true,
      })
      await page.setViewportSize({ width: 360, height: 1000 })
      await noOverflow(page)
      // 清除本輪角色，下一輪也真正改值並留下保存回應。
      await designer.selectOption('')
      await page
        .getByRole('button', { name: '儲存相關公司', exact: true })
        .click()
      await page.getByText('專案相關公司已儲存。', { exact: true }).waitFor()
      results.push({
        width,
        colorScheme,
        saveAndRemove: 'PASS',
        keyboard: 'PASS',
        noOverflow360: 'PASS',
        screenshot: filename,
      })
      await context.close()
    }
  }
  const context = await browser.newContext()
  const first = await context.newPage()
  await login(first)
  await edit(first)
  const supervisor = first.getByLabel('監造', { exact: true })
  if (await supervisor.inputValue()) {
    await supervisor.selectOption('')
    await first
      .getByRole('button', { name: '儲存相關公司', exact: true })
      .click()
    await first.getByText('專案相關公司已儲存。', { exact: true }).waitFor()
  }
  const second = await context.newPage()
  await second.goto(first.url())
  await second.getByLabel('業主', { exact: true }).waitFor()
  await first.getByLabel('監造', { exact: true }).selectOption(seed.company_id)
  await second
    .getByLabel('設計單位', { exact: true })
    .selectOption(seed.company_id)
  await first
    .getByRole('button', { name: '儲存相關公司', exact: true })
    .click()
  await first.getByText('專案相關公司已儲存。', { exact: true }).waitFor()
  await second
    .getByRole('button', { name: '儲存相關公司', exact: true })
    .click()
  await second.getByText(/公司設定已由其他人修改/).waitFor()
  assert.equal(
    await second.getByLabel('設計單位', { exact: true }).inputValue(),
    seed.company_id,
  )
  await second.screenshot({
    path: path.join(screenshots, 'revision-conflict.png'),
    fullPage: true,
  })
  await second
    .getByRole('button', { name: '重新載入公司設定…', exact: true })
    .click()
  await second
    .getByRole('button', { name: '捨棄變更並重新載入', exact: true })
    .click()
  await second.getByLabel('業主', { exact: true }).waitFor()
  assert.equal(
    await second.getByLabel('設計單位', { exact: true }).inputValue(),
    '',
  )
  assert.equal(
    await second.getByLabel('監造', { exact: true }).inputValue(),
    seed.company_id,
  )
  assert.equal(
    await second
      .getByRole('heading', { name: '專案相關公司' })
      .evaluate((el) => document.activeElement === el),
    true,
  )
  await context.close()
  results.push({
    revisionConflict: 'PASS',
    preservedDraft: 'PASS',
    explicitReload: 'PASS',
    reloadFocus: 'PASS',
  })
  const viewer = await browser.newContext()
  const page = await viewer.newPage()
  await login(page, 'demo-consultant', 'DemoConsultant2026')
  // 唯讀使用者從畫面入口開啟專案，沒有修改入口或候選請求。
  const candidates = []
  page.on('request', (request) => {
    if (request.url().includes('/companies/candidates'))
      candidates.push(request.url())
  })
  await page.locator(`a[href="/projects/${seed.projects.B}"]`).first().click()
  await page
    .getByRole('region', { name: '專案相關公司' })
    .getByText('DEMO 示範業主公司')
    .waitFor()
  assert.equal(
    await page.getByRole('link', { name: '修改專案', exact: true }).count(),
    0,
  )
  assert.deepEqual(candidates, [])
  results.push({ readOnly: 'PASS', noCandidateRequest: 'PASS' })
  await viewer.close()
  const lifecycle = await browser.newContext()
  const lifecyclePage = await lifecycle.newPage()
  await login(lifecyclePage)
  const home = `${base}/projects/${seed.projects.B}`
  await lifecyclePage.goto(home)
  await lifecyclePage
    .getByRole('button', { name: '結案專案', exact: true })
    .click()
  await lifecyclePage
    .getByRole('group', { name: '結案專案？', exact: true })
    .getByRole('button', { name: '結案專案', exact: true })
    .click()
  await lifecyclePage.getByText('專案已結案。', { exact: true }).waitFor()
  await lifecyclePage
    .getByRole('link', { name: '修改相關公司', exact: true })
    .click()
  await lifecyclePage
    .getByLabel('設計單位', { exact: true })
    .selectOption(seed.company_id)
  await lifecyclePage
    .getByRole('button', { name: '儲存相關公司', exact: true })
    .click()
  await lifecyclePage
    .getByText('專案相關公司已儲存。', { exact: true })
    .waitFor()
  assert.equal(
    await lifecyclePage
      .getByRole('button', { name: '儲存專案', exact: true })
      .count(),
    0,
  )
  await lifecyclePage.screenshot({
    path: path.join(screenshots, 'closed-company-edit.png'),
    fullPage: true,
  })
  await lifecyclePage.goto(home)
  await lifecyclePage
    .getByRole('button', { name: '封存專案', exact: true })
    .click()
  await lifecyclePage
    .getByRole('group', { name: '封存專案？', exact: true })
    .getByRole('button', { name: '封存專案', exact: true })
    .click()
  await lifecyclePage.getByText('專案已封存。', { exact: true }).waitFor()
  const archivedCandidates = []
  lifecyclePage.on('request', (request) => {
    if (request.url().includes('/companies/candidates'))
      archivedCandidates.push(request.url())
  })
  await lifecyclePage.goto(`${home}/edit`)
  await lifecyclePage
    .getByRole('heading', { name: '專案相關公司', exact: true })
    .waitFor()
  assert.equal(
    await lifecyclePage
      .getByRole('button', { name: '儲存相關公司', exact: true })
      .count(),
    0,
  )
  assert.deepEqual(archivedCandidates, [])
  await lifecyclePage.screenshot({
    path: path.join(screenshots, 'archived-company-readonly.png'),
    fullPage: true,
  })
  await lifecycle.close()
  results.push({
    closedCompanySave: 'PASS',
    archivedReadOnly: 'PASS',
    archivedNoCandidateRequest: 'PASS',
  })
  assert.deepEqual(errors, [])
  await writeFile(
    path.join(screenshots, 'results.json'),
    JSON.stringify({ status: 'PASS', results, pageErrors: errors }, null, 2),
  )
  console.log(
    JSON.stringify({ status: 'PASS', results, pageErrors: errors }, null, 2),
  )
} finally {
  await browser.close()
}
