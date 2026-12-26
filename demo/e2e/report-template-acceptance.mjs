import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

// #908：真後端、真 Chrome、真轉檔；所有 Word 與產物皆為合成資料。
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
const output = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(work && output, '必須指定 repo 外的隔離環境與證據目錄')
const seed = JSON.parse(await readFile(path.join(work, 'seed-result.json')))
const repo = path.resolve(import.meta.dirname, '../..')
const projectId = seed.projects.B
const projectReports = `/api/v1/projects/${projectId}/reports`
const templates = '/api/v1/reports/templates'
const fixtures = path.join(output, 'fixtures')
await mkdir(output, { recursive: true })
execFileSync(path.join(repo, 'backend/.venv/bin/python'), [
  path.join(repo, 'demo/scripts/report_template_fixtures.py'),
  fixtures,
])
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const evidence = []
const faults = []
let lastPage = null
const run = Date.now().toString(36)

async function json(page, method, route, data) {
  const response = await page.request.fetch(base + route, {
    method,
    data,
    timeout: 120000,
  })
  assert.ok(
    response.ok(),
    `${method} ${route}: ${response.status()} ` + (await response.text()),
  )
  return response.json()
}
async function login(page, username, password) {
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(username)
  await page.getByLabel('密碼', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL((url) => !url.pathname.includes('login'))
}
async function capture(page, label) {
  await page.evaluate(() => document.fonts.ready)
  const expectedTheme = label.match(/-(light|dark)(?:-|$)/)?.[1]
  if (expectedTheme) {
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      ),
      expectedTheme,
      `主題不符：${label}`,
    )
  }
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `橫向溢出：${label}`,
  )
  const smallControls = await page
    .locator(
      '.report-templates-page button, .report-templates-page a, ' +
        '.report-templates-page summary, #report-template-choice',
    )
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && rect.height < 43.9
          ? [{ text: element.textContent?.trim(), height: rect.height }]
          : []
      }),
    )
  assert.deepEqual(smallControls, [], `觸控高度不足：${label}`)
  await page.screenshot({
    path: path.join(output, `${label}.png`),
    fullPage: true,
  })
  evidence.push(label)
}
async function clickAndWait(page, label, route) {
  const result = page.waitForResponse(
    (response) =>
      response.url().endsWith(route) && response.request().method() === 'POST',
    { timeout: 120000 },
  )
  await page.getByRole('button', { name: label, exact: true }).click()
  const response = await result
  assert.ok(response.ok(), `${route}: ${await response.text()}`)
}
/** 元素目前就在視窗內，不必使用者自己捲動去找。 */
async function inViewport(locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return rect.top >= -1 && rect.top < window.innerHeight
  })
}
async function upload(page, file) {
  await page
    .getByLabel('Word 檔（必填）')
    .setInputFiles(path.join(fixtures, file))
  // 與單元測試分開驗原生 constraint 與真正按鈕提交。
  assert.equal(
    await page
      .getByLabel('Word 檔（必填）')
      .evaluate((input) => input.checkValidity()),
    true,
  )
  await clickAndWait(page, '上傳並檢查', `${templates}:check`)
  await page.getByRole('heading', { name: '檢查結果' }).waitFor()
  await page.getByRole('button', { name: '儲存這個版本' }).click()
  await page.waitForURL(/\/templates\/report\/[0-9a-f-]+$/)
}
async function activate(page, version) {
  await page
    .getByRole('button', { name: `啟用 v${version}`, exact: true })
    .click()
  await page
    .getByRole('button', {
      name: `確認啟用 v${version}`,
      exact: true,
    })
    .click()
  await page.getByText(`v${version} 已啟用，之後建立報告就能選用。`).waitFor()
}
function digest(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}
function docxText(buffer) {
  return execFileSync(
    path.join(repo, 'backend/.venv/bin/python'),
    [
      '-c',
      'import io,sys,zipfile; print(zipfile.ZipFile(' +
        'io.BytesIO(sys.stdin.buffer.read())).read("word/document.xml")' +
        '.decode("utf-8"))',
    ],
    { input: buffer, encoding: 'utf8' },
  )
}

