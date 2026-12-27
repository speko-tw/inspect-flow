import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

/** 真後端審查回歸：頁面儲存、逐欄覆寫、就地確認及最後壞檔。 */
export async function reviewAcceptance({
  browser,
  base,
  seed,
  output,
  image,
  login,
}) {
  const results = []
  const tag = Date.now()
  for (const width of [375, 1280])
    for (const theme of ['light', 'dark']) {
      const label = `review-${width}-${theme}`
      const office = await browser.newContext({
        viewport: { width, height: 850 },
      })
      const page = await office.newPage()
      page.setDefaultTimeout(30000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      async function call(context, url, method = 'GET', data, headers) {
        const r = await context.request.fetch(`${base}/api/v1${url}`, {
          method,
          data,
          headers,
        })
        assert.ok(r.ok(), `${method} ${url}: ${r.status()} ${await r.text()}`)
        return r.json()
      }
      async function shot(p, name) {
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          name,
        )
        await p.screenshot({
          path: path.join(output, `${label}-${name}.png`),
          fullPage: true,
        })
      }
      const contexts = [office]
      try {
        await login(page, 'demo-office', 'DemoOffice2026')
        await call(office, '/auth/me', 'PATCH', { appearance: theme })
        const title = `DEMO 審查 ${tag} ${width} ${theme}`
        const item = await call(
          office,
          `/projects/${seed.projects.B}/inspection-items`,
          'POST',
          {
            title,
            instruction: '',
            inspection_points: [1, 2].map((sequence) => ({
              sequence,
              title: `DEMO 項次${sequence}`,
              instruction: '',
              text_standard: { text: '無裂縫' },
              numeric_standard: null,
              measurement_fields: [],
              evidence_requirements: [{ min_count: 1 }],
            })),
          },
        )
        const itemPath = `/projects/${seed.projects.B}/inspection-items/${item.id}`
        await page.goto(`${base}/projects/${seed.projects.B}/checklists`)
        await page
          .getByRole('link', { name: title, exact: true })
          .click()
        await page
          .getByRole('button', { name: '貼上', exact: true })
          .click()
        const dialog = page.getByRole('dialog', { name: '預覽貼上的表格資料' })
        await dialog
          .getByLabel('貼上表格資料內容')
          .fill('檢查項目\t檢查標準\t照片至少\nDEMO 貼上第三項\t無漏水\t5')
        const area = dialog.getByLabel('貼上表格資料內容')
        await area.fill(
          '檢查項目\t檢查標準\t照片至少\t備註\n' +
            'DEMO 貼上第三項\t無漏水\t5\tDEMO 說明',
        )
        await dialog
          .getByRole('status')
          .getByText('欄位對應已重新判斷，請再確認。', { exact: true })
          .waitFor()
        assert.ok(await area.evaluate((el) => document.activeElement === el))
        await shot(page, 'mapping-notice')
        await dialog
          .getByRole('button', { name: /^帶入 \d+ 列$/ })
          .click()
        await page.locator('input[value="DEMO 貼上第三項"]').waitFor()
        await shot(page, 'project-pasted')
        // 新編輯頁：沒有影響任何單的修改先預覽、帶預覽憑證直接儲存。
        const saved = page.waitForResponse(
          (r) =>
            r.url().endsWith(itemPath) && r.request().method() === 'PATCH',
        )
        await page
          .getByRole('button', { name: '儲存檢查表', exact: true })
          .click()
        assert.equal((await saved).status(), 200)
        const actual = (
          await call(
            office,
            `/projects/${seed.projects.B}/inspection-items?limit=100&include=points`,
          )
        ).items.find((entry) => entry.id === item.id)
        assert.equal(actual.inspection_points.length, 3)
        assert.equal(actual.inspection_points[2].title, 'DEMO 貼上第三項')
        assert.equal(
          actual.inspection_points[2].evidence_requirements[0].min_count,
          5,
        )
        const suggestion = await call(
          office,
          `/projects/${seed.projects.B}/template-suggestions`,
          'POST',
          { project_inspection_item_id: item.id },
        )
        const reviewer = await browser.newContext({
          viewport: { width, height: 850 },
        })
        contexts.push(reviewer)
        const rp = await reviewer.newPage()
        rp.setDefaultTimeout(30000)
        await login(rp, 'demo-template-manager', 'DemoTemplate2026')
        await call(reviewer, '/auth/me', 'PATCH', { appearance: theme })
        await rp.goto(`${base}/templates/suggestions/${suggestion.id}`)
        await rp
          .getByRole('link', { name: '修改建議內容', exact: true })
          .click()
        await rp
          .getByRole('button', { name: '貼上表格資料', exact: true })
          .click()
        const rd = rp.getByRole('dialog', { name: '預覽貼上的表格資料' })
        await rd
          .getByLabel('貼上表格資料內容')
          .fill('檢查項目\t允收標準\nDEMO 建議第四項\t無鬆脫')
        await rd.getByRole('button', { name: '加入項次', exact: true }).click()
        await rp.locator('input[value="DEMO 建議第四項"]').waitFor()
        await shot(rp, 'suggestion-pasted')
        const revision = rp.waitForResponse(
          (r) =>
            r
              .url()
              .endsWith(`/template-suggestions/${suggestion.id}/revisions`) &&
            r.request().method() === 'POST',
        )
        await rp
          .getByRole('button', { name: '儲存新版本', exact: true })
          .click()
        assert.equal((await revision).status(), 201)
        const reviewed = await call(
          reviewer,
          `/template-suggestions/${suggestion.id}`,
        )
        assert.equal(reviewed.content.inspection_points.length, 4)
        const zone = await call(
          office,
          `/projects/${seed.projects.B}/zones`,
          'POST',
          { name: `DEMO 區 ${tag} ${width} ${theme}` },
        )
        // 查驗單：新介面一律用「開單」建立（檢查表＋位置），不再有計畫。
        const opened = await call(
          office,
          `/projects/${seed.projects.B}/inspection-tasks:create-batch`,
          'POST',
          {
            mode: 'DRAFT',
            rows: [
              {
                name: title,
                inspection_type: 'TEST',
                system: { name: 'DEMO' },
                checklist_id: item.id,
                locations: [{ zone_id: zone.id }],
                location_text: 'DEMO',
                assignee_id: seed.users.field_a,
              },
            ],
          },
          { 'Idempotency-Key': crypto.randomUUID() },
        )
        const task = { id: opened.items[0].sheet.id }
        await call(office, `/inspection-tasks/${task.id}:dispatch`, 'POST')
        const field = await browser.newContext({
          viewport: { width, height: 850 },
        })
        contexts.push(field)
        const fp = await field.newPage()
        fp.setDefaultTimeout(30000)
        fp.on('pageerror', (e) => errors.push(e.message))
        await login(fp, 'demo-field-a', 'DemoFieldA2026')
        await call(field, '/auth/me', 'PATCH', { appearance: theme })
        await call(field, `/inspection-tasks/${task.id}:start`, 'POST')
        await fp.goto(`${base}/sheets`)
        await fp.getByRole('link', { name: new RegExp(title) }).click()
        await fp
          .getByRole('button', {
            name: '開始作答，檢查項目 1：DEMO 項次1',
            exact: true,
          })
          .click()
        await fp
          .getByRole('button', { name: '從相簿選擇', exact: true })
          .click()
        await fp.getByLabel('從相簿選照片', { exact: true }).setInputFiles(
          Array.from({ length: 32 }, (_, i) => ({
            name: `DEMO-${i + 1}.jpg`,
            mimeType: 'image/jpeg',
            buffer: i === 31 ? Buffer.from('broken') : image,
          })),
        )
        await fp
          .getByRole('button', { name: '上傳 32 張照片', exact: true })
          .waitFor()
        await fp.waitForFunction(
          () =>
            !document.querySelector(
              '[aria-label="相簿照片操作"] button:last-child',
            )?.disabled,
        )
        await fp.getByText('第 2 張個別設定', { exact: true }).click()
        await fp.getByLabel('第 2 張照片註記').fill(`DEMO 裂縫 ${tag}`)
        const common = fp.getByRole('group', {
          name: '共用設定（個別設定優先）',
        })
        await common
          .getByRole('checkbox', { name: '檢查項目 1：DEMO 項次1', exact: true })
          .uncheck()
        await common
          .getByRole('checkbox', { name: '檢查項目 2：DEMO 項次2', exact: true })
          .check()
        assert.equal(
          await fp
            .getByText('對應：檢查項目 2：DEMO 項次2', { exact: true })
            .count(),
          32,
        )
        const remove = fp
          .getByRole('button', { name: '移除這張照片', exact: true })
          .nth(2)
        await remove.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        const before = await fp.evaluate(() => scrollY)
        await remove.click()
        const confirm = fp.getByRole('group', {
          name: '移除第 3 張相簿照片？',
          exact: true,
        })
        await confirm.waitFor()
        assert.ok(
          await confirm.evaluate((el) =>
            el.closest('li').textContent.includes('DEMO-3.jpg'),
          ),
        )
        const after = await fp.evaluate(() => scrollY)
        assert.ok(
          Math.abs(after - before) < 850,
          `remove scroll ${before}->${after}`,
        )
        const rect = await confirm.boundingBox()
        const bar = await fp
          .getByRole('group', { name: '相簿照片操作', exact: true })
          .boundingBox()
        assert.ok(
          rect.y + rect.height <= bar.y + 2,
          'confirmation hidden behind bottom bar',
        )
        await shot(fp, 'remove-inline')
        await confirm
          .getByRole('button', { name: '移除照片', exact: true })
          .click()
        await fp.waitForFunction(
          () => document.activeElement?.textContent === '移除這張照片',
        )
        const cancel = fp.getByRole('button', { name: '取消', exact: true })
        await cancel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await cancel.click()
        const abandon = fp.getByRole('group', {
          name: '捨棄這批照片？',
          exact: true,
        })
        await abandon.waitFor()
        assert.ok(
          await abandon.evaluate((el) =>
            el.nextElementSibling?.hasAttribute('data-bottom-bar'),
          ),
        )
        await shot(fp, 'discard-above-bar')
        await abandon
          .getByRole('button', { name: '繼續編輯', exact: true })
          .click()
        await fp
          .getByRole('button', { name: '上傳 31 張照片', exact: true })
          .click()
        await fp.waitForFunction(
          () =>
            document.querySelector('.evidence-album h2')?.textContent ===
            '確認相簿照片（1 張）',
          null,
          { timeout: 120000 },
        )
        await fp.waitForFunction(
          () => document.querySelectorAll('.evidence-upload').length === 0,
          null,
          { timeout: 120000 },
        )
        assert.equal(await fp.getByText(/可再試/).count(), 0)
        await shot(fp, 'last-broken-file')
        await fp
          .getByRole('button', { name: '移除這張照片', exact: true })
          .click()
        await fp.getByRole('button', { name: '移除照片', exact: true }).click()
        await fp
          .getByRole('heading', { name: '確認相簿照片（0 張）', exact: true })
          .waitFor({ state: 'detached' })
        assert.equal(await fp.locator('.evidence-album').count(), 0)
        assert.equal(await fp.getByText(/無法準備/).count(), 0)
        const coverage = await call(
          field,
          `/field/inspection-tasks/${task.id}/evidence`,
        )
        const second = coverage.items[0].points.find(
          (p) => p.sequence === 2,
        ).id
        const photos = await call(
          field,
          `/field/inspection-tasks/${task.id}/photos?limit=100`,
        )
        assert.equal(photos.items.length, 30)
        assert.ok(
          photos.items.every(
            (p) => p.point_ids.length === 1 && p.point_ids[0] === second,
          ),
        )
        assert.equal(
          photos.items.filter((p) => p.caption === `DEMO 裂縫 ${tag}`).length,
          1,
        )
        await shot(fp, 'finished')
        // 真正斷網後整批重送，逐張沿用失敗時的冪等鍵。
        await fp.goto(`${base}/sheets/${task.id}`)
        await fp
          .getByRole('button', {
            name: '開始作答，檢查項目 1：DEMO 項次1',
            exact: true,
          })
          .click()
        await fp
          .getByRole('button', { name: '從相簿選擇', exact: true })
          .click()
        await fp.getByLabel('從相簿選照片', { exact: true }).setInputFiles(
          [1, 2].map((i) => ({
            name: `offline-${i}.jpg`,
            mimeType: 'image/jpeg',
            buffer: image,
          })),
        )
        await fp
          .getByRole('button', { name: '上傳 2 張照片', exact: true })
          .waitFor()
        await fp.waitForFunction(
          () =>
            !document.querySelector(
              '[aria-label="相簿照片操作"] button:last-child',
            )?.disabled,
        )
        const keys = []
        fp.on('request', (r) => {
          if (
            r.method() === 'POST' &&
            r.url().endsWith(`/inspection-tasks/${task.id}/photos`)
          )
            keys.push(r.headers()['idempotency-key'])
        })
        await field.setOffline(true)
        await fp
          .getByRole('button', { name: '上傳 2 張照片', exact: true })
          .click()
        await fp.waitForFunction(
          () =>
            document.querySelectorAll('.evidence-upload-failed').length === 2,
          null,
          { timeout: 60000 },
        )
        await shot(fp, 'offline-bulk-resend')
        await field.setOffline(false)
        await fp.getByRole('button', { name: '全部重送', exact: true }).click()
        await fp.waitForFunction(
          () => document.querySelectorAll('.evidence-upload').length === 0,
          null,
          { timeout: 60000 },
        )
        assert.equal(new Set(keys).size, 2)
        for (const key of new Set(keys))
          assert.ok(key && keys.filter((entry) => entry === key).length >= 2)
        const afterResend = await call(
          field,
          `/field/inspection-tasks/${task.id}/photos?limit=100`,
        )
        assert.equal(afterResend.items.length, 32)

        assert.deepEqual(errors, [])
        results.push({
          width,
          theme,
          projectPasteSaved: 3,
          suggestionSaved: 4,
          photosPersisted: 30,
          correctPoint: true,
          inlineScrollDelta: Math.abs(after - before),
          lastBrokenReturned: true,
          offlineResendOriginalKeys: 2,
        })
        console.log('review PASS', width, theme)
      } catch (error) {
        for (const [i, c] of contexts.entries())
          for (const p of c.pages()) {
            if (!p.isClosed())
              await p
                .screenshot({
                  path: path.join(output, `${label}-failure-${i}.png`),
                  fullPage: true,
                })
                .catch(() => {})
          }
        throw error
      } finally {
        for (const c of contexts) await c.close()
      }
    }
  await writeFile(
    path.join(output, 'review-results.json'),
    JSON.stringify(results, null, 2),
  )
  return results
}
