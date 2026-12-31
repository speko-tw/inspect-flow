import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

// #1005：只用真後端建立 fixture；完成、照片更正與衝突都從畫面送出。
// #1307：故障注入中止草稿／照片請求，不偽造成功回應。
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
assert.ok(work, 'DEMO_WORK_DIR must point to this isolated demo run')
const output = path.resolve(
  process.env.PHOTO_CORRECTIONS_DIR ?? path.join(work, 'photo-corrections'),
)
await mkdir(output, { recursive: true })
const fixture = process.env.PHOTO_CORRECTIONS_FIXTURE
const replacement = process.env.PHOTO_CORRECTIONS_REPLACEMENT
assert.ok(fixture && replacement, 'both synthetic photo fixtures are required')
const image = await readFile(fixture)
assert.notDeepEqual(await readFile(replacement), image, 'fixtures differ')
const seed = JSON.parse(await readFile(path.join(work, 'seed-result.json')))
const taskId = seed.tasks.A_completion_walk
assert.ok(taskId, 'seed contains the incomplete completion walkthrough task')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({
  viewport: { width: 375, height: 667 },
})
// loopback HTTP 通常提供 subtle；只移除這個 API 驗證區網 HTTP 的退路，
// 不放寬 demo 網址守門，也不宣稱已在真實區網實測。
await context.addInitScript(() => {
  for (const name of ['subtle', 'randomUUID']) {
    Object.defineProperty(globalThis.crypto, name, {
      configurable: true,
      value: undefined,
    })
  }
})
const page = await context.newPage()
page.setDefaultTimeout(15000)
const checks = []
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const taskPath = `/inspection-tasks/${taskId}`
const fieldPath = `/field/inspection-tasks/${taskId}`
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** 每個讀寫都檢查真後端狀態碼，避免空集合使驗證虛假通過。 */
async function api(method, endpoint, body) {
  const response = await context.request.fetch(base + '/api/v1' + endpoint, {
    method,
    ...(body === undefined ? {} : { data: body }),
  })
  assert.ok(response.ok(), `${method} ${endpoint}: ${response.status()}`)
  return response.json()
}

/** 依穩定欄位 id 備齊測試資料，業務寫入仍通過正式結果與照片 API。 */
async function prepareTask() {
  const table = await api('GET', taskPath + '/results')
  assert.ok(table.items.length > 0, 'fixture has real inspection items')
  for (const item of table.items) {
    assert.ok(item.points.length > 0, 'fixture has real inspection points')
    for (const point of item.points) {
      await api('PUT', taskPath + '/results/' + point.point_id, {
        outcome: 'PASS',
        ...(point.result ? { expected_revision: point.result.revision } : {}),
        measurements: point.measurement_fields.map((field) => ({
          field_id: field.field_id,
          value:
            field.field_type === 'number'
              ? '1.5'
              : field.field_type === 'datetime'
                ? '2026-12-25T09:00'
                : 'E2E-P-101',
        })),
      })
    }
  }
  const coverage = await api('GET', fieldPath + '/evidence')
  for (const item of coverage.items) {
    for (const point of item.points) {
      for (let n = 0; n < point.missing_count; n += 1) {
        const response = await context.request.post(
          base + '/api/v1' + taskPath + '/photos',
          {
            headers: { 'Idempotency-Key': randomUUID() },
            multipart: {
              file: {
                name: 'fixture.jpg',
                mimeType: 'image/jpeg',
                buffer: image,
              },
              sha256: hash(image),
              item_id: item.item_id,
              point_ids: point.id,
              is_overview: 'false',
              capture_source: 'library',
              caption: 'E2E 原始佐證',
              layer: JSON.stringify({ enabled: false, corner: 'bottom_left' }),
              field_edit: JSON.stringify({ rotation: 0, brightness: 0 }),
            },
          },
        )
        assert.equal(response.status(), 201, await response.text())
      }
    }
  }
}