try {
  for (const width of [375, 1280]) {
    for (const theme of ['light', 'dark']) {
      const label = `${width}-${theme}`
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        colorScheme: theme,
      })
      const page = await context.newPage()
      lastPage = page
      page.setDefaultTimeout(15000)
      page.on('pageerror', (error) => faults.push(error.message))
      page.on('response', (response) => {
        if (response.status() >= 500)
          faults.push(`${response.status()} ${response.url()}`)
      })
      await login(page, 'admin', 'DemoAdmin2026')
      await json(page, 'PATCH', '/api/v1/auth/me', { appearance: theme })
      await page.reload()
      await page.waitForFunction(
        (value) => document.documentElement.dataset.theme === value,
        theme,
      )
      await page.getByRole('link', { name: '檢查表範本', exact: true }).click()
      const tabs = page.getByRole('navigation', { name: '範本頁籤' })
      await tabs.getByRole('link', { name: '檢查表範本', exact: true }).waitFor()
      assert.deepEqual(
        (await tabs.getByRole('link').allTextContents()).map((text) =>
          text.replace(/（待審.*$/, '').trim(),
        ),
        ['檢查表範本', '報告樣板', '範本建議'],
      )
      await tabs.getByRole('link', { name: '報告樣板', exact: true }).click()
      await page
        .getByRole('link', { name: '通用自主檢查表', exact: true })
        .waitFor()
      await page.getByText('製作 Word 樣板：欄位清單與標記說明').click()
      const exampleDownload = page.waitForEvent('download')
      await page.getByRole('link', { name: '下載示範樣板' }).click()
      const example = await exampleDownload
      assert.equal(example.suggestedFilename(), '自主檢查表示範樣板.docx')
      const examplePath = path.join(output, `${label}-example.docx`)
      await example.saveAs(examplePath)
      await capture(page, `${label}-00-example`)
      // 原檔直接檢查就要通過。
      const accepted = await page.request.post(`${base}${templates}:check`, {
        headers: { Origin: new URL(base).origin },
        multipart: {
          file: {
            name: 'example.docx',
            mimeType: 'application/octet-stream',
            buffer: await readFile(examplePath),
          },
        },
      })
      assert.equal(accepted.status(), 200, await accepted.text())
      await page.getByRole('link', { name: '上傳新樣板' }).click()
      const name = `DEMO 樣板 ${run} ${label}`
      await page.getByLabel('樣板名稱（必填）').fill(name)
      await page.getByLabel('說明', { exact: true }).fill('完全合成的查驗表')
      await page
        .getByLabel('Word 檔（必填）')
        .setInputFiles(path.join(fixtures, 'report-template-invalid.docx'))
      await page.getByRole('button', { name: '上傳並檢查' }).click()
      const issues = page.getByRole('region', { name: '要先處理的問題' })
      await issues.waitFor()
      // 五個問題一次列完，改一次就能再傳。
      assert.equal(await issues.getByRole('listitem').count(), 5)
      for (const text of [
        '{{案名}}',
        '你可能想用：{{工程名稱}}',
        '你可能想用：{{報告日期}}',
        '請加上：{{/照片}}',
        '可以寫成：{{#項次}}{{結果}}{{/項次}}',
        '整份檔案都找不到',
      ])
        await issues.getByText(text).first().waitFor()
      assert.ok(await inViewport(issues.getByRole('alert')))
      await capture(page, `${label}-01-check-error`)
      await upload(page, 'report-template-v1.docx')
      const templateId = new URL(page.url()).pathname.split('/').pop()
      const versionPath = `${templates}/${templateId}/versions`
      const v1 = (await json(page, 'GET', versionPath)).items.find(
        (version) => version.version === 1,
      )
      const previewed = page.waitForResponse(
        (response) =>
          response.url().endsWith(`${versionPath}/${v1.id}/preview`),
        { timeout: 120000 },
      )
      const [preview, viewerFrame] = await Promise.all([
        previewed,
        page.waitForEvent('framenavigated', {
          // 原生frame要等同步轉檔回應才建立，沿同一轉檔等待上限。
          timeout: 120000,
          predicate: (frame) =>
            frame
              .url()
              .startsWith(
                'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/',
              ),
        }),
        (async () => {
          await page
            .getByRole('button', { name: '預覽 v1', exact: true })
            .click()
          await page.getByRole('button', { name: '試印 v1 中…' }).waitFor()
          assert.ok(
            await inViewport(page.getByRole('region', { name: 'v1 預覽' })),
            '試印區塊要捲入視窗',
          )
        })(),
      ])
      assert.equal(preview.status(), 200)
      assert.match(preview.headers()['content-type'], /application\/pdf/)
      await writeFile(
        path.join(output, `${label}-preview.pdf`),
        await preview.body(),
      )
      const pdfFrame = page.getByTitle('v1 合成資料預覽')
      await pdfFrame.waitFor()
      await pdfFrame.scrollIntoViewIfNeeded()
      // 僅驗收讀取 Chrome 原生 viewer 狀態，避免 PDF 未繪完便截灰底。
      await viewerFrame.waitForFunction(() => {
        const viewer = document.querySelector('pdf-viewer')
        return (
          viewer?.loadState_ === 'success' &&
          viewer?.initialLoadComplete_ === true &&
          viewer?.documentDimensions?.pageDimensions?.length > 0
        )
      })
      await capture(page, `${label}-02-preview`)
      const row = page.locator('article').filter({
        has: page.getByRole('heading', { name: /^v1・/ }),
      })
      assert.equal(await row.getByTitle('v1 合成資料預覽').count(), 1)
      await row.getByRole('button', { name: '收起 v1 預覽' }).click()
      await activate(page, 1)
      await page.goto(`${base}/projects/${projectId}`)
      if (width < 768) {
        await page.getByRole('button', { name: /^切換專案頁面/ }).click()
      }
      await page.getByRole('link', { name: '報告', exact: true }).click()
      await page.getByRole('button', { name: '新增報告', exact: true }).click()
      await page.getByRole('option', { name: `${name}・v1` }).waitFor({
        state: 'attached',
      })
      const choice = page.getByLabel('報告樣板', { exact: true })
      const next = page.getByRole('button', { name: '下一步：填寫報告資料' })
      assert.ok(
        (await choice.boundingBox()).y < (await next.boundingBox()).y,
        '選樣板要在下一步之前',
      )
      await choice.selectOption(templateId)
      const summary = page.getByRole('complementary', {
        name: '目前選取摘要',
      })
      await summary.getByText(`報告樣板：${name}・v1`).waitFor()
      await page
        .locator('.report-preview-item-main input:not(:disabled)')
        .first()
        .check()
      await capture(page, `${label}-03-project-template-choice`)
      await page.getByRole('button', { name: '下一步：填寫報告資料' }).click()
      await page.getByRole('heading', { name: '填寫報告資料' }).waitFor()
      const reportId = new URL(page.url()).searchParams.get('report')
      assert.ok(reportId)
      await clickAndWait(
        page,
        '儲存並產生報告',
        `${projectReports}/${reportId}:generate`,
      )
      const before = await json(page, 'GET', `${projectReports}/${reportId}`)
      assert.match(before.snapshot_sha256, /^[a-f0-9]{64}$/)
      // RPT-R24：樣板管理沿用內建 admin，核發另用具名專案經理。
      const issuerContext = await browser.newContext({
        viewport: { width, height: 1000 },
        colorScheme: theme,
      })
      try {
        const issuerPage = await issuerContext.newPage()
        issuerPage.setDefaultTimeout(15000)
        issuerPage.on('pageerror', (error) => faults.push(error.message))
        issuerPage.on('response', (response) => {
          if (response.status() >= 500)
            faults.push(`${response.status()} ${response.url()}`)
        })
        await login(issuerPage, 'demo-office', 'DemoOffice2026')
        const issuer = await json(issuerPage, 'GET', '/api/v1/auth/me')
        assert.equal(issuer.is_system, false)
        await json(issuerPage, 'PATCH', '/api/v1/auth/me', {
          appearance: theme,
        })
        await issuerPage.goto(
          `${base}/projects/${projectId}/reports?report=${reportId}`,
        )
        await issuerPage.waitForFunction(
          (value) => document.documentElement.dataset.theme === value,
          theme,
        )
        await issuerPage.getByRole('button', { name: '核發報告' }).click()
        const confirmation = issuerPage.getByRole('group', { name: /核發/ })
        await confirmation.getByText(`使用樣板：${name}・v1`).waitFor()
        await capture(issuerPage, `${label}-03b-issue-confirm`)
        await clickAndWait(
          issuerPage,
          /^(確認核發|仍要核發)$/,
          `${projectReports}/${reportId}:issue`,
        )
        await issuerPage.getByText('已核發', { exact: true }).first().waitFor()
      } finally {
        await issuerContext.close()
      }
      const issued = await page.request.get(
        `${base}${projectReports}/${reportId}/issued.docx`,
      )
      assert.equal(issued.status(), 200)
      const issuedBody = await issued.body()
      const frozen = digest(issuedBody)
      // 表頭的查核項目欄位要帶得出內容，不能印成空白。
      assert.match(docxText(issuedBody), /分項：[^｜<]+｜位置：[^｜<]+｜/)
      const draft = await json(page, 'POST', projectReports, {
        template_version_id: v1.id,
        selections: before.selections.map((entry) => ({
          selection_type: entry.selection_type,
          source_record_id: entry.source_record_id,
          selected: entry.selected,
        })),
      })
      await json(page, 'POST', `${projectReports}/${draft.id}:generate`)
      await page.goto(`${base}/templates/report/${templateId}`)
      await page.getByRole('button', { name: '修改名稱與說明' }).click()
      await page.getByLabel('樣板名稱（必填）').fill(`${name} 已改名`)
      await page.getByLabel('說明', { exact: true }).fill('第二階段合成說明')
      await page.getByRole('button', { name: '儲存名稱與說明' }).click()
      await page
        .getByRole('heading', { name: `${name} 已改名`, exact: true })
        .waitFor()
      // 改名之後，已核發報告仍寫核發當時的名稱與版次，而且只寫一處。
      const issuedUrl = `${base}/projects/${projectId}/reports?report=${reportId}`
      await page.goto(issuedUrl)
      await page.getByText(`使用樣板：${name}・v1`, { exact: true }).waitFor()
      assert.equal(await page.getByText(/^使用樣板：/).count(), 1)
      await capture(page, `${label}-03c-issued-after-rename`)
      await page.goto(`${base}/templates/report/${templateId}`)
      await page.getByRole('link', { name: '上傳新版本' }).click()
      await page.getByLabel('這版改了什麼（選填）').fill('標題改為第二版')
      await upload(page, 'report-template-v2.docx')
      await page.getByText('標題改為第二版').waitFor()
      await activate(page, 2)
      await page.getByRole('button', { name: '移除 v1', exact: true }).click()
      await page.getByText(/還沒核發的 1 份報告會改用使用中的/).waitFor()
      await capture(page, `${label}-04-removal-impact`)
      const downloading = page.waitForEvent('download')
      await page.getByRole('link', { name: '移除前先下載 Word 檔' }).click()
      const downloaded = await downloading
      assert.match(downloaded.suggestedFilename(), /_v1\.docx$/)
      await downloaded.saveAs(path.join(output, `${label}-v1.docx`))
      await page.getByRole('button', { name: '確認移除 v1' }).click()
      await page.getByRole('heading', { name: 'v1・已移除' }).waitFor()
      const removedFile = await page.request.get(
        `${base}${versionPath}/${v1.id}/docx`,
      )
      assert.equal(removedFile.status(), 409)
      assert.equal(
        (await removedFile.json()).error.details.code,
        'TEMPLATE_VERSION_REMOVED',
      )
      const missingVersion = '00000000-0000-4000-8000-000000000001'
      const builtin = (await json(page, 'GET', templates)).items.find(
        (row) => row.is_builtin,
      )
      assert.ok(builtin)
      for (const route of [
        `${versionPath}/${missingVersion}/docx`,
        `${templates}/${builtin.id}/versions/${v1.id}/docx`,
      ]) {
        const notFound = await page.request.get(base + route)
        assert.equal(notFound.status(), 404)
        assert.equal(
          (await notFound.json()).error.details.code,
          'TEMPLATE_VERSION_NOT_FOUND',
        )
      }
      const listed = await json(page, 'GET', `${projectReports}?limit=200`)
      assert.ok(
        listed.items.some(
          (row) => row.id === reportId && row.status === 'ISSUED',
        ),
      )
      const history = await json(
        page,
        'GET',
        `${projectReports}/${reportId}/history`,
      )
      assert.ok(history.items.some((row) => row.report_id === reportId))
      assert.equal(
        digest(
          await (
            await page.request.get(
              `${base}${projectReports}/${reportId}/issued.docx`,
            )
          ).body(),
        ),
        frozen,
      )
      const old = await json(page, 'GET', `${projectReports}/${reportId}`)
      assert.equal(old.status, 'ISSUED')
      assert.equal(old.snapshot_id, before.snapshot_id)
      assert.equal(old.snapshot_sha256, before.snapshot_sha256)
      const pending = await json(page, 'GET', `${projectReports}/${draft.id}`)
      assert.equal(pending.preview_stale, true)
      assert.deepEqual(
        [old.template_name, old.template_version, pending.template_version],
        [name, 1, 2],
      )
      const reason = '使用的樣板版本 v1 已移除，改用 v2，需重新產生'
      await page.goto(`${base}/projects/${projectId}/reports`)
      await page.getByText(reason).first().waitFor()
      await capture(page, `${label}-05-list-reason`)
      await page.goto(
        `${base}/projects/${projectId}/reports?report=${draft.id}`,
      )
      await page.getByText(`使用樣板：${name} 已改名・v2`).waitFor()
      await page.getByText(`${reason}。`).waitFor()
      await capture(page, `${label}-06-detail-reason`)
      await page.goto(`${base}/templates/report/${templateId}`)
      await page.getByRole('heading', { name: 'v1・已移除' }).waitFor()
      await json(page, 'POST', `${projectReports}/${draft.id}:generate`)
      const currentDocx = await page.request.get(
        `${base}${projectReports}/${draft.id}/preview.docx`,
      )
      assert.match(docxText(await currentDocx.body()), /DEMO 合成查驗表 v2/)
      const revision = await json(
        page,
        'POST',
        `${projectReports}/${reportId}:revise`,
        {},
      )
      await json(
        page,
        'POST',
        `${projectReports}/${revision.report_id}:generate`,
      )
      const revisedDocx = await page.request.get(
        `${base}${projectReports}/${revision.report_id}/preview.docx`,
      )
      assert.match(docxText(await revisedDocx.body()), /DEMO 合成查驗表 v2/)
      await capture(page, `${label}-07-removed-history`)
      if (width === 375) {
        await page.setViewportSize({ width: 360, height: 1000 })
        await capture(page, `360-${theme}-08-layout`)
      }
      await context.close()
    }
  }
  const context = await browser.newContext()
  const page = await context.newPage()
  lastPage = page
  await login(page, 'demo-template-manager', 'DemoTemplate2026')
  await page.getByRole('link', { name: '報告樣板', exact: true }).click()
  await page.getByRole('link', { name: '上傳新樣板' }).waitFor()
  await page.getByRole('link', { name: '通用自主檢查表', exact: true }).click()
  await page.getByRole('button', { name: '修改名稱與說明' }).click()
  await page.getByLabel('樣板名稱（必填）').fill('DEMO 可改名的內建樣板')
  await page.getByRole('button', { name: '儲存名稱與說明' }).click()
  await page.getByRole('heading', { name: 'DEMO 可改名的內建樣板' }).waitFor()
  await page.getByRole('link', { name: '返回報告樣板', exact: true }).click()
  const builtinRow = page.getByRole('listitem').filter({
    has: page.getByRole('link', { name: 'DEMO 可改名的內建樣板' }),
  })
  await builtinRow.getByText('系統內建報告樣板', { exact: true }).waitFor()
  await capture(page, 'manager-builtin-renamed')
  assert.ok(
    [403, 404].includes(
      (await page.request.get(base + projectReports)).status(),
    ),
    '只有範本管理權不得讀專案報告',
  )
  await context.close()
  assert.deepEqual(faults, [])
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      {
        status: 'PASS',
        cases: 4,
        evidence,
        faults,
      },
      null,
      2,
    ),
  )
  console.log(
    JSON.stringify({ status: 'PASS', cases: 4, captures: evidence.length }),
  )
} catch (error) {
  if (lastPage && !lastPage.isClosed()) {
    await lastPage
      .screenshot({
        path: path.join(output, 'failure.png'),
        fullPage: true,
      })
      .catch(() => {})
  }
  await writeFile(
    path.join(output, 'failure.txt'),
    String(error.stack ?? error),
  )
  throw error
} finally {
  await browser.close()
}
