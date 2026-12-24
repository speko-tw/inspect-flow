import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

// #909：真後端與真轉檔；僅在兩次提交成功後中斷回應以驗證重讀。
const base = demoBaseUrl()
const output = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(output, '必須指定 repo 外的截圖與下載目錄')
assert.ok(process.env.DEMO_WORK_DIR, '必須指定隔離 DEMO_WORK_DIR')
const seed = JSON.parse(
  await readFile(path.join(process.env.DEMO_WORK_DIR, 'seed-result.json')),
)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 375, height: 900 } })
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const positions = []
const captures = []
const retries = []
const lostResponses = []
const droppedRequests = []
page.on('requestfailed', (request) => {
  if (/:issue$|:revise$/.test(request.url()))
    droppedRequests.push({ url: request.url(), failure: request.failure() })
})
let dropIssueResponse = true
async function capture(name, result) {
  console.log('檢查畫面', name)
  if (result) {
    const bounds = await result.boundingBox()
    const viewport = page.viewportSize()
    assert.ok(
      bounds &&
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= viewport.width + 1 &&
        bounds.y + bounds.height <= viewport.height + 1,
      `操作結果自動揭露失敗：${name} ${JSON.stringify(bounds)}`,
    )
    positions.push({ name, automatic: true, viewport, bounds })
  }
  for (const width of [375, 1280, 360]) {
    for (const theme of ['light', 'dark']) {
      const height = width < 640 ? 812 : 900
      await page.setViewportSize({ width, height })
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value
      }, theme)
      if (result) {
        await result.scrollIntoViewIfNeeded()
        const bounds = await result.boundingBox()
        assert.ok(
          bounds &&
            bounds.x >= 0 &&
            bounds.y >= 0 &&
            bounds.x + bounds.width <= width + 1 &&
            bounds.y + bounds.height <= height + 1,
          `結果必須完整落在畫面內：${name} ${width} ${JSON.stringify(bounds)}`,
        )
        positions.push({ name, width, theme, bounds })
      }
      if (name === 'pending' || name === 'changed') {
        const cluster = page.locator('.report-primary-actions')
        await cluster.scrollIntoViewIfNeeded()
        const bounds = await cluster.boundingBox()
        // 捲動位置只到整數像素，版面卻有小數，上緣容許不到 1 像素的誤差。
        assert.ok(
          bounds &&
            bounds.height <= height &&
            bounds.y > -1 &&
            bounds.y + bounds.height <= height + 1,
          '主要操作須在同一視窗內',
        )
        await page.screenshot({
          path: path.join(output, `operations-${name}-${width}-${theme}.png`),
        })
        positions.push({ name, width, theme, cluster: bounds })
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name,
      )
      const file = `${name}-${width}-${theme}.png`
      await page.screenshot({ path: path.join(output, file), fullPage: true })
      captures.push(file)
    }
  }
}
async function download(label, file) {
  const link = page.getByRole('link', { name: label, exact: true })
  await link.scrollIntoViewIfNeeded()
  const box = await link.boundingBox()
  assert.ok(box.height >= 44)
  if (file === 'preview.pdf') {
    const href = await link.getAttribute('href')
    await link.click()
    const response = await page.request.get(base + href)
    assert.equal(response.status(), 200)
    await writeFile(path.join(output, file), await response.body())
    return
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    link.click(),
  ])
  await download.saveAs(path.join(output, file))
}
// Word 的 savePreviewPicture 設定不是浮水印；只比對文字與圖形標記。
function documentText(file, extension) {
  if (extension === 'pdf')
    return execFileSync('pdftotext', ['-layout', file, '-'], {
      encoding: 'utf8',
    })
  const script = [
    'import sys, zipfile',
    'from xml.etree import ElementTree as ET',
    'with zipfile.ZipFile(sys.argv[1]) as z:',
    '    roots = [ET.fromstring(z.read(n)) for n in z.namelist()',
    "             if n.startswith('word/') and n.endswith('.xml')]",
    "print(''.join(''.join(root.itertext()) for root in roots))",
    "print(''.join(e.get('string', '') for r in roots for e in r.iter()))",
    "ids = (e.get('id', '') for r in roots for e in r.iter())",
    "print(''.join(i for i in ids",
    "              if i.startswith('InspectFlowPreviewWatermark')))",
  ].join('\n')
  return execFileSync('python3', ['-c', script, file], { encoding: 'utf8' })
}

