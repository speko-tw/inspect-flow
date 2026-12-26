// #1108：以真後端驗證可逆生命週期、唯讀守門與手機確認流程。
//
// 執行順序：與 project-company-acceptance 共用 DEMO-B 且兩者都會改它的
// 狀態；本腳本開頭會先把 DEMO-B 恢復為進行中，所以前後順序都可以，
// 只是同一個資料庫上不要同時跑。
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
const output = process.env.DEMO_SCREENSHOTS_DIR
assert(work && output, '必須指定本輪示範與證據目錄')
const seed = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
const projectId = seed.projects.B
const demoData = JSON.parse(
  await readFile(new URL('../data/seed.json', import.meta.url), 'utf8'),
)
const projectSpec = demoData.projects.find((project) => project.key === 'B')
const officeName = demoData.accounts.find(
  (account) => account.key === 'office',
).name

await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
page.setDefaultTimeout(20000)
const measurements = []
let completed = false

async function screenshot(label) {
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('p, [role="status"]'))
      .filter((node) => node.getClientRects().length)
      .every(
        (node) =>
          !/^(載入中…|正在載入|正在確認)/.test(node.textContent.trim()),
      ),
  )
  const size = page.viewportSize()
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    label,
  )
  const buttons = await page
    .locator('.project-lifecycle button:visible')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect()
        return {
          text: node.textContent,
          height: rect.height,
          width: rect.width,
        }
      }),
    )
  assert(
    buttons.every((button) => button.height >= 44 && button.width >= 44),
    JSON.stringify(buttons),
  )
  measurements.push({ label, size, buttons })
  await page.screenshot({
    path: path.join(output, `${label}.png`),
    fullPage: true,
  })
}

async function prepare(label) {
  await page
    .locator('.project-lifecycle')
    .getByRole('button', { name: label })
    .click()
  await page.getByRole('button', { name: '取消', exact: true }).waitFor()
  const text = await page.locator('.project-lifecycle').innerText()
  assert.match(text, /啟用成員 \d+ 人/)
  if (label === '結案專案') {
    // 還有未完成任務時，要明講結案後不能再填寫，並可前往查看。
    assert.match(
      text,
      /還有 \d+ 筆任務尚未完成，結案後這 \d+ 筆不能再填寫結果/,
    )
    await page
      .locator('.project-lifecycle')
      .getByRole('link', { name: /^查看這 \d+ 筆任務$/ })
      .waitFor()
  }
}

/** 成功後本區塊要有結果訊息，且焦點在該訊息上（UDS-R18、RG-M25）。 */
async function expectResult(message) {
  const status = page
    .locator('.project-lifecycle')
    .getByRole('status')
    .filter({ hasText: message })
  await status.waitFor()
  await page.waitForFunction((text) => {
    const active = document.activeElement
    return (
      active?.getAttribute('role') === 'status' &&
      active.textContent.includes(text) &&
      Boolean(active.closest('.project-lifecycle'))
    )
  }, message)
  // UDS-R18：只查焦點抓不到「焦點有到、畫面卻被捲走」，所以另查可見範圍。
  await page.waitForTimeout(600)
  assert(
    await status.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top >= 0 && rect.bottom <= innerHeight
    }),
    `結果訊息不在畫面內：${message}`,
  )
}

async function confirm(label) {
  await page
    .locator('.project-lifecycle')
    .getByRole('button', { name: label, exact: true })
    .click()
  await page
    .getByRole('button', { name: '取消', exact: true })
    .waitFor({ state: 'detached' })
}

/**
 * 本腳本與 project-company-acceptance 共用 DEMO-B，後者會把它封存。接在
 * 後面跑時，先用正式的「恢復專案」操作回到進行中（封存要恢復兩次：
 * 封存 → 結案 → 進行中），不假設資料庫是剛重建的。
 */
async function restoreToActive() {
  await page.goto(`${base}/projects/${projectId}`)
  await page.getByRole('heading', { name: '專案狀態' }).waitFor()
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await page.request.get(
      `${base}/api/v1/projects/${projectId}/lifecycle`,
    )
    assert.equal(current.status(), 200)
    if ((await current.json()).state === 'ACTIVE') return
    await page
      .getByRole('region', { name: '專案狀態', exact: true })
      .getByRole('button', { name: '恢復專案', exact: true })
      .click()
    const box = page.getByRole('group', { name: '恢復專案？', exact: true })
    await box.getByLabel('恢復原因（必填）').fill('DEMO 重跑生命週期驗收')
    await box.getByRole('button', { name: '恢復專案', exact: true }).click()
    await box.waitFor({ state: 'detached' })
  }
  const last = await page.request.get(
    `${base}/api/v1/projects/${projectId}/lifecycle`,
  )
  assert.equal((await last.json()).state, 'ACTIVE', '專案未能恢復為進行中')
}

