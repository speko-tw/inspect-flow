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
      // 新編輯頁用檢查表的說法（檢查項目），不再叫「查核項次」。
      const grid = page.getByRole('region', { name: '檢查項目表格' })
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
      await page.getByLabel('檢查表名稱', { exact: false }).fill(title)
      await page.getByRole('button', { name: /^儲存檢查表/ }).click()
      // 一個檢查項目都沒填：錯誤就地顯示，焦點回到項目表。
      await page
        .getByRole('alert')
        .getByText('請至少填寫一個檢查項目')
        .first()
        .waitFor()
      // 焦點移到錯誤摘要（說明哪裡要修），讓使用者不必自己找。
      assert.equal(
        await page.evaluate(
          () =>
            document.activeElement?.getAttribute('role') === 'alert' &&
            document.activeElement.textContent.includes(
              '請至少填寫一個檢查項目',
            ),
        ),
        true,
      )
      await shot('error')
      for (let index = 0; index < 3; index += 1) {
        if (index > 0 && width < 640) {
          await grid
            .getByRole('button', { name: '＋ 加一個項目', exact: true })
            .click()
        }
        await titles.nth(index).fill(`手打項次 ${index + 1}`)
        await grid
          .getByLabel(`標準方式 第 ${index + 1} 項`, { exact: true })
          .selectOption('none')
      }
      await grid.getByText('已填 3／200', { exact: true }).waitFor()
      await shot('typed-three')
      if (width >= 640) {
        await grid.getByRole('button', { name: '卡片', exact: true }).click()
      }
      assert.equal(await grid.getByRole('article').count(), 3)
      await shot('cards')
      // 輸入法選字中的 Enter 只是確認選字：不換欄、不新增列；選字結束後
      // 同一個 Enter 才往同一項的下一欄走。新增列改按明確的按鈕。
      const first = titles.nth(0)
      await first.dispatchEvent('compositionstart')
      await first.press('Enter')
      assert.equal(await grid.getByRole('article').count(), 3)
      assert.equal(
        await first.evaluate((el) => el === document.activeElement),
        true,
      )
      await first.dispatchEvent('compositionend')
      await first.press('Enter')
      // 卡片裡 Enter 依序走到同一項的下一欄（先是「怎麼記錄」）。
      assert.equal(
        await grid
          .getByLabel('怎麼記錄 第 1 項', { exact: true })
          .evaluate((el) => el === document.activeElement),
        true,
      )
      assert.equal(await grid.getByRole('article').count(), 3)
      await grid
        .getByRole('button', { name: '＋ 加一個項目', exact: true })
        .click()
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
        // 整列都不要了：用「移除」刪掉這一列（只清名稱，列上的預設判定
        // 仍算已填，會多算一項）。
        await grid
          .getByRole('button', { name: '移除第 4 項', exact: true })
          .click()
      }
      const tsv = Array.from(
        { length: 10 },
        (_, index) => `貼上項次 ${index + 1}\t無\t\t\t1\t`,
      ).join('\n')
      await grid.getByRole('button', { name: '貼上', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '預覽貼上的表格資料' })
      await dialog.getByRole('textbox').fill(tsv)
      await dialog.getByText('將加入 10 列', { exact: true }).waitFor()
      await shot('paste-preview')
      await dialog.getByRole('button', { name: /^(加入(表格|項次)|帶入 10 列)$/ }).click()
      await grid.getByText('已填 13／200', { exact: true }).waitFor()
      assert.equal(await titles.count(), width >= 640 ? 14 : 13)
      assert.equal(await titles.nth(0).inputValue(), '手打項次 1')
      assert.equal(await titles.nth(3).inputValue(), '貼上項次 1')
      assert.equal(
        await titles.nth(3).evaluate((el) => el === document.activeElement),
        true,
      )
      await grid.getByRole('status').getByText('已加入 10 個檢查項目').waitFor()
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
      // 新編輯頁沒有自動暫存草稿，改由「離開前確認」保護已填的內容：
      // 有改動時走返回連結會先問，選「繼續編輯」內容一筆不少。
      await page.getByRole('link', { name: '返回檢查表' }).click()
      await page
        .getByRole('group', { name: '有尚未儲存的變更' })
        .getByRole('button', { name: '繼續編輯', exact: true })
        .click()
      await grid.getByText('已填 13／200', { exact: true }).waitFor()
      await shot('restored')
      const responsePromise = page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/v1${itemBase}`) &&
          response.request().method() === 'POST',
      )
      await page.getByRole('button', { name: /^儲存檢查表/ }).click()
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
