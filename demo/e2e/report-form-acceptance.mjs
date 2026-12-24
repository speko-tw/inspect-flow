import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

// #907：以真後端驗草稿接續、舊預覽與同份重產；不攔截或替換 API。
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
assert.ok(work, '必須指定隔離 DEMO_WORK_DIR')
const output = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(output, '截圖與下載必須放在 repo 外的指定目錄')
await mkdir(output, { recursive: true })
const seed = JSON.parse(await readFile(path.join(work, 'seed-result.json')))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const evidence = []
async function capture(name) {
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth,
  ), `頁面橫向溢出：${name}`)
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true })
  evidence.push(name)
}
async function captureThemes(name) {
  for (const width of [1280, 375]) {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
      await page.setViewportSize({ width, height: 1000 })
      await capture(`${name}-${width}-${theme}`)
    }
  }
}
try {
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill('demo-office')
  await page.getByLabel('密碼', { exact: true }).fill('DemoOffice2026')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/projects')
  const project = page.getByRole('row').filter({ hasText: '示範廠擴建機電工程' })
  await project.getByRole('link', { name: '開啟專案' }).click()
  await page.getByRole('link', { name: '報告', exact: true }).click()
  await captureThemes('list')
  await page.getByRole('button', { name: '新增報告' }).click()
  const checkboxes = page.locator('.report-preview-item-main input:not(:disabled)')
  await checkboxes.first().waitFor()
  await checkboxes.first().check()
  await captureThemes('selection')
  await page.getByRole('button', { name: '下一步：填寫報告資料' }).click()
  await page.getByRole('heading', { name: '填寫報告資料', exact: true }).waitFor()
  assert.match(await page.getByLabel('文件編號', { exact: true }).inputValue(), /RPT-\d{3,}$/)
  const original = await page.getByLabel('工程名稱', { exact: true }).inputValue()
  await page.getByLabel('工程名稱', { exact: true }).fill('DEMO 契約工程名稱')
  await page.getByText('每份報告都要這樣印的話，請專案管理者修改專案資料。').waitFor()
  await page.getByRole('button', { name: '還原工程名稱' }).click()
  assert.equal(await page.getByLabel('工程名稱', { exact: true }).inputValue(), original)
  await page.getByLabel('工程名稱', { exact: true }).fill('DEMO 契約工程名稱')
  await page.getByLabel('報告日期', { exact: true }).fill('2026-12-20')
  await page.getByRole('button', { name: '儲存草稿', exact: true }).click()
  await page.getByText('草稿已儲存，可以從列表繼續填寫。').waitFor()
  const reportUrl = page.url()
  const reportId = new URL(reportUrl).searchParams.get('report')
  assert.ok(reportId)
  await page.reload()
  await page.getByRole('button', { name: '繼續填寫', exact: true }).click()
  assert.equal(await page.getByLabel('工程名稱', { exact: true }).inputValue(), 'DEMO 契約工程名稱')
  // 改範圍會先存文字，再以同一報告更新選取；不得悄悄覆蓋手填值。
  await page.getByLabel('報告名稱', { exact: true }).fill('DEMO 自訂報告名稱')
  await page.getByRole('button', { name: '回到挑選', exact: true }).click()
  await page.getByRole('heading', { name: '挑選查核項目' }).waitFor()
  // 勾選最後一個可選項目：分區不同，預設名稱才會跟著變。
  await page.locator('.report-preview-item-main input:not(:disabled)').last().check()
  await page.getByRole('button', { name: '下一步：填寫報告資料' }).click()
  await page.getByText(/新預設名稱是/).first().waitFor()
  // 提示由詳情推導：重新整理後仍在，不靠畫面狀態。
  await page.reload()
  await page.getByText(/新預設名稱是/).first().waitFor()
  await page.getByRole('button', { name: '保留目前填寫', exact: true }).click()
  await page.getByText(/新預設名稱是/).first().waitFor({ state: 'detached' })
  // 選過「保留」記在報告上：再重新整理也不再追問。
  await page.reload()
  await page.getByLabel('報告名稱', { exact: true }).waitFor()
  assert.equal(await page.getByText(/新預設名稱是/).count(), 0)
  assert.equal(await page.getByLabel('報告名稱', { exact: true }).inputValue(), 'DEMO 自訂報告名稱')
  assert.equal(new URL(page.url()).searchParams.get('report'), reportId)
  for (const width of [1280, 375, 360]) {
    for (const theme of ['light', 'dark']) {
      const response = await page.request.patch(`${base}/api/v1/auth/me`, { data: { appearance: theme } })
      assert.equal(response.status(), 200)
      await page.evaluate((value) => {
        localStorage.setItem('inspectflow.appearance', value)
        document.documentElement.dataset.theme = value
      }, theme)
      await page.setViewportSize({ width, height: 1000 })
      await capture(`form-${width}-${theme}`)
    }
  }
  await page.getByRole('button', { name: '儲存並產生報告', exact: true }).click()
  await page.getByRole('heading', { name: '報告詳情', exact: true }).waitFor({ timeout: 90000 })
  const detailUrl = `${base}/api/v1/projects/${seed.projects.B}/reports/${reportId}`
  const detailResponse = await page.request.get(detailUrl)
  assert.equal(detailResponse.status(), 200)
  const detail = await detailResponse.json()
  assert.equal(detail.status, 'PENDING_ISSUE')
  assert.equal(detail.preview_form.text_fields['header.project.name'], 'DEMO 契約工程名稱')
  for (const extension of ['docx', 'pdf']) {
    const response = await page.request.get(base + detail.downloads[extension])
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-disposition'], new RegExp(`_A\\.${extension}`))
    const link = page.getByRole('link', { name: `下載預覽 ${extension.toUpperCase()}`, exact: true })
    assert.ok((await link.boundingBox()).height >= 44, '下載命中區至少 44px')
    const body = await response.body()
    assert.ok(body.length > 1000)
    await writeFile(path.join(output, `first.${extension}`), body)
  }
  await page.getByRole('button', { name: '修改報告表單' }).click()
  await page.getByLabel('工程名稱', { exact: true }).fill('DEMO 第二次工程名稱')
  await page.getByRole('button', { name: '儲存草稿', exact: true }).click()
  await page.getByText('資料已變動', { exact: true }).waitFor()
  assert.equal(await page.locator('.report-paper strong').textContent(), 'DEMO 契約工程名稱')
  await page.getByRole('link', { name: '下載舊預覽 DOCX' }).waitFor()
  for (const width of [1280, 375]) {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
      await page.setViewportSize({ width, height: 1000 })
      await capture(`detail-stale-${width}-${theme}`)
    }
  }
  await page.getByRole('button', { name: '重新產生', exact: true }).click()
  await page.getByText('預覽已產生，請下載核對。').waitFor({ timeout: 90000 })
  // 產生成功後焦點停在操作區內的成功訊息（UDS-R18）。
  await page.waitForFunction(() => document.activeElement?.textContent === '預覽已產生，請下載核對。')
  const regenerated = await (await page.request.get(detailUrl)).json()
  assert.equal(regenerated.id, reportId)
  assert.equal(regenerated.preview_stale, false)
  assert.equal(regenerated.preview_form.text_fields['header.project.name'], 'DEMO 第二次工程名稱')
  assert.equal(regenerated.revision_label, 'A')
  await page.getByRole('button', { name: '回到報告列表', exact: true }).click()
  // 列表要有「內容」與「最後更新」欄。
  await page.locator('.report-records [data-label="最後更新"]').first().waitFor()
  await page.locator('.report-records [data-label="內容"]').filter({ hasText: /\d+ 個項目／\d+ 張照片/ }).first().waitFor()
  const row = page.locator('.report-records > li').filter({
    has: page.locator(`a[href$="report=${reportId}"]`),
  })
  await row.getByRole('button', { name: '捨棄草稿', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await (await page.request.get(detailUrl)).json()).status, 'PENDING_ISSUE')
  assert.ok((await (await page.request.get(detailUrl)).json()).snapshot_sha256)

  await row.getByRole('button', { name: '查看報告', exact: true }).click()
  await page.getByRole('link', { name: '前往查核項目修正來源' }).click()
  await page.waitForURL((url) => url.pathname.endsWith('/inspection-items'))
  await page.getByRole('heading', { name: '專案查核項目', exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  await writeFile(path.join(output, 'evidence.json'), JSON.stringify({
    status: 'PASS', reportId, screenshots: evidence, pageErrors: errors,
    checks: ['UI entry', 'selection', 'draft resume', 'restore', 'date',
      'real DOCX/PDF', 'stale snapshot', 'regenerate same report',
      'discard cancel', '360/375/1280 light/dark overflow'],
  }, null, 2))
  console.log('PASS', JSON.stringify({ reportId, screenshots: evidence.length }))
} finally { await browser.close() }