try {
  await page.goto(base)
  // 專案經理身分走完整流程；Admin 另有其他入口，不代表一般管理者看到的畫面。
  await page.getByLabel('帳號名稱或 Email').fill('demo-office')
  await page.getByLabel('密碼', { exact: true }).fill('DemoOffice2026')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.getByLabel('帳號名稱或 Email').waitFor({ state: 'detached' })
  await restoreToActive()
  for (const width of [375, 1280]) {
    for (const colorScheme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      const prefix = `${width}-${colorScheme}`
      await page.goto(`${base}/projects`)
      await page
        .getByRole('link', { name: '開啟專案', exact: true })
        .first()
        .waitFor()
      // 先由清單開啟一個專案，確認概況入口可點；再用固定 DEMO-B 走相同狀態。
      await page
        .getByRole('link', { name: '開啟專案', exact: true })
        .first()
        .click()
      await page.goto(`${base}/projects/${projectId}`)
      // 結案、封存很少用：在概況最下方，不擋在「下一步」之前。
      await page.getByRole('heading', { name: '專案狀態' }).waitFor()
      assert(
        await page.evaluate(() => {
          const next = document.getElementById('project-next-step-heading')
          const state = document.getElementById('project-state-heading')
          return (
            state &&
            (!next ||
              Boolean(
                next.compareDocumentPosition(state) &
                Node.DOCUMENT_POSITION_FOLLOWING,
              ))
          )
        }),
        '專案狀態區塊應在下一步之後',
      )
      await page
        .locator('.project-lifecycle')
        .getByRole('button', { name: '結案專案' })
        .waitFor()
      await prepare('結案專案')
      await screenshot(`${prefix}-close-confirm`)
      await page.getByRole('button', { name: '取消', exact: true }).click()
      await prepare('結案專案')
      await confirm('結案專案')
      await expectResult('專案已結案。')
      await page.getByText('已結案', { exact: true }).first().waitFor()
      assert.equal(
        await page
          .getByRole('link', { name: '修改專案', exact: true })
          .count(),
        0,
      )
      const denied = await page.request.patch(
        `${base}/api/v1/projects/${projectId}`,
        { data: { name: '不可寫入' } },
      )
      assert.equal(denied.status(), 409)
      assert.equal((await denied.json()).error.code, 'project.closed')
      await screenshot(`${prefix}-closed`)
      for (const section of ['members', 'planning', 'inspection-items']) {
        await page.goto(`${base}/projects/${projectId}/${section}`)
        await page.getByText(/專案已結案，查核資料只能查看/).waitFor()
        await page.getByRole('heading', { level: 2 }).first().waitFor()
        if (section === 'members') {
          await page.getByText(officeName, { exact: true }).first().waitFor()
        } else if (section === 'planning') {
          await page
            .getByRole('link', {
              name: new RegExp(`${projectSpec.name}查核計畫`),
            })
            .first()
            .waitFor()
        } else {
          await page
            .getByRole('link', { name: /^查看「/ })
            .first()
            .waitFor()
        }

        assert.equal(
          await page
            .getByRole('button', {
              name: /^(加入成員|新增計畫|新增查核計畫|新增查核項目)$/,
            })
            .count(),
          0,
        )
        if (section === 'members') {
          // 專案經理的成員頁也不得留任何修改入口（DOM-R94）。
          for (const pattern of [
            /^加入成員$/,
            /移出專案/,
            /轉移專案經理/,
            /批次指派角色/,
          ]) {
            assert.equal(
              await page
                .getByRole('button', { name: pattern })
                .or(page.getByRole('link', { name: pattern }))
                .count(),
              0,
              String(pattern),
            )
          }
          assert.equal(await page.getByRole('checkbox').count(), 0)
          assert.equal(
            await page.getByRole('link', { name: /^修改.*角色$/ }).count(),
            0,
          )
        }
        await screenshot(`${prefix}-closed-${section}`)
      }
      for (const key of ['B_pending_b', 'B_in_progress']) {
        await page.goto(`${base}/sheets/${seed.tasks[key]}`)
        await page.getByText(/專案已結案，查核資料只能查看/).waitFor()
        await page.getByRole('heading', { level: 1 }).waitFor()
        if (key === 'B_in_progress') {
          await page
            .getByRole('button', { name: /查看結果/ })
            .first()
            .waitFor()
        }

        assert.equal(
          await page
            .getByRole('button', {
              name: /^(開始查核|檢查並完成)$|^開始作答|^修改作答/,
            })
            .count(),
          0,
        )
        await screenshot(`${prefix}-closed-field-${key}`)
      }
      await page.goto(`${base}/projects/${projectId}`)
      await page
        .locator('.project-lifecycle')
        .getByRole('button', { name: '封存專案' })
        .waitFor()
      await prepare('封存專案')
      await confirm('封存專案')
      await expectResult('專案已封存。')
      await page.getByText('已封存', { exact: true }).first().waitFor()
      const frozen = await page.request.post(
        `${base}/api/v1/projects/${projectId}/reports`,
        { data: {} },
      )
      assert.equal(frozen.status(), 409)
      assert.equal((await frozen.json()).error.code, 'project.archived')
      assert.equal(
        (
          await page.request.get(`${base}/api/v1/projects/${projectId}`)
        ).status(),
        200,
      )
      await screenshot(`${prefix}-archived`)
      await prepare('恢復專案')
      await page
        .locator('.project-lifecycle')
        .getByRole('button', { name: '恢復專案', exact: true })
        .click()
      await page.getByText('請填寫恢復原因。', { exact: true }).waitFor()
      await screenshot(`${prefix}-restore-reason`)
      await page.getByLabel('恢復原因（必填）').fill('DEMO 補辦報告')
      await confirm('恢復專案')
      await expectResult('專案已恢復為結案。')
      await page.getByText('已結案', { exact: true }).first().waitFor()
      await prepare('恢復專案')
      await page.getByLabel('恢復原因（必填）').fill('DEMO 繼續查核')
      await confirm('恢復專案')
      await expectResult('專案已恢復為進行中。')
      await page.getByText('進行中', { exact: true }).first().waitFor()
      await screenshot(`${prefix}-active`)
    }
  }
  await writeFile(
    path.join(output, 'measurements.json'),
    JSON.stringify(measurements, null, 2),
  )
  console.log(
    `PASS: 4 Chrome 真後端流程、${measurements.length} 張截圖、無橫捲且生命週期按鈕至少 44px`,
  )
  completed = true
} finally {
  // 只在失敗後擷取，不改正常路徑時序，避免診斷本身掩蓋競爭。
  if (!completed) {
    try {
      const current = new URL(page.url())
      const report = {
        url: current.pathname,
        text: await page.locator('body').innerText(),
        resources: await page.evaluate(() =>
          performance.getEntriesByType('resource').map((entry) => {
            const url = new URL(entry.name)
            return {
              url: url.origin + url.pathname,
              kind: entry.initiatorType,
              status: entry.responseStatus ?? null,
              duration: entry.duration,
              transferSize: entry.transferSize,
              decodedBodySize: entry.decodedBodySize,
            }
          }),
        ),
      }
      if (current.pathname.startsWith('/sheets/')) {
        const taskId = current.pathname.split('/').at(-1)
        const endpoint = `${base}/api/v1/field/inspection-tasks/${taskId}`
        const response = await page.request.get(endpoint)
        report.api = { status: response.status(), body: await response.text() }
      }
      await writeFile(
        path.join(output, 'failure.json'),
        JSON.stringify(report, null, 2),
      )
      await page.screenshot({
        path: path.join(output, 'failure.png'),
        fullPage: true,
      })
      for (const file of ['backend.log', 'frontend.log']) {
        await writeFile(
          path.join(output, file),
          await readFile(path.join(work, file)),
        )
      }
      if (report.text.includes('無法載入頁面') && report.api?.status === 200) {
        // 保留原驗收失敗，只以重新載入確認是否為暫時模組載入問題。
        const module = await page.request.get(
          `${base}/src/field/FieldPage.tsx`,
        )
        report.moduleProbeStatus = module.status()
        try {
          await page.reload()
          await page
            .getByText(/專案已結案，查核資料只能查看/)
            .waitFor({ timeout: 5000 })
          report.recovery = { readOnlyAfterReload: true }
        } catch (error) {
          report.recovery = {
            readOnlyAfterReload: false,
            error: String(error),
            text: await page.locator('body').innerText(),
          }
        }
        await writeFile(
          path.join(output, 'failure.json'),
          JSON.stringify(report, null, 2),
        )
      }
    } catch (diagnosticError) {
      console.error('失敗證據擷取未完成：', diagnosticError)
    }
  }
  await browser.close()
}
