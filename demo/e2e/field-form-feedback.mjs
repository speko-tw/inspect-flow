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
  await page.waitForURL('**/tasks')
  const cookie = (await context.cookies()).find(
    (row) => row.name === '__Host-inspectflow_session',
  )
  assert.ok(cookie, 'WebKit stored the cookie')
  assert.equal(cookie.secure, true)
  assert.equal(cookie.httpOnly, true)
  assert.equal(cookie.sameSite, 'Strict')
  assert.equal(cookie.path, '/')
  await page.reload()
  await page.getByRole('heading', { name: '我的任務' }).waitFor()

  await page.goto(`${base}/tasks/${seed.tasks.A_completion_walk}`)
  await page.getByRole('button', { name: '開始作答' }).first().click()
  const fail = page.getByRole('button', { name: '不符合', exact: true })
  await fail.click()
  assert.equal(await fail.getAttribute('aria-pressed'), 'true')
  const mark = await fail.evaluate(
    (button) => getComputedStyle(button, '::before').content,
  )
  assert.ok(mark.includes('✓'))
  await snap('answer-selected')
  await page.getByRole('button', { name: '儲存並到下一項' }).click()
  await page.getByText('請填寫此欄位。').first().waitFor()
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll('button')).find(
        (button) => button.textContent === '儲存並到下一項',
      )?.disabled,
  )
  await snap('answer-errors')
  const definitions = await page.evaluate(async () => {
    const response = await fetch(
      location.pathname.replace('/tasks/', '/api/v1/field/inspection-tasks/') +
        '/results',
    )
    if (!response.ok) throw new Error('result definitions unavailable')
    return (await response.json()).items.flatMap((item) =>
      item.points.flatMap((point) => point.measurement_fields),
    )
  })
  const measurements = page.locator('.field-result-fieldset input')
  for (const input of await measurements.all()) {
    const pointer = await input.getAttribute('data-error-path')
    const field = definitions.find((row) => pointer.includes(row.id))
    assert.ok(field)
    if (field.field_type === 'number') {
      await input.fill('1.')
      assert.equal(await input.getAttribute('aria-invalid'), 'true')
    }
    await input.fill(field.field_type === 'number' ? '12.5' : '示範管線')
    assert.equal(await input.getAttribute('aria-invalid'), 'false')
  }
  await page.getByLabel(/嚴重度/).selectOption('MODERATE')
  await page.getByLabel(/^註解/).fill('示範現場檢查，待調整固定件。')
  assert.equal(await page.locator('[aria-invalid="true"]').count(), 0)
  assert.equal(await page.getByText('請檢查標示的欄位。').count(), 0)
  await snap('answer-corrected')
  await page.getByRole('button', { name: '儲存並到下一項' }).click()
  await page.getByRole('button', { name: '返回項次清單' }).click()

  await page.goto(`${base}/tasks/${seed.tasks.B_completed_severe}`)
  await page.getByRole('button', { name: '查看結果' }).first().click()
  await page.getByRole('button', { name: '更正這一項' }).click()
  const save = page.getByRole('button', { name: '儲存更正' })
  assert.equal(await save.isDisabled(), true)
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
        name: '取消更正',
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
