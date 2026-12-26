import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { webkit } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

// #1000：使用真實 demo API，驗證 WebKit HTTPS 登入及兩主題表單。
const base = demoBaseUrl(undefined, 'https://localhost:15400')
assert.equal(new URL(base).protocol, 'https:')
const work = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-1000-demo'
const output =
  process.env.DEMO_SCREENSHOTS_DIR ?? '/private/tmp/inspectflow-1000-shots'
const seed = JSON.parse(await readFile(path.join(work, 'seed-result.json')))
await mkdir(output, { recursive: true })
for (const stale of ['result.json', 'blocked.png']) {
  await rm(path.join(output, stale), { force: true })
}
const browser = await webkit.launch()
const context = await browser.newContext({
  ignoreHTTPSErrors: true,
  viewport: { width: 1280, height: 960 },
})
const page = await context.newPage()
const pageErrors = []
const screenshots = []
page.on('pageerror', (error) => pageErrors.push(error.message))

async function snap(stage) {
  for (const width of [375, 1280]) {
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 960 })
      // 主題由帳號偏好控制，直接設定同一個有效主題屬性驗視覺矩陣。
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value
      }, theme)
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      )
      if (stage === 'correction-unchanged' && width === 375) {
        const hint = page
          .getByRole('status')
          .filter({ hasText: '內容沒有變動，不需要儲存。' })
        await hint.waitFor({ state: 'visible' })
        // 說明在文流內（不在固定列），先捲到可見位置再量幾何。
        await hint.scrollIntoViewIfNeeded()
        const geometry = await page.evaluate(() => {
          const actions = document.querySelector('.field-correction-actions')
          const hint = document.getElementById('field-correction-unchanged')
          const cancel = document.querySelector('.field-correction-cancel')
          const save = document.querySelector('.field-correction-save')
          if (!actions || !hint || !cancel || !save) return null
          const rect = (element) => {
            const { top, right, bottom, left, width, height } =
              element.getBoundingClientRect()
            return { top, right, bottom, left, width, height }
          }
          return {
            actions: rect(actions),
            cancel: rect(cancel),
            hint: rect(hint),
            save: rect(save),
            position: getComputedStyle(actions).position,
            viewportHeight: innerHeight,
          }
        })
        assert.ok(geometry)
        // UDS-R24、R27：底部列是文流內 sticky；停用原因在列的正上方。
        assert.equal(geometry.position, 'sticky')
        assert.ok(geometry.hint.width > 0 && geometry.hint.height > 0)
        assert.ok(geometry.hint.top >= 0)
        assert.ok(geometry.hint.bottom <= geometry.viewportHeight)
        assert.ok(geometry.hint.bottom <= geometry.actions.top + 1)
        assert.ok(geometry.cancel.top >= geometry.actions.top)
        assert.ok(geometry.save.bottom <= geometry.actions.bottom)
        // 主要鈕 48、次要鈕 44（UDS-R28）：以垂直中心對齊判斷同一列。
        const center = (box) => (box.top + box.bottom) / 2
        assert.ok(
          Math.abs(center(geometry.cancel) - center(geometry.save)) <= 1,
        )
      }
      const file = `${stage}-${width}-${theme}.png`
      await page.screenshot({
        path: path.join(output, file),
        fullPage: true,
        // 主題顏色轉場會超過兩幀，避免截到灰底淡字的中間狀態。
        animations: 'disabled',
      })
      screenshots.push(file)
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `horizontal overflow: ${file}`,
      )
    }
  }
}

