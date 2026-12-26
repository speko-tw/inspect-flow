import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-demo-e2e'
const screenshots = process.env.DEMO_SCREENSHOTS_DIR
assert.ok(screenshots, '請設定 DEMO_SCREENSHOTS_DIR，避免產物進入 repo')
const seed = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const results = []
let currentPage
const browser = await chromium.launch({ channel: 'chrome', headless: true })

try {
  await mkdir(screenshots, { recursive: true })
  for (const width of [1280, 360]) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        colorScheme,
      })
      const page = await context.newPage()
      currentPage = page
      page.setDefaultTimeout(15000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('dialog', (dialog) => dialog.accept())
      const prefix = `${width}-${colorScheme}`
      const shot = (stage) =>
        page.screenshot({
          path: path.join(screenshots, `${prefix}-${stage}.png`),
          fullPage: true,
        })
      await page.goto(base)
      await page.getByLabel('帳號名稱或 Email').fill('demo-office')
      await page.getByLabel('密碼', { exact: true }).fill('DemoOffice2026')
      await page.getByRole('button', { name: '登入', exact: true }).click()
      await page.getByLabel('帳號名稱或 Email').waitFor({ state: 'detached' })
      // 驗證手機強制卡片，即使本機留有桌面表格偏好。
      await page.evaluate(() =>
        localStorage.setItem('inspect-flow:project-item-grid-mode', 'table'),
      )
      const itemBase = `/projects/${seed.projects.B}/inspection-items`
      const uiItemBase = `/projects/${seed.projects.B}/checklists`
      await page.goto(`${base}${uiItemBase}/new`)
      const grid = page.getByRole('region', { name: '查核項次表格' })
      await grid.getByText('已填 0／200', { exact: true }).waitFor()
      const titles = grid.locator('[data-point-field="title"]')
      assert.equal(await titles.count(), 1)
      assert.equal(
        await grid.getAttribute('data-point-mode'),
        width < 640 ? 'strip' : 'table',
      )
      if (width < 640) {
        assert.equal(
          await grid.getByRole('group', { name: '檢視' }).count(),
          0,
        )
      }
      await shot('empty')
      const title = `DEMO 項次重設計 ${prefix} ${Date.now()}`
      await page.getByLabel('查核項目名稱', { exact: true }).fill(title)
      await page.getByRole('button', { name: /^新增查核項目/ }).click()
      const summary = grid.getByRole('button', {
        name: '查核項次：請至少填寫一個項次（名稱與判定）',
      })
      await summary.click()
      assert.equal(
        await titles.first().evaluate((el) => el === document.activeElement),
        true,
      )
      await shot('error')
      for (let index = 0; index < 3; index += 1) {
        if (index > 0 && width < 640) {
          await grid
            .getByRole('button', { name: '再填一個項次', exact: true })
            .click()
        }
        await titles.nth(index).fill(`手打項次 ${index + 1}`)
        await grid
          .locator('[data-point-field="judgment"]')
          .nth(index)
          .selectOption('none')
      }
      await grid.getByText('已填 3／200', { exact: true }).waitFor()
      await shot('typed-three')
      if (width >= 640) {
        await grid.getByRole('button', { name: '卡片', exact: true }).click()
      }
      assert.equal(await grid.getByRole('article').count(), 3)
      await shot('cards')
      const last = grid.getByLabel('說明 第 3 項', { exact: true })
      await last.dispatchEvent('compositionstart')
      await last.press('Enter')
      assert.equal(await grid.getByRole('article').count(), 3)
      await last.dispatchEvent('compositionend')
      await last.press('Enter')
      await titles.nth(3).waitFor({ state: 'visible' })
      assert.equal(
        await titles.nth(3).evaluate((el) => el === document.activeElement),
        true,
      )
      if (width >= 640) {
        await titles.nth(3).fill('未完成資料保留')
        const rowId = await titles.nth(3).getAttribute('data-point-row')
        await grid.getByRole('button', { name: '表格', exact: true }).click()
        assert.equal(await titles.nth(3).inputValue(), '未完成資料保留')
        assert.equal(await titles.nth(3).getAttribute('data-point-row'), rowId)
        await titles.nth(3).fill('')
      }
      const tsv = Array.from(
        { length: 10 },
        (_, index) => `貼上項次 ${index + 1}\t無\t\t\t1\t`,
      ).join('\n')
      await grid.getByRole('button', { name: '貼上表格資料' }).click()
      const dialog = page.getByRole('dialog', { name: '預覽貼上的表格資料' })
      await dialog.getByRole('textbox').fill(tsv)
      await dialog.getByText('將加入 10 列', { exact: true }).waitFor()
      await shot('paste-preview')
      await dialog.getByRole('button', { name: /加入(表格|項次)/ }).click()
      await grid.getByText('已填 13／200', { exact: true }).waitFor()
      assert.equal(await titles.count(), width >= 640 ? 14 : 13)
      assert.equal(await titles.nth(0).inputValue(), '手打項次 1')
      assert.equal(await titles.nth(3).inputValue(), '貼上項次 1')
      assert.equal(
        await titles.nth(3).evaluate((el) => el === document.activeElement),
        true,
      )
      await grid.getByRole('status').getByText('已加入 10 個項次').waitFor()
      await shot('pasted-ten')
      const widths = []
      if (width === 1280) {
        for (const measuredWidth of [900, 920, 940, 965]) {
          await page.setViewportSize({ width: measuredWidth, height: 1000 })
          const measurement = await grid
            .locator('.point-grid__table-scroll')
            .evaluate((el) => ({
              client: el.clientWidth,
              scroll: el.scrollWidth,
              viewport: innerWidth,
              page: document.documentElement.scrollWidth,
            }))
          assert.ok(
            measurement.scroll <= measurement.client + 1,
            JSON.stringify(measurement),
          )
          assert.ok(measurement.page <= measuredWidth + 1)
          widths.push(measurement)
          await shot(`width-${measuredWidth}`)
        }
        await page.setViewportSize({ width, height: 1000 })
      }
      // 草稿改為輸入後自動暫存（沒有「暫時保存」按鈕）：先等狀態列出現
      // 「草稿已暫存」再重新整理，只確認已有草稿寫出；寫出的內容是否完整，
      // 由重新整理後還原出「已填 13／200」來驗證。
      await page
        .locator('#project-item-draft-status')
        .getByText(/^草稿已暫存 /)
        .waitFor()
      await page.reload()
      await page
        .getByRole('dialog')
        .getByRole('button', {
          name: '繼續編輯',
          exact: true,
        })
        .click()
      await grid.getByText('已填 13／200', { exact: true }).waitFor()
      await shot('restored')
      const responsePromise = page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/v1${itemBase}`) &&
          response.request().method() === 'POST',
      )
      await page.getByRole('button', { name: /^新增查核項目/ }).click()
      const response = await responsePromise
      assert.equal(response.status(), 201)
      const created = await response.json()
      assert.equal(created.inspection_points.length, 13)
      const readback = await page.evaluate(
        async ({ projectId, id }) => {
          const { listProjectItems } =
            await import('/src/admin/projectItems/api.ts')
          const items = await listProjectItems(projectId)
          return items.find((item) => item.id === id)
        },
        { projectId: seed.projects.B, id: created.id },
      )
      assert.equal(readback.inspection_points.length, 13)
      assert.deepEqual(errors, [])
      results.push({
        prefix,
        status: 'PASS',
        createdId: created.id,
        created: 13,
        readback: 13,
        widths,
        errors,
      })
      console.log('PASS', prefix)
      await context.close()
    }
  }
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    console.error(await currentPage.locator('body').innerText())
    await currentPage.screenshot({
      path: path.join(screenshots, 'failure.png'),
      fullPage: true,
    })
  }
  results.push({ status: 'FAIL', message: error.message })
  throw error
} finally {
  await writeFile(
    path.join(screenshots, 'result.json'),
    `${JSON.stringify(results, null, 2)}\n`,
  )
  await browser.close()
}