async function issue() {
  await page.getByRole('button', { name: '核發報告', exact: true }).click()
  const box = page.getByRole('group', { name: '核發這份報告？' })
  await capture('confirm', box)
  if (dropIssueResponse) {
    dropIssueResponse = false
    await page.route(
      /\/api\/v1\/projects\/[^/]+\/reports\/[^/]+:issue$/,
      async (route) => {
        const response = await route.fetch({ timeout: 90000 })
        assert.equal(response.status(), 200, await response.text())
        lostResponses.push({
          action: 'issue',
          serverStatus: response.status(),
          body: await response.json(),
        })
        await route.abort('failed')
      },
      { times: 1 },
    )
    await page.getByRole('button', { name: /^(確認|仍要)核發$/ }).click()
  } else
    for (let attempt = 0; attempt < 2; attempt++) {
      const responsePromise = page.waitForResponse(
        (response) => /(?:%3A|:)issue$/.test(response.url()),
        { timeout: 90000 },
      )
      await page.getByRole('button', { name: /^(確認|仍要)核發$/ }).click()
      const response = await responsePromise
      if (response.status() === 200) break
      const failure = await response.json()
      retries.push({ status: response.status(), error: failure.error })
      assert.equal(response.status(), 503, '只重試真實轉檔暫時失敗')
      assert.equal(attempt, 0, '第二次核發仍失敗即停止，不無限重試')
      const error = box.getByRole('alert')
      await error.waitFor()
      await capture('issue-failure', error)
    }
  const result = page
    .getByRole('status')
    .filter({ hasText: '系統不會幫你寄出' })
  await result.waitFor({ timeout: 90000 })
  await capture('issued', result)
}