/** 驗證真正的焦點與視窗幾何，不以 scrollIntoView 被呼叫當作未遮擋。 */
async function assertAboveActions(control, name) {
  const bounds = await control.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const action = Array.from(
      document.querySelectorAll(
        '.field-result-actions:not([hidden]), .sheet-flow [data-bottom-bar]',
      ),
    ).find(
      (entry) =>
        ['fixed', 'sticky'].includes(getComputedStyle(entry).position) &&
        entry.getBoundingClientRect().top < innerHeight &&
        entry.getBoundingClientRect().bottom > 0,
    )
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      actionTop: action?.getBoundingClientRect().top ?? innerHeight,
      viewportHeight: innerHeight,
    }
  })
  assert.ok(bounds.height >= 44, name + ': touch height')
  assert.ok(
    bounds.top >= 0 && bounds.bottom <= bounds.actionTop,
    `${name}: visible above fixed actions ${JSON.stringify(bounds)}`,
  )
  checks.push({ name, bounds })
}

/**
 * 重複同文錯誤與照片區外的重送列，覆蓋 #1006 第4、5項。
 * 回傳改動前的原值；重新整理後新輸入會保留為「還沒確認」，
 * 呼叫端要在完成前檢視確認並改回原值。
 */
async function checkFieldFeedback() {
  const input = page.locator('.sheet-answer-form input[type="text"]').first()
  await input.waitFor()
  const original = await input.inputValue()
  assert.ok(original, 'the first point has a real persisted text value')
  // 已答過的項目改值走正式結果端點，未答過的走草稿端點；兩條都中斷，
  // 才能測兩次同文錯誤與輸入保留，不依賴這個項目原本有沒有答案。
  await page.route(
    '**/api/v1/inspection-tasks/*/{result-drafts,results}/*',
    (route) => route.abort('failed'),
  )
  await input.fill('E2E 改動')
  for (let n = 0; n < 2; n += 1) {
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
    await page.getByRole('button', { name: '項目清單', exact: true }).click()
    const alert = page.locator('.field-result-error')
    await alert.waitFor()
    await page.waitForFunction(() =>
      document.activeElement?.classList.contains('field-result-error'),
    )
    // 焦點成立不代表捲動與版面已穩定；等原有幾何條件，不放寬界線。
    try {
      await page.waitForFunction(
        () => {
          const element = document.querySelector('.field-result-error')
          const rect = element?.getBoundingClientRect()
          return rect && rect.top >= 0 && rect.top < 667
        },
        undefined,
        { timeout: 5000 },
      )
    } catch (cause) {
      const rect = await alert.boundingBox()
      assert.fail(
        `same error is revealed again: n=${n}, ` +
          `rect=${JSON.stringify(rect)}, wait=${String(cause)}`,
      )
    }
    const rect = await alert.boundingBox()
    assert.ok(
      rect && rect.y >= 0 && rect.y < 667,
      `same error is revealed again: n=${n}, rect=${JSON.stringify(rect)}`,
    )
    checks.push({ name: 'same error is revealed again', n, rect })
  }
  assert.equal(await input.inputValue(), 'E2E 改動')
  await page.unroute('**/api/v1/inspection-tasks/*/{result-drafts,results}/*')
  // 重新整理後新輸入仍保留，但標為「還沒確認」，不會默默存成正式結果；
  // 完成前檢視會擋下，改由呼叫端確認並改回原值。
  page.once('dialog', (dialog) => dialog.accept())
  await page.reload()
  await page.route('**/api/v1/inspection-tasks/*/photos', (route) =>
    route.request().method() === 'POST'
      ? route.abort('failed')
      : route.continue(),
  )
  const picker = page.waitForEvent('filechooser')
  await page
    .locator('.sheet-photo-first')
    .getByRole('button', { name: '從相簿選擇', exact: true })
    .click()
  await (await picker).setFiles(fixture)
  await page.getByRole('button', { name: '下一步：歸屬與註記' }).click()
  await page.getByRole('button', { name: '上傳這張照片' }).click()
  await page
    .getByRole('button', { name: '手動重送', exact: true })
    .waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: '項目清單', exact: true }).click()
  // 切頁完成後才聚焦清單的重送入口，避免操作仍掛載中的逐項頁。
  await page.getByRole('heading', { name: '項目清單', exact: true }).waitFor()
  // 項目清單頁自己就有失敗列與「手動重送」，不再需要另一顆「前往重試」；
  // 用鍵盤聚焦它（與使用者 Tab 過去相同）來驗證不會被固定列遮住。
  const retry = page.getByRole('button', { name: '手動重送', exact: true })
  await retry.focus()
  assert.equal(await retry.evaluate((e) => e === document.activeElement), true)
  assert.equal(
    await retry.evaluate((e) => Boolean(e.closest('.field-result-area'))),
    false,
    'retry case is outside the result area',
  )
  await assertAboveActions(retry, '375px upload retry')
  await page.screenshot({ path: path.join(output, 'retry-375.png') })
  await page.unroute('**/api/v1/inspection-tasks/*/photos')
  const uploaded = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith(taskPath + '/photos'),
  )
  await retry.click()
  assert.equal((await uploaded).status(), 201)
  await page
    .getByRole('button', { name: '手動重送' })
    .waitFor({ state: 'hidden' })
  return original
}