try {
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill('demo-field-a')
  await page.getByLabel('密碼', { exact: true }).fill('DemoFieldA2026')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL('**/sheets')
  const cookie = (await context.cookies()).find(
    (row) => row.name === '__Host-inspectflow_session',
  )
  assert.ok(cookie, 'WebKit stored the cookie')
  assert.equal(cookie.secure, true)
  assert.equal(cookie.httpOnly, true)
  assert.equal(cookie.sameSite, 'Strict')
  assert.equal(cookie.path, '/')
  await page.reload()
  await page.getByRole('heading', { name: '我的查驗單' }).waitFor()

  const sheetResponse = await context.request.get(
    `${base}/api/v1/field/inspection-tasks/${seed.tasks.A_completion_walk}`,
  )
  assert.equal(sheetResponse.status(), 200)
  const initialSheet = await sheetResponse.json()
  assert.ok(initialSheet.points.length > 0)
  await page.goto(
    `${base}/sheets/${seed.tasks.A_completion_walk}/fill/` +
      initialSheet.points[0].point_id,
  )
  const answerPointTitle = '排水橫管坡度'
  await page
    .getByRole('heading', { name: answerPointTitle, exact: true })
    .waitFor()
  const fail = page.getByRole('radio', { name: '不符合', exact: true })
  await fail.check()
  assert.equal(await fail.isChecked(), true)
  const face = fail.locator('..').locator('span').last()
  assert.equal(await face.textContent(), '✓')
  await snap('answer-selected')
  // SHT-R60：尚未填實測與嚴重度也可暫存，草稿不得冒充有效結果。
  const draftResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().includes('/result-drafts/'),
  )
  await page.getByRole('button', { name: '暫存，下一項' }).click()
  const saved = await draftResponse
  assert.ok([200, 201].includes(saved.status()))
  const draft = await saved.json()
  assert.equal(draft.outcome, 'FAIL')
  assert.equal(draft.severity, null)
  await page
    .getByRole('heading', { name: '支撐吊架間距', exact: true })
    .waitFor()
  await snap('answer-draft')
  await page.getByRole('button', { name: '上一項', exact: true }).click()
  await page
    .getByRole('heading', { name: answerPointTitle, exact: true })
    .waitFor()
  assert.equal(
    await page.getByRole('radio', { name: '不符合', exact: true }).isChecked(),
    true,
  )
  const detailResponse = await context.request.get(
    `${base}/api/v1/field/inspection-tasks/${seed.tasks.A_completion_walk}`,
  )
  assert.equal(detailResponse.status(), 200)
  const detail = await detailResponse.json()
  const definition = detail.points.find(
    (point) => point.title === answerPointTitle,
  )
  assert.ok(definition, 'new sheet detail includes the edited point')
  assert.equal(definition.draft.outcome, 'FAIL')
  const inputs = await page
    .locator('.sheet-answer-form input[data-error-path]')
    .all()
  assert.equal(inputs.length, definition.measurement_fields.length)
  for (const [index, input] of inputs.entries()) {
    const field = definition.measurement_fields[index]
    assert.equal(
      await input.getAttribute('data-error-path'),
      `/measurements/${index}/value`,
    )
    const value =
      field.field_type === 'number'
        ? '12.5'
        : field.field_type === 'datetime'
          ? '2026-12-25T09:00'
          : 'DEMO 管線'
    await input.fill(value)
    assert.equal(
      await input.evaluate((element) => element === document.activeElement),
      true,
    )
  }
  await page.getByRole('radio', { name: '一般', exact: true }).check()
  await page.getByLabel(/^不符合說明/).fill('示範現場檢查，待調整固定件。')
  assert.equal(await page.locator('[aria-invalid="true"]').count(), 0)
  await snap('answer-corrected')
  const resultResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().includes('/results/'),
  )
  await page.getByRole('button', { name: '暫存，下一項' }).click()
  assert.ok([200, 201].includes((await resultResponse).status()))
  await page
    .getByRole('heading', { name: '支撐吊架間距', exact: true })
    .waitFor()
  await page.getByRole('button', { name: '項目清單', exact: true }).click()

  const completedResponse = await context.request.get(
    `${base}/api/v1/field/inspection-tasks/${seed.tasks.B_completed_severe}`,
  )
  assert.equal(completedResponse.status(), 200)
  const completedSheet = await completedResponse.json()
  assert.ok(completedSheet.points.length > 0)
  await page.goto(
    `${base}/sheets/${seed.tasks.B_completed_severe}/fill/` +
      completedSheet.points[0].point_id,
  )
  await page
    .getByRole('button', {
      name: /^查看結果，檢查項目 1：試壓保壓壓力$/,
    })
    .click()
  await page.getByRole('button', { name: '更正這一項' }).click()
  const save = page.getByRole('button', { name: '儲存更正' })
  assert.equal(await save.isDisabled(), true)
  await page
    .getByRole('status')
    .filter({ hasText: '內容沒有變動，不需要儲存。' })
    .waitFor()
  assert.equal(
    await page
      .getByRole('button', {
        name: '返回查核結果',
        exact: true,
      })
      .isEnabled(),
    true,
  )
  assert.equal(
    await page
      .getByRole('button', {
        name: '取消',
        exact: true,
      })
      .isEnabled(),
    true,
  )
  assert.equal(await page.getByText('查核已完成，可查看需求。').count(), 0)
  assert.equal(await page.getByRole('region', { name: '任務操作' }).count(), 0)
  await snap('correction-unchanged')

  await page
    .locator('button[aria-controls="app-header-personal-menu"]')
    .click()
  await page.getByRole('button', { name: '登出', exact: true }).click()
  await page.getByLabel('帳號名稱或 Email').waitFor()
  assert.equal(
    (await context.cookies()).some(
      (row) => row.name === '__Host-inspectflow_session',
    ),
    false,
  )
  assert.deepEqual(pageErrors, [])
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      {
        status: 'PASS',
        engine: 'WebKit',
        base,
        screenshots,
        login: true,
        reload: true,
        logout: true,
        cookie: {
          name: cookie.name,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          sameSite: cookie.sameSite,
          path: cookie.path,
        },
        pageErrors,
      },
      null,
      2,
    ),
  )
  console.log(
    `PASS WebKit login/reload/logout; ${screenshots.length} screenshots`,
  )
} catch (error) {
  await page.screenshot({
    path: path.join(output, 'blocked.png'),
    fullPage: true,
  })
  throw error
} finally {
  await browser.close()
}