try {
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill('demo-office')
  await page.getByLabel('密碼', { exact: true }).fill('DemoOffice2026')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/projects')
  // 專案入口由列表點入，避免用深連結掩蓋缺少導覽。
  await page.setViewportSize({ width: 1280, height: 900 })
  await page
    .getByRole('row')
    .filter({ hasText: '示範廠擴建機電工程' })
    .getByRole('link', { name: '開啟專案' })
    .click()
  await page.getByRole('link', { name: '報告', exact: true }).click()
  await page.getByRole('button', { name: '新增報告', exact: true }).click()
  await page
    .locator('.report-preview-item-main input:not(:disabled)')
    .first()
    .check()
  await page.getByRole('button', { name: '下一步：填寫報告資料' }).click()
  await page
    .getByLabel('報告名稱', { exact: true })
    .fill('DEMO 核發全流程報告')
  await page
    .getByLabel('工程名稱', { exact: true })
    .fill('DEMO 核發內容驗收工程')
  await page
    .getByRole('button', { name: '儲存並產生報告', exact: true })
    .click()
  await page
    .getByRole('heading', { name: '報告詳情', exact: true })
    .waitFor({ timeout: 90000 })
  const firstId = new URL(page.url()).searchParams.get('report')
  const apiBase = `${base}/api/v1/projects/${seed.projects.B}/reports`
  assert.ok(firstId)
  await capture('pending')
  assert.equal(await page.getByText(/^版次歷史/).count(), 0, '單版不顯示歷史')
  await download('下載預覽 DOCX', 'preview.docx')
  await download('下載預覽 PDF', 'preview.pdf')
  for (const extension of ['docx', 'pdf']) {
    assert.match(
      documentText(path.join(output, `preview.${extension}`), extension),
      /PREVIEW|預覽|InspectFlowPreviewWatermark/i,
      '預覽是浮水印檢查的正向案例',
    )
  }
  // 另一分頁重產：核發必須拒絕舊核對識別，並載入最新。
  await page.getByRole('button', { name: '核發報告', exact: true }).click()
  const regenerated = await page.request.post(
    `${apiBase}/${firstId}:generate`,
    { data: {}, timeout: 90000 },
  )
  assert.equal(regenerated.status(), 200)
  await page.getByRole('button', { name: /^(確認|仍要)核發$/ }).click()
  const conflict = page
    .getByRole('alert')
    .filter({ hasText: '內容剛被更新，請重新核對' })
  await conflict.waitFor()
  await capture('changed', conflict)
  await issue()
  await download('下載正式 DOCX', 'issued-A.docx')
  await download('下載正式 PDF', 'issued-A.pdf')
  await page.getByRole('button', { name: '出新版', exact: true }).click()
  const note = page.getByLabel('修訂說明', { exact: true })
  await capture(
    'revision-form',
    page.getByRole('group', { name: '建立新版草稿' }),
  )
  // 組字中的 Enter 不送出，中文內容在輸入中保持。
  await note.dispatchEvent('compositionstart')
  await note.fill('DEMO 更正位置並補充說明')
  await note.dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    isComposing: true,
  })
  assert.equal(
    await page.getByRole('group', { name: '建立新版草稿' }).count(),
    1,
  )
  await note.dispatchEvent('compositionend')
  await page.route(
    /\/api\/v1\/projects\/[^/]+\/reports\/[^/]+:revise$/,
    async (route) => {
      const response = await route.fetch({ timeout: 90000 })
      assert.equal(response.status(), 201, await response.text())
      lostResponses.push({
        action: 'revise',
        serverStatus: response.status(),
        body: await response.json(),
      })
      await route.abort('failed')
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: '建立新版草稿', exact: true }).click()
  await page.waitForURL((url) => url.searchParams.get('report') !== firstId)
  await page.getByRole('button', { name: '產生報告', exact: true }).waitFor()
  const secondId = new URL(page.url()).searchParams.get('report')
  assert.equal(
    (await (await page.request.get(`${apiBase}/${firstId}`)).json()).status,
    'ISSUED',
  )
  await page.getByRole('button', { name: '產生報告', exact: true }).click()
  await page
    .getByRole('button', { name: '核發報告', exact: true })
    .waitFor({ timeout: 90000 })
  await issue()
  await download('下載正式 DOCX', 'issued-B.docx')
  await download('下載正式 PDF', 'issued-B.pdf')
  await page.getByText(/^版次歷史/).click()
  await page.getByRole('button', { name: /版次 A・已被新版取代/ }).click()
  await page
    .getByRole('status')
    .filter({ hasText: '這是已被新版取代的舊版' })
    .waitFor()
  await capture('superseded')
  const history = await (
    await page.request.get(`${apiBase}/${secondId}/history`)
  ).json()
  assert.equal(history.items[0].status, 'ISSUED')
  assert.equal(history.items[0].revision_note, 'DEMO 更正位置並補充說明')
  assert.equal(history.items[1].status, 'SUPERSEDED')
  assert.deepEqual(errors, [])
  assert.equal(
    droppedRequests.length,
    2,
    '核發與新版皆在伺服器提交後實際中斷回應',
  )
  const documents = []
  for (const revision of ['A', 'B']) {
    for (const extension of ['docx', 'pdf']) {
      const file = path.join(output, `issued-${revision}.${extension}`)
      const text = documentText(file, extension)
      const normalized = text.replace(/\s+/g, '')
      assert.ok(
        normalized.includes('DEMO核發內容驗收工程'),
        `${file} 缺少工程名稱`,
      )
      assert.ok(
        !/PREVIEW|預覽|InspectFlowPreviewWatermark/i.test(text),
        `${file} 不可有浮水印`,
      )
      documents.push({ revision, extension, content: true, noWatermark: true })
    }
  }
  await writeFile(
    path.join(output, 'evidence.json'),
    JSON.stringify(
      {
        status: 'PASS',
        firstId,
        secondId,
        history,
        positions,
        captures,
        errors,
        documents,
        retries,
        lostResponses,
        droppedRequests,
      },
      null,
      2,
    ),
  )
  console.log(
    'PASS',
    JSON.stringify({ firstId, secondId, screenshots: captures.length }),
  )
} catch (error) {
  await page
    .screenshot({ path: path.join(output, 'failure.png'), fullPage: true })
    .catch(() => {})
  console.error(
    String(error.message)
      .split('\n')
      .filter((line) => !/cookie|authorization/i.test(line))
      .join('\n'),
  )
  process.exitCode = 1
} finally {
  await browser.close()
}