async function openFirstResult(target) {
  await target.getByRole('button', { name: /查看結果，檢查項目 1：/ }).click()
  await target.getByRole('button', { name: '更正這一項' }).waitFor()
}

/** 鎖定同一張照片；舊畫布已有尺寸，換圖必須等像素真正更新。 */
async function thumbPixels(target, differentFrom = null) {
  const caption = 'E2E 第一位更正'
  const thumb = target
    .locator('.field-result-photos')
    .getByRole('img', { name: caption, exact: true })
  await thumb.waitFor()
  await target.waitForFunction(
    ({ caption, differentFrom }) => {
      const canvas = Array.from(
        document.querySelectorAll('.field-result-photos canvas'),
      ).find((entry) => entry.getAttribute('aria-label') === caption)
      return (
        canvas &&
        Math.max(canvas.width, canvas.height) >= 600 &&
        (!differentFrom || canvas.toDataURL() !== differentFrom)
      )
    },
    { caption, differentFrom },
    { timeout: 15000 },
  )
  return thumb.evaluate((canvas) => canvas.toDataURL())
}

async function changeCaption(target, value, expectedStatus = 200) {
  await target
    .locator('.field-correction-photo')
    .first()
    .getByLabel('照片註記', { exact: true })
    .fill(value)
  // #1009 T31：只改註記也必填更正原因。
  await target.getByLabel(/更正原因/).fill('E2E 複核後調整註記')
  const saved = target.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().endsWith('/caption'),
  )
  await target.getByRole('button', { name: '儲存更正', exact: true }).click()
  const response = await saved
  assert.equal(response.status(), expectedStatus, await response.text())
}

