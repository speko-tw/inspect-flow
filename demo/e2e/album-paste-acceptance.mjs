import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'
import { reviewAcceptance } from './album-paste-review.mjs'

const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
const output = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(work && output, '請設定本工作專用 DEMO 與截圖目錄')
const seed = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const paste = await readFile(
  new URL('../data/self-inspection-paste.tsv', import.meta.url),
  'utf8',
)
const image = await readFile(
  new URL(
    '../../frontend/src/field/evidence/fixtures/webkit-canvas-clean.jpg',
    import.meta.url,
  ),
)
const files = Array.from({ length: 24 }, (_, index) => ({
  name: `DEMO-${index + 1}.jpg`,
  mimeType: 'image/jpeg',
  buffer: image,
}))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const evidence = []
const runTag = Date.now().toString()
const commonCaption = `DEMO 24 張弱網路 ${runTag}`
const individualCaption = `DEMO 第二張個別註記 ${runTag}`
let currentPage
await mkdir(output, { recursive: true })

async function login(page, user, password) {
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(user)
  await page.getByLabel('密碼', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.getByLabel('帳號名稱或 Email').waitFor({ state: 'detached' })
}
async function shot(page, name) {
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    name,
  )
  await page.screenshot({
    path: path.join(output, `${name}.png`),
    fullPage: true,
  })
}
try {
  evidence.push(
    ...(await reviewAcceptance({ browser, base, seed, output, image, login })),
  )
  for (const width of [375, 1280, 360]) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height: 850 },
        colorScheme,
      })
      const page = await context.newPage()
      currentPage = page
      page.setDefaultTimeout(20000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('requestfailed', (request) =>
        console.log('requestfailed', request.url(), request.failure()),
      )
      page.on('response', (response) => {
        if (response.status() >= 400)
          console.log('http', response.status(), response.url())
      })
      const prefix = `${width}-${colorScheme}`
      console.log('start', prefix)
      await login(page, 'demo-office', 'DemoOffice2026')
      await page.goto(`${base}/projects/${seed.projects.B}/inspection-items`)
      await page
        .getByRole('link', { name: '新增查核項目', exact: true })
        .click()
      await page
        .getByLabel('查核項目名稱', { exact: true })
        .fill(`DEMO 表格 ${runTag} ${prefix}`)
      await page
        .getByRole('button', { name: '貼上表格資料', exact: true })
        .click()
      const dialog = page.getByRole('dialog', { name: '預覽貼上的表格資料' })
      await dialog.getByLabel('貼上表格資料內容').fill(paste)
      await dialog.getByText('將加入 3 列', { exact: true }).waitFor()
      assert.equal(await dialog.getByLabel('第 1 欄對應').inputValue(), 'skip')
      assert.equal(
        await dialog.getByLabel('第 2 欄對應').inputValue(),
        'title',
      )
      assert.equal(await dialog.getByLabel('第 4 欄對應').inputValue(), 'skip')
      assert.equal(await dialog.locator('.is-error').count(), 0)
      await shot(page, `${prefix}-paste`)
      await dialog.getByRole('button', { name: /加入項次|加入表格/ }).click()
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/inspection-items'),
      )
      await page
        .getByRole('button', { name: '新增查核項目（3 個項次）', exact: true })
        .click()
      assert.equal((await saved).status(), 201)
      await page
        .getByText(`DEMO 表格 ${runTag} ${prefix}`, { exact: true })
        .first()
        .waitFor()
      await shot(page, `${prefix}-created`)
      await context.close()

      const field = await browser.newContext({
        viewport: { width, height: 850 },
        colorScheme,
      })
      const fp = await field.newPage()
      currentPage = fp
      fp.setDefaultTimeout(20000)
      fp.on('pageerror', (error) => errors.push(error.message))
      await login(fp, 'demo-field-a', 'DemoFieldA2026')
      await fp.getByText('泵房止水閥標示', { exact: true }).click()
      await fp
        .getByRole('button', {
          name: /^開始作答，項次 \d+：閥件標示與開關方向$/,
        })
        .click()
      await fp.getByRole('button', { name: '從相簿選擇', exact: true }).click()
      const input = fp.getByLabel('從相簿選照片', { exact: true })
      assert.equal(await input.getAttribute('multiple'), '')
      assert.equal(
        await fp.getByLabel('使用相機拍照').getAttribute('multiple'),
        null,
      )
      await input.setInputFiles(files)
      const upload = fp.getByRole('button', {
        name: '上傳 24 張照片',
        exact: true,
      })
      await upload.waitFor()
      await fp.waitForFunction(
        () =>
          ![...document.querySelectorAll('button')].find((button) =>
            button.textContent.includes('上傳 24 張照片'),
          )?.disabled,
      )
      assert.equal(await fp.locator('.evidence-album-list img').count(), 24)
      // 真正呈現的是小縮圖，避免瀏覽器同時解碼所有原圖。
      assert.ok(
        await fp
          .locator('.evidence-album-list img')
          .evaluateAll((images) =>
            images.every((image) => image.naturalWidth <= 320),
          ),
      )
      await shot(fp, `${prefix}-album`)
      if (width === 375 && colorScheme === 'light') {
        await fp.getByRole('button', { name: '取消', exact: true }).click()
        assert.equal(await upload.isDisabled(), true)
        await fp.getByRole('button', { name: '繼續編輯', exact: true }).click()
        assert.equal(await upload.isEnabled(), true)
        await fp.getByRole('link', { name: '返回任務', exact: true }).click()
        await fp
          .getByRole('heading', { name: '照片尚未上傳', exact: true })
          .waitFor()
        await fp.getByRole('button', { name: '繼續編輯', exact: true }).click()
        await fp.getByLabel('共用照片註記').fill(commonCaption)
        await fp.getByText('第 2 張個別設定', { exact: true }).click()
        await fp.getByLabel('第 2 張照片註記').fill(individualCaption)
        const attempts = []
        let failedKey
        let active = 0
        let peak = 0
        let failures = 0
        const pattern = '**/api/v1/inspection-tasks/*/photos'
        await fp.route(pattern, async (route) => {
          if (route.request().method() !== 'POST') return route.continue()
          const key = route.request().headers()['idempotency-key']
          failedKey ??= key
          active++
          peak = Math.max(peak, active)
          try {
            await new Promise((resolve) => setTimeout(resolve, 300))
            const response = await route.fetch()
            attempts.push({ key, status: response.status() })
            if (key === failedKey && failures++ < 4)
              return await route.abort('failed')
            await route.fulfill({ response })
          } finally {
            active--
          }
        })
        await upload.click()
        await fp
          .getByRole('button', { name: '手動重送', exact: true })
          .waitFor({ timeout: 60000 })
        await fp.waitForFunction(
          () => document.querySelectorAll('.evidence-upload').length === 1,
          null,
          { timeout: 60000 },
        )
        await shot(fp, `${prefix}-partial-failure`)
        await fp.getByRole('button', { name: '全部重送', exact: true }).click()
        await fp.waitForFunction(
          () => document.querySelectorAll('.evidence-upload').length === 0,
          null,
          { timeout: 60000 },
        )
        assert.equal(new Set(attempts.map((attempt) => attempt.key)).size, 24)
        const retried = attempts.filter((attempt) => attempt.key === failedKey)
        assert.deepEqual(
          retried.map((attempt) => attempt.status),
          [201, 200, 200, 200, 200],
        )
        assert.ok(peak <= 2, `peak=${peak}`)
        const photos = await fp.evaluate(async (task) => {
          const items = []
          let cursor
          do {
            const query = new URLSearchParams({ limit: '100' })
            if (cursor) query.set('cursor', cursor)
            const response = await fetch(
              `/api/v1/field/inspection-tasks/${task}/photos?${query}`,
            )
            if (!response.ok) throw new Error(`photo read ${response.status}`)
            const page = await response.json()
            items.push(...page.items)
            cursor = page.next_cursor
          } while (cursor)
          return { items }
        }, seed.tasks.B_in_progress)
        const added = photos.items.filter((photo) =>
          [commonCaption, individualCaption].includes(photo.caption),
        )
        assert.equal(added.length, 24)
        assert.equal(
          added.filter((photo) => photo.caption === individualCaption).length,
          1,
        )
        evidence.push({
          scenario: '24 photos, 300ms latency, lost responses, manual resend',
          peak,
          attempts: attempts.length,
          uniqueKeys: 24,
          persisted: added.length,
          retried,
        })
        await shot(fp, `${prefix}-uploaded`)
      }
      assert.deepEqual(errors, [])
      evidence.push({
        width,
        colorScheme,
        paste: 'PASS',
        albumPreview: 'PASS',
        horizontalOverflow: false,
      })
      await field.close()
    }
  }
  for (const width of [375, 1280]) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height: 850 },
        colorScheme,
      })
      const page = await context.newPage()
      currentPage = page
      page.setDefaultTimeout(20000)
      console.log('template', width, colorScheme)
      await login(page, 'demo-template-manager', 'DemoTemplate2026')
      await page
        .getByRole('button', { name: '建築工程', exact: true })
        .first()
        .click()
      await page
        .getByRole('button', { name: '給排水', exact: true })
        .first()
        .click()
      await page
        .getByRole('button', { name: '新增查核項目', exact: true })
        .click()
      await page
        .getByLabel('查核項目名稱', { exact: true })
        .fill(`DEMO 貼上範本 ${runTag} ${width} ${colorScheme}`)
      await page
        .getByRole('button', { name: '貼上表格資料', exact: true })
        .click()
      const dialog = page.getByRole('dialog', { name: '預覽貼上的表格資料' })
      await dialog.getByLabel('貼上表格資料內容').fill(paste)
      await dialog.getByText('將加入 3 列', { exact: true }).waitFor()
      await shot(page, `${width}-${colorScheme}-template-paste`)
      await dialog
        .getByRole('button', { name: '加入項次', exact: true })
        .click()
      assert.equal(await page.locator('.tpl-point-card').count(), 3)
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/templates'),
      )
      await page
        .getByRole('button', { name: '儲存查核項目', exact: true })
        .click()
      assert.equal((await saved).status(), 201)
      evidence.push({ width, colorScheme, templatePaste: 'PASS' })
      await context.close()
    }
  }
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(evidence, null, 2),
  )
  console.log(JSON.stringify(evidence))
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({
      path: path.join(output, 'failure.png'),
      fullPage: true,
    })
    await writeFile(
      path.join(output, 'failure.txt'),
      await currentPage.locator('body').innerText(),
    )
  }
  throw error
} finally {
  await browser.close()
}
