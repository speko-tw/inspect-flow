import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

// #907 審查必修 1：產生報告後來源被更正，重新產生的 DOCX 必須是最新內容，
// 不得漏掉判定、實測值或照片；以真後端與真 DOCX 驗證，不攔截 API。
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
assert.ok(work, '必須指定隔離 DEMO_WORK_DIR')
const output = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(output, '截圖與下載必須放在 repo 外的指定目錄')
await mkdir(output, { recursive: true })
const seed = JSON.parse(await readFile(path.join(work, 'seed-result.json')))
const projectId = seed.projects.B
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const shots = []
const api = (method, endpoint, data) =>
  page.request.fetch(`${base}/api/v1${endpoint}`, {
    method,
    ...(data === undefined ? {} : { data }),
  })

async function capture(name) {
  for (const width of [1280, 375]) {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value
      }, theme)
      await page.setViewportSize({ width, height: 1000 })
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `頁面橫向溢出：${name}-${width}-${theme}`,
      )
      await page.screenshot({
        path: path.join(output, `${name}-${width}-${theme}.png`),
        fullPage: true,
      })
      shots.push(`${name}-${width}-${theme}`)
    }
  }
}

function docxText(buffer, file) {
  return execFileSync('unzip', ['-p', file, 'word/document.xml'], {
    maxBuffer: 64 * 1024 * 1024,
  }).toString('utf8')
}

try {
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill('demo-office')
  await page.getByLabel('密碼', { exact: true }).fill('DemoOffice2026')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/projects')

  // 挑一個有實測值的已完成項目，用正式 API 取得它的任務與結果版次。
  const sources = await (
    await api('GET', `/projects/${projectId}/report-preview/sources`)
  ).json()
  let target
  for (const item of sources.items) {
    if (!item.eligible) continue
    const results = await (
      await api('GET', `/inspection-tasks/${item.task_id}/results`)
    ).json()
    const found = results.items.find((entry) => entry.item_id === item.id)
    const point = found?.points.find(
      (entry) => entry.result?.measurements.length > 0,
    )
    if (point) {
      target = { item, point }
      break
    }
  }
  assert.ok(target, 'DEMO 資料要有已完成且帶實測值的項目')

  const project = page.getByRole('row').filter({ hasText: '示範廠擴建機電工程' })
  await project.getByRole('link', { name: '開啟專案' }).click()
  await page.getByRole('link', { name: '報告', exact: true }).click()
  await page.getByRole('button', { name: '新增報告' }).click()
  const row = page.locator('li').filter({ hasText: target.item.title }).first()
  await row.locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: '下一步：填寫報告資料' }).click()
  await page.getByRole('heading', { name: '填寫報告資料', exact: true }).waitFor()
  await page.getByRole('button', { name: '儲存並產生報告', exact: true }).click()
  await page.getByRole('heading', { name: '報告詳情', exact: true }).waitFor({
    timeout: 90000,
  })
  const reportId = new URL(page.url()).searchParams.get('report')
  assert.ok(reportId)
  const detailPath = `/projects/${projectId}/reports/${reportId}`
  const first = await (await api('GET', detailPath)).json()
  assert.equal(first.status, 'PENDING_ISSUE')
  assert.ok(first.snapshot_sha256 && first.generated_at)

  // 更正實測值（用正式更正 API）：舊預覽變「資料已變動」並說明改了什麼。
  const measurement = target.point.result.measurements[0]
  // 每次都用新值，讓腳本在同一個示範環境可重複執行。
  const stamp = String(Date.now()).slice(-6)
  const corrected = measurement.value && /^[\d.]+$/.test(measurement.value)
    ? `9${stamp}.5`
    : `E2E-${stamp}`
  const response = await api(
    'PATCH',
    `/inspection-tasks/${target.item.task_id}/results/${target.point.point_id}`,
    {
      expected_revision: target.point.result.revision,
      measurements: [{ field_id: measurement.field_id, value: corrected }],
      reason: 'E2E 驗證更正後重新產生',
    },
  )
  assert.equal(response.status(), 200, await response.text())
  await page.reload()
  await page.getByText(/資料已變動。舊預覽/).waitFor()
  const warning = page.locator('.report-warning').filter({ hasText: '變動了什麼' })
  await warning.waitFor()
  assert.match(await warning.innerText(), /實測值|查核結果|查核資料有修改/)
  await capture('drift-stale')

  // 重新產生：自動對回最新的量測，DOCX 必須含更正後的值且不含舊值。
  await page.getByRole('button', { name: '重新產生', exact: true }).click()
  await page.getByText('預覽已產生，請下載核對。').waitFor({ timeout: 90000 })
  const second = await (await api('GET', detailPath)).json()
  assert.equal(second.preview_stale, false)
  assert.notEqual(second.snapshot_sha256, first.snapshot_sha256)
  const docx = await (await api('GET', `${detailPath}/preview.docx`)).body()
  const file = path.join(output, 'drift-regenerated.docx')
  await writeFile(file, docx)
  const xml = docxText(docx, file)
  assert.ok(xml.includes(corrected), '重新產生的 DOCX 必須含更正後的實測值')
  assert.ok(
    !measurement.value || measurement.value === corrected ||
      !xml.includes(`>${measurement.value}<`),
    '重新產生的 DOCX 不得還留著舊實測值',
  )
  assert.ok(second.preview_counts.photos >= 1, '照片不得漏掉')
  await capture('drift-regenerated')
  assert.deepEqual(errors, [])
  await writeFile(path.join(output, 'drift-evidence.json'), JSON.stringify({
    status: 'PASS', reportId, screenshots: shots, pageErrors: errors,
    docxContains: corrected, previousValue: measurement.value,
  }, null, 2))
  console.log('PASS', JSON.stringify({ reportId, screenshots: shots.length }))
} finally {
  await browser.close()
}