try {
  await page.goto(base)
  assert.equal(await page.evaluate(() => typeof crypto.subtle), 'undefined')
  await page.getByLabel('帳號名稱或 Email').fill('demo-field-a')
  await page.getByLabel('密碼', { exact: true }).fill('DemoFieldA2026')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/sheets')
  await prepareTask()
  await page.getByText('完成驗證走查任務', { exact: true }).click()
  const firstPoint = (await api('GET', taskPath + '/results')).items[0]
    .points[0].point_id
  const taskUrl = `${base}/sheets/${taskId}/fill/${firstPoint}`
  await page.goto(taskUrl)
  const originalText = await checkFieldFeedback()
  let completeRequests = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith(':complete'))
      completeRequests += 1
  })
  // 清單頁與完成前檢視一致：未確認的項目不算完成。
  await page.getByRole('button', { name: '完成查驗（還剩 1 項）' }).click()
  await page.getByRole('heading', { name: '完成前，先看一眼' }).waitFor()
  await page.getByText('這 1 項還沒確認', { exact: true }).first().waitFor()
  // 還有未確認的草稿時不能直接完成：不會跳出最後確認框，也不送出完成請求。
  await page.getByRole('button', { name: '完成查驗（還剩 1 項）' }).click()
  await page.getByText('請先逐項確認草稿，再完成這張單。').first().waitFor()
  assert.equal(
    await page.getByRole('dialog', { name: '確認完成這張查驗單？' }).count(),
    0,
    'unconfirmed draft blocks the final confirmation',
  )
  assert.equal(completeRequests, 0, 'no complete request while unconfirmed')
  // 去確認，把內容改回原本的值並確認；回到清單後剩餘項數歸零。
  await page.getByRole('button', { name: /^前往確認：/ }).click()
  const restored = page
    .locator('.sheet-answer-form input[type="text"]')
    .first()
  assert.equal(await restored.inputValue(), 'E2E 改動')
  await restored.fill(originalText)
  await page.getByRole('button', { name: '項目清單', exact: true }).click()
  await page.getByRole('button', { name: '完成查驗（還剩 0 項）' }).click()
  await page.getByRole('heading', { name: '完成前，先看一眼' }).waitFor()
  // 檢視頁底部同一顆「完成查驗」才會跳出最後確認框。
  await page.getByRole('button', { name: '完成查驗（還剩 0 項）' }).click()
  const completed = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith(taskPath + ':complete'),
  )
  await page
    .getByRole('dialog', { name: '確認完成這張查驗單？' })
    .getByRole('button', { name: '確認完成查驗', exact: true })
    .click()
  assert.equal((await completed).status(), 200)
  await page
    .getByText('已完成查驗：完成驗證走查任務', { exact: true })
    .waitFor()
  await page.goto(taskUrl)
  // 完成後以新的讀取建立照片基線，避免剛重送的重讀仍在路上。
  await page.reload()
  await openFirstResult(page)
  const photos = await api('GET', fieldPath + '/photos')
  const result = await api('GET', taskPath + '/results')
  const pointId = result.items[0].points[0].point_id
  const original = photos.items.find((photo) =>
    photo.point_ids.includes(pointId),
  )
  assert.ok(original, 'completed point has a real persisted photo')
  await page.getByRole('button', { name: '更正這一項' }).click()
  await changeCaption(page, 'E2E 更正後照片註記')
  await page.getByText('已儲存更正。', { exact: true }).waitFor()
  assert.equal(
    (await api('GET', fieldPath + '/photos')).items.find(
      (photo) => photo.id === original.id,
    ).caption,
    'E2E 更正後照片註記',
  )
  await page.reload()
  await openFirstResult(page)
  await page.getByText('E2E 更正後照片註記', { exact: true }).first().waitFor()

  // 兩份真實畫面先讀到相同基線，再依序送出，第二份須收到真後端409。
  const other = await context.newPage()
  await other.goto(taskUrl)
  await openFirstResult(other)
  await other.getByRole('button', { name: '更正這一項' }).click()
  const otherCaption = other
    .locator('.field-correction-photo')
    .first()
    .getByLabel('照片註記', { exact: true })
  await otherCaption.waitFor()
  const otherBaseline = await otherCaption.inputValue()
  await page.getByRole('button', { name: '更正這一項' }).click()
  const firstBaseline = await page
    .locator('.field-correction-photo')
    .first()
    .getByLabel('照片註記', { exact: true })
    .inputValue()
  assert.equal(
    otherBaseline,
    firstBaseline,
    'both editors loaded the same real-backend caption baseline',
  )
  await changeCaption(page, 'E2E 第一位更正')
  await changeCaption(other, 'E2E 過時草稿', 409)
  await other.getByText(/照片已被其他人更正/).waitFor()
  other.once('dialog', (dialog) => dialog.accept())
  await other.close({ runBeforeUnload: true })
  await page.reload()
  await openFirstResult(page)
  const beforeThumb = await thumbPixels(page)
  await page.getByRole('button', { name: '更正這一項' }).click()
  await page
    .getByRole('button', { name: '替換現場版', exact: true })
    .first()
    .click()
  // SHA 讀取完成前按鈕停用；走真實選檔流程，避免隱藏 input 提早送出。
  const replacementChooser = page.waitForEvent('filechooser')
  await page
    .locator('.field-photo-replacement')
    .getByRole('button', { name: '從相簿選擇', exact: true })
    .click()
  await (await replacementChooser).setFiles(replacement)
  const editor = page.getByRole('region', { name: '更正現場版', exact: true })
  await editor
    .getByRole('heading', { name: '更正現場版', exact: true })
    .waitFor()
  checks.push({ name: 'replacement file chooser opens real editor', ok: true })
  await editor.getByRole('button', { name: '旋轉 90°', exact: true }).click()
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 667 })
    const confirm = editor.getByRole('button', {
      name: '下一步：預覽現場版',
      exact: true,
    })
    await confirm.scrollIntoViewIfNeeded()
    await assertAboveActions(confirm, `${width}px replacement editor`)
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    )
    await page.screenshot({
      path: path.join(output, `replacement-editor-${width}.png`),
      fullPage: true,
    })
  }
  await page.setViewportSize({ width: 375, height: 667 })
  await editor
    .getByRole('button', { name: '下一步：預覽現場版', exact: true })
    .click()
  await page
    .getByRole('region', { name: '替換現場版確認', exact: true })
    .getByRole('heading', { name: '更正現場版 2／2', exact: true })
    .waitFor()
  await page.getByLabel(/更正原因/).fill('E2E 複核後替換相簿照片')
  const replaced = page.waitForResponse(
    (r) =>
      r.request().method() === 'PUT' && r.url().endsWith('/field-version'),
  )
  await page.getByRole('button', { name: '儲存更正', exact: true }).click()
  const receipt = await replaced
  assert.equal(receipt.status(), 200, await receipt.text())
  const saved = await receipt.json()
  assert.equal(saved.id, original.id, 'same photo was replaced')
  assert.equal(saved.capture_source, 'library')
  await page.getByText('已儲存更正。', { exact: true }).waitFor()
  const afterThumb = await thumbPixels(page, beforeThumb)
  assert.notEqual(afterThumb, beforeThumb, 'UI thumbnail pixels changed')
  const storedImage = await context.request.get(
    base + '/api/v1' + taskPath + `/photos/${original.id}/image?variant=field`,
  )
  assert.equal(storedImage.status(), 200)
  assert.equal(hash(await storedImage.body()), saved.variants.field.sha256)
  await page.reload()
  await openFirstResult(page)
  assert.equal(
    await thumbPixels(page),
    afterThumb,
    'replacement thumbnail persists after reload',
  )
  await page.getByText('E2E 第一位更正', { exact: true }).first().waitFor()
  assert.equal((await api('GET', fieldPath)).status, 'COMPLETED')
  assert.deepEqual(errors, [], 'no unhandled browser errors')
  checks.push({
    name: 'caption, conflict, replacement, reload, no subtle',
    ok: true,
  })
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      {
        status: 'PASS',
        checks,
        httpFallback: 'subtle removed on loopback HTTP',
        hardwareSafeArea: 'NOT_RUN',
        visual768: '待負責人目視',
      },
      null,
      2,
    ),
  )
} catch (error) {
  await page.screenshot({
    path: path.join(output, 'failed.png'),
    fullPage: true,
  })
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      {
        status: 'FAIL',
        checks,
        error: String(error),
      },
      null,
      2,
    ),
  )
  throw error
} finally {
  await browser.close()
}
