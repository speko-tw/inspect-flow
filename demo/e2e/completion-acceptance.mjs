import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'
import { createLedger } from './evidence-checks.mjs'

// 完成驗證（completion-validation）T10 走查：從登入頁開始只靠畫面點擊，
// 走完「逐項次填寫 → 缺項被擋 → 補齊完成 → 內業登記複查 → 完成後更正
// → 內業改標準選「要」重查 → 補查再完成」。讀取 API 只用來回讀證據，
// 沒有任何以 API 寫入或手改網址的步驟。
const base = demoBaseUrl()
const output = path.resolve(
  process.env.COMPLETION_DIR ?? '/private/tmp/if884-completion',
)
const workDir = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-demo'
const fixture =
  process.env.COMPLETION_FIXTURE ?? path.join(workDir, 'demo.jpg')
await mkdir(output, { recursive: true })
// 重用同一個輸出目錄時，舊的結果與失敗證據不得殘留成這次的證據。
for (const stale of ['walkthrough.json', 'blocked.png', 'blocked.txt']) {
  await rm(path.join(output, stale), { force: true })
}
const seeded = JSON.parse(
  await readFile(path.join(workDir, 'seed-result.json'), 'utf8'),
)
const taskId = seeded.tasks.A_completion_walk
// 代登候選名單的期望值取自 seed：DEMO-A 的成員，加上建立專案而自動
// 成為成員的內業帳號；不寫死姓名，seed 改人時走查會跟著對。
const seedData = JSON.parse(
  await readFile(
    path.resolve(import.meta.dirname, '..', 'data', 'seed.json'),
    'utf8',
  ),
)
const accountName = (key) =>
  seedData.accounts.find((account) => account.key === key).name
const projectAMembers = seedData.projects
  .find((project) => project.key === 'A')
  .members.map(([key]) => accountName(key))
const expectedCandidates = [
  ...new Set([...projectAMembers, accountName('office')]),
].sort()
assert.ok(taskId, 'seed-result.json 沒有 A_completion_walk')

/** 在 repo 內執行 git，記錄這次走查對應的 commit。 */
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const EXCLUDE_SHOTS = ':(exclude)demo/screenshots/completion'
function git(args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
}

/** 確認框內的最終確認鈕；底部「檢查並完成」在確認展開期間停用。 */
const confirmFinish = () =>
  page
    .getByRole('group', { name: '確認完成這個任務？' })
    .getByRole('button', { name: '確認完成任務', exact: true })

const TASK = '完成驗證走查任務'
const PROJECT = '示範大樓機電工程'
const ITEM = '排水管坡度與吊架檢查'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({
  viewport: { width: 1280, height: 960 },
  colorScheme: 'light',
})
page.setDefaultTimeout(12000)
const errors = []
const writes = []
const screenshots = []
const findings = []
const ledger = createLedger()
// 已開 issue 追蹤的規格偏差：走查照實記錄，不算全數通過。
// #960、#961 已隨 #979 修好，目前沒有已知偏差；新發現先開 issue 再登記，
// 格式為 { '<finding id>': { ac: 'ACxx', issue: '#n' } }。
const KNOWN_DEVIATIONS = {}
const consoleLog = []
page.on('console', (message) =>
  consoleLog.push(`${message.type()}: ${message.text()}`),
)
page.on('pageerror', (error) => errors.push(error.message))
page.on('response', (response) => {
  const request = response.request()
  if (request.method() !== 'GET' && request.url().includes('/api/v1/')) {
    writes.push({
      method: request.method(),
      status: response.status(),
      path: new URL(request.url()).pathname.replace(/[0-9a-f-]{36}/g, ':id'),
    })
  }
})

/** 儲存桌面、舊行動檢查點與 375×667 雙主題流程畫面。 */
async function snap(name) {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 960 })
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
    await page.screenshot({
      path: path.join(output, `${name}-${width}.png`),
      fullPage: true,
    })
    screenshots.push(`${name}-${width}.png`)
    const dimensions = await page.evaluate(() => ({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
    }))
    if (dimensions.scroll > dimensions.width) {
      findings.push({ id: 'horizontal-overflow', stage: name, ...dimensions })
    }
  }
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value
    }, theme)
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
    const nameWithTheme = `${name}-375-${theme}`
    await page.screenshot({
      path: path.join(output, `${nameWithTheme}.png`),
      fullPage: true,
    })
    screenshots.push(`${nameWithTheme}.png`)
    const dimensions = await page.evaluate(() => ({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
    }))
    if (dimensions.scroll > dimensions.width) {
      findings.push({
        id: 'horizontal-overflow',
        stage: nameWithTheme,
        ...dimensions,
      })
    }
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
  await page.setViewportSize({ width: 1280, height: 960 })
}

async function login(role) {
  const logout = page.getByRole('button', { name: '登出', exact: true })
  const menu = page.locator('button[aria-controls="app-header-personal-menu"]')
  if (await menu.count()) await menu.click()
  if (await logout.count()) await logout.click()
  await page.getByLabel('帳號名稱或 Email').fill(`demo-${role}`)
  await page.getByLabel('密碼', { exact: true }).fill(
    {
      office: 'DemoOffice2026',
      'field-a': 'DemoFieldA2026',
      'field-b': 'DemoFieldB2026',
    }[role],
  )
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL(
    (url) => url.pathname === (role === 'office' ? '/projects' : '/sheets'),
  )
  // 信箱尚未驗證的提示會壓住小螢幕底部的欄位錯誤文字，先關掉。
  const later = page.getByRole('button', { name: '稍後再說', exact: true })
  try {
    await later.waitFor({ timeout: 3000 })
    await later.click()
  } catch {
    // 沒有提示就直接往下。
  }
}

/** 以目前登入的工作階段讀回 API；只做 GET，用來核對畫面背後的資料。 */
async function apiGet(pathname) {
  return page.evaluate(async (target) => {
    const response = await fetch(`/api/v1${target}`, {
      credentials: 'include',
    })
    return { status: response.status, body: await response.json() }
  }, pathname)
}

async function fieldOpenTask() {
  await page.getByRole('link', { name: '我的查驗單', exact: true }).click()
  await page.getByRole('heading', { name: '我的查驗單' }).waitFor()
  await page.getByText(TASK, { exact: true }).click()
  await page.getByRole('heading', { name: '查核結果' }).waitFor()
}

/** 非被指派的專案成員：切到「全部」範圍，從近期已完成清單開任務。 */
async function fieldOpenCompletedTaskAsMember() {
  await page.getByRole('link', { name: '我的查驗單', exact: true }).click()
  await page
    .getByRole('group', { name: '任務範圍' })
    .getByRole('button', { name: '全部', exact: true })
    .click()
  await page.getByRole('button', { name: /近期已完成/ }).click()
  await page
    .locator('#recent-completed-list')
    .locator('a')
    .filter({ hasText: TASK })
    .click()
  await page.getByRole('heading', { name: '查核結果' }).waitFor()
}

/**
 * 導覽的「我的專案」；麵包屑也有同名連結，所以限定在導覽內。
 * 導覽名稱依身分不同：管理者「管理功能」、現場「我的功能」、其他「全站導覽」。
 */
async function openMyProjects() {
  await page
    .getByRole('navigation', { name: /^(全站導覽|管理功能|我的功能)$/ })
    .getByRole('link', { name: '我的專案', exact: true })
    .click()
}

async function officeOpenTask() {
  const sidebar = page.getByRole('link', { name: '查核計畫', exact: true })
  if (!(await sidebar.count())) {
    await openMyProjects()
    const card = page.getByRole('row').filter({ hasText: PROJECT })
    await card.getByRole('link', { name: '開啟專案' }).click()
  }
  await page.getByRole('link', { name: '查核計畫', exact: true }).click()
  await page
    .getByRole('link', { name: new RegExp(`${PROJECT}查核計畫`) })
    .click()
}

async function officeResultsTab() {
  await officeOpenTask()
  await page.getByRole('link', { name: TASK, exact: true }).click()
  await page.getByRole('button', { name: '結果', exact: true }).click()
  await page.getByRole('heading', { name: `${TASK}｜結果` }).waitFor()
}

/** 目前畫面不得出現資料庫 ID、儲存鍵或雜湊（CMV-AC27）。 */
async function assertNoInternalIds(ac, name) {
  const text = await page.locator('body').innerText()
  ledger.ok(
    ac,
    name,
    !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(
      text,
    ) && !/\b[0-9a-f]{64}\b/i.test(text),
    { sample: text.slice(0, 80) },
  )
}

/** 360px 下作答畫面的互動元件觸控目標至少 44×44 CSS px（CMV-AC27）。 */
async function assertTouchTargets(name) {
  await page.setViewportSize({ width: 360, height: 960 })
  const small = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.field-result-area button, .field-result-area input, ' +
          '.field-result-area select, .field-result-area textarea',
      ),
    )
      .filter((element) => element.type !== 'checkbox')
      .map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          label: element.textContent?.trim() || element.id || element.tagName,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
      })
      .filter((box) => box.width < 44 || box.height < 44),
  )
  ledger.equal('AC27', `${name}: touch targets >= 44px at 360px`, small, [])
  await page.setViewportSize({ width: 1280, height: 960 })
}

/** 依明確來源與覆蓋計畫補拍，並驗證每張照片的實際關聯。 */
async function uploadPhoto(caption, plan) {
  const revisionForPhase = { initial: 1, reinspection: 2 }
  assert.ok(
    plan && plan.phase in revisionForPhase,
    `${caption} requires a phase`,
  )
  assert.equal(
    plan.revision,
    revisionForPhase[plan.phase],
    `${caption} phase revision`,
  )
  assert.ok(plan?.sourcePoint, `${caption} requires a source point`)
  assert.ok(Array.isArray(plan.alsoPoints), `${caption} requires alsoPoints`)
  assert.ok(Array.isArray(plan.coverage), `${caption} requires coverage plan`)
  const picker = page.waitForEvent('filechooser')
  const problem = page
    .locator('.field-result-problems li')
    .filter({ hasText: plan.sourcePoint })
  assert.equal(await problem.count(), 1, `${caption} source problem`)
  await problem
    .getByRole('button', { name: '補拍這個檢查項目的照片', exact: true })
    .click()
  await answerHeading(plan.sourcePoint).waitFor()
  await (await picker).setFiles(fixture)
  await page.getByRole('heading', { name: '編修現場照片' }).waitFor()
  await page
    .getByRole('button', { name: '下一步：歸屬與註記', exact: true })
    .click()
  const selected = page.getByRole('checkbox', {
    name: plan.sourcePoint,
  })
  assert.equal(await selected.isChecked(), true)
  for (const label of plan.alsoPoints) {
    const additionallySelected = page.getByRole('checkbox', {
      name: label,
    })
    await additionallySelected.check()
    assert.equal(await additionallySelected.isChecked(), true)
  }
  await page.getByLabel(/照片註記/).fill(caption)
  const uploadResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/inspection-tasks/${taskId}/photos`) &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '上傳這張照片', exact: true }).click()
  assert.equal((await uploadResponse).status(), 201, 'field photo POST status')
  await page
    .locator('.field-result-photos [role="status"]')
    .filter({ hasText: /照片已上傳：檢查項目 \d+，/ })
    .waitFor({ state: 'visible' })
  const [photoRead, evidenceRead] = await Promise.all([
    apiGet(`/field/inspection-tasks/${taskId}/photos`),
    apiGet(`/field/inspection-tasks/${taskId}/evidence`),
  ])
  assert.equal(photoRead.status, 200, 'field photos readback status')
  assert.equal(evidenceRead.status, 200, 'coverage readback status')
  const saved = photoRead.body.items.find((photo) => photo.caption === caption)
  assert.ok(saved, `readback contains ${caption}`)
  assert.equal(
    photoRead.body.items.filter((photo) => photo.caption === caption).length,
    1,
    `${caption} is unique in the active photo readback`,
  )
  const item = evidenceRead.body.items.find(
    (entry) => entry.title === ITEM && entry.item_id === saved.item_id,
  )
  assert.ok(item, `${caption} belongs to ${ITEM}`)
  const points = item.points
  const expectedLabels = [plan.sourcePoint, ...plan.alsoPoints]
  const expectedPoints = expectedLabels.map((label) => {
    const matched = points.find((entry) => entry.title === label)
    assert.ok(matched, `${caption} coverage contains point ${label}`)
    return matched
  })
  assert.deepEqual(
    [...new Set(expectedPoints.map((entry) => entry.id))].sort(),
    expectedPoints.map((entry) => entry.id).sort(),
    `${caption} does not repeat a target point`,
  )
  assert.deepEqual(
    [...saved.point_ids].sort(),
    expectedPoints.map((entry) => entry.id).sort(),
    `${caption} point association`,
  )
  for (const expected of plan.coverage) {
    const entry = points.find((point) => point.title === expected.point)
    assert.ok(entry, `${caption} coverage contains point ${expected.point}`)
    const associatedCount = photoRead.body.items.filter(
      (photo) =>
        photo.item_id === saved.item_id &&
        !photo.is_overview &&
        photo.point_ids.includes(entry.id),
    ).length
    assert.equal(
      entry.photo_count,
      associatedCount,
      `${caption} coverage count matches readback for ${entry.title}`,
    )
    assert.equal(entry.photo_count, expected.photoCount)
    assert.equal(entry.min_count, expected.minCount)
    assert.equal(associatedCount, expected.photoCount)
  }
  await answerHeading(plan.sourcePoint).waitFor()
  await page
    .getByRole('button', { name: '儲存並回完成前檢查', exact: true })
    .click()
  await page.getByRole('heading', { name: '完成前檢查' }).waitFor()
}

/** 作答畫面的項次標題；照片區也有同名標題，必須限定在結果區。 */
function answerHeading(title) {
  return page.locator('.field-result-heading h2', { hasText: title })
}

/** 作答與更正區的實測欄位；限定在結果區，避免誤中照片區的同名按鈕。 */
function measure(label) {
  return page
    .locator('.field-result-fieldset, .field-result-detail')
    .getByLabel(label)
}

/** 等待作答頁返回項次結果清單。 */
async function answerList() {
  await page.getByRole('heading', { name: '查核結果' }).waitFor()
}

/** 最後一個項次儲存後直接進入完成前檢查。 */
async function completionCheck() {
  await page.getByRole('heading', { name: '完成前檢查' }).waitFor()
}

async function backToList() {
  await page.getByRole('button', { name: '返回檢查項目清單' }).click()
  await answerList()
}

try {
  await page.goto(base)

  // ── 1. 現場：逐項次填寫（CMV-AC27）──────────────────────────────
  await login('field-a')
  await fieldOpenTask()
  await page.getByText('0／2 項已填').waitFor()
  await snap('01-field-results-empty')
  await assertNoInternalIds('AC27', 'task detail shows no ids or hashes')

  await page
    .getByRole('button', {
      name: /^開始作答，檢查項目 1：排水橫管坡度$/,
    })
    .click()
  await answerHeading('排水橫管坡度').waitFor()
  const initial = await page
    .locator('.field-result-options button')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-pressed')),
    )
  ledger.equal('AC27', 'no outcome is preselected', initial, [
    'false',
    'false',
    'false',
  ])
  await snap('02-field-answer-initial')

  // 欄位只在對應結果下出現。
  await page.getByRole('button', { name: '不適用', exact: true }).click()
  ledger.equal(
    'AC27',
    'NA reason appears only for NA; severity hidden',
    [
      await page.getByLabel(/不適用原因/).count(),
      await page.getByRole('group', { name: /嚴重度/ }).count(),
    ],
    [1, 0],
  )
  await page.getByRole('button', { name: '符合', exact: true }).click()
  ledger.equal(
    'AC27',
    'PASS shows no severity, comment or NA reason',
    [
      await page.getByLabel(/不適用原因/).count(),
      await page.getByRole('group', { name: /嚴重度/ }).count(),
      await page.getByLabel(/^註解/).count(),
    ],
    [0, 0, 0],
  )
  await page.getByRole('button', { name: '不符合', exact: true }).click()
  ledger.equal(
    'AC27',
    'severity and comment appear only for FAIL',
    [
      await page.getByRole('group', { name: /嚴重度/ }).count(),
      await page.getByLabel(/^註解/).count(),
    ],
    [1, 1],
  )
  await assertTouchTargets('answer screen')

  // 故意漏填：欄位旁顯示錯誤並聚焦第一個錯誤欄位。
  const priorViewport = page.viewportSize()
  assert.ok(priorViewport, 'the completion viewport is available')
  await page.setViewportSize({ width: 375, height: 667 })
  await page
    .getByRole('button', { name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/ })
    .click()
  const measurementErrors = page.getByText('請填寫實測值。', { exact: true })
  await measurementErrors.first().waitFor()
  assert.equal(
    await measurementErrors.count(),
    2,
    'both numeric fields are required',
  )
  await page.getByText('請選擇嚴重度。', { exact: true }).waitFor()
  await page.getByText('請填寫不符合說明。', { exact: true }).waitFor()
  const errorAndActionBounds = await page.evaluate(() => {
    const fieldError = document.querySelector(
      '.field-result-area small[id="/measurements/0/value-error"]',
    )
    const actions = document.querySelector(
      '.field-result-actions:not([hidden])',
    )
    if (!fieldError || !actions) return null
    const errorRect = fieldError.getBoundingClientRect()
    const actionsRect = actions.getBoundingClientRect()
    return {
      errorTop: errorRect.top,
      errorBottom: errorRect.bottom,
      errorHeight: errorRect.height,
      actionsTop: actionsRect.top,
      viewportHeight: window.innerHeight,
    }
  })
  assert.ok(errorAndActionBounds, 'mobile error and fixed actions are visible')
  assert.ok(
    errorAndActionBounds.errorTop >= 0 &&
      errorAndActionBounds.errorHeight > 0 &&
      errorAndActionBounds.actionsTop > 0 &&
      errorAndActionBounds.actionsTop < errorAndActionBounds.viewportHeight,
    'the error and fixed actions are both inside the mobile viewport',
  )
  assert.ok(
    errorAndActionBounds.errorBottom < errorAndActionBounds.actionsTop,
    'mobile field error is above the fixed action bar',
  )
  const focus = await page.evaluate(() => ({
    focused: document.activeElement?.getAttribute('data-error-path'),
    firstInvalid: document
      .querySelector('[aria-invalid="true"]')
      ?.getAttribute('data-error-path'),
  }))
  ledger.ok(
    'AC27',
    'an invalid field is focused',
    Boolean(focus.focused),
    focus,
  )
  if (focus.focused !== focus.firstInvalid) {
    // 規格要求聚焦「第一個」錯誤；實際聚焦的不是畫面上第一個錯誤欄位。
    findings.push({
      id: 'focus-not-first-invalid-field',
      ac: 'AC27',
      detail: `focused ${focus.focused}, first invalid ${focus.firstInvalid}`,
    })
  }
  await page.setViewportSize(priorViewport)
  const errorsBesideFields = await page
    .locator('[aria-invalid="true"]')
    .count()
  ledger.ok('AC27', 'invalid fields are marked', errorsBesideFields >= 3, {
    errorsBesideFields,
  })
  await snap('03-field-answer-errors')

  await measure(/管線編號/).fill('DEMO-P01')
  await measure(/實測坡度/).fill('0.5')
  await page.getByRole('button', { name: '一般', exact: true }).click()
  await page.getByLabel(/^註解/).fill('DEMO 坡度偏小，需調整固定件。')
  await page
    .getByRole('button', { name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/ })
    .click()
  await answerHeading('支撐吊架間距').waitFor()

  // 檢查項目 2 已選結果但未儲存，直接返回清單 → 提示先儲存。
  await page.getByRole('button', { name: '符合', exact: true }).click()
  await page.getByRole('button', { name: '返回檢查項目清單' }).click()
  await page.getByText(/本項有未儲存的修改/).waitFor()
  ledger.ok('AC27', 'unsaved answer blocks leaving the answer screen', true)
  await measure(/吊架間距/).fill('1.55')
  await page
    .getByRole('button', { name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/ })
    .click()
  await completionCheck()
  await backToList()
  await page.getByText('2／2 項已填').waitFor()
  await snap('04-field-all-answered')
  // 離開再回來：已儲存的作答仍在伺服器上。
  await fieldOpenTask()
  await page.getByText('2／2 項已填').waitFor()

  // ── 2. 缺項被擋：照片不足（CMV-AC28）───────────────────────
  await page.getByRole('button', { name: /檢查並完成/ }).click()
  await page.getByRole('heading', { name: '完成前檢查' }).waitFor()
  await page.getByText(/還有 \d+ 個問題未完成/).waitFor()
  ledger.equal(
    'AC28',
    'blocked check lists photo shortage and hides confirm',
    [
      (await page.getByText(/還差 \d+ 張照片/).count()) >= 1,
      await page
        .getByRole('button', { name: '檢查並完成', exact: true })
        .isDisabled(),
    ],
    [true, true],
  )
  await snap('05-field-check-blocked-photos')

  // ── 3. 補齊：上傳照片，再檢查完成 ───────────────────────────────
  await uploadPhoto('DEMO-走查-1', {
    phase: 'initial',
    revision: 1,
    sourcePoint: '排水橫管坡度',
    alsoPoints: ['支撐吊架間距'],
    coverage: [
      { point: '排水橫管坡度', photoCount: 1, minCount: 1 },
      { point: '支撐吊架間距', photoCount: 1, minCount: 2 },
    ],
  })
  await uploadPhoto('DEMO-走查-2', {
    phase: 'initial',
    revision: 1,
    sourcePoint: '支撐吊架間距',
    alsoPoints: [],
    coverage: [
      { point: '排水橫管坡度', photoCount: 1, minCount: 1 },
      { point: '支撐吊架間距', photoCount: 2, minCount: 2 },
    ],
  })
  await page.getByRole('heading', { name: '完成前檢查' }).waitFor()
  await page
    .getByRole('status')
    .filter({ hasText: /都齊了/ })
    .waitFor({ state: 'visible' })
  await page.getByText(/不符合\s*1\s*項/).waitFor()
  ledger.ok('AC28', 'server pre-check ready with fail_count 1', true)
  await snap('06-field-check-ready')
  await page.getByRole('button', { name: '檢查並完成', exact: true }).click()
  await page.getByText('確認完成這個任務？').waitFor()
  await page.getByText(/完成後不能重開/).waitFor()
  await page.getByText(/完成後會標示/).waitFor()
  await snap('07-field-complete-confirm')
  await confirmFinish().click()
  await page.getByText('任務已完成。').waitFor()
  await snap('08-field-completed')

  // 完成後唯讀、回讀與更正（CMV-AC28、AC31、AC29、AC13）。
  // 先等唯讀畫面出現（有「查看結果」、沒有作答入口）再計數，避免空過。
  await page
    .getByRole('button', { name: /^查看結果，檢查項目 \d+：/ })
    .first()
    .waitFor()
  await page.getByText('有缺失', { exact: true }).first().waitFor()
  ledger.equal(
    'AC28',
    'completed field view is read-only with defect badge',
    [
      await page
        .getByRole('button', {
          name: /^(開始作答|修改作答)，檢查項目 \d+：/,
        })
        .count(),
      (await page.getByText('有缺失', { exact: true }).count()) >= 1,
    ],
    [0, true],
  )
  const read = await apiGet(`/field/inspection-tasks/${taskId}/results`)
  const readPoints = read.body.items.flatMap((item) => item.points)
  ledger.equal(
    'AC31',
    'field results read back through the real API',
    readPoints.map((point) => [
      point.result.outcome,
      point.result.severity,
      point.result.measurements.map((measurement) => measurement.value),
    ]),
    [
      ['FAIL', 'MODERATE', ['DEMO-P01', '0.5']],
      ['PASS', null, ['1.55']],
    ],
  )

  // 現場更正（CMV-AC29）：與填寫入口分開，結果與嚴重度不可改。
  await page
    .getByRole('button', {
      name: /^查看結果，檢查項目 1：排水橫管坡度$/,
    })
    .click()
  await page.getByText('更正會留下紀錄，且不會重新查核。').waitFor()
  await page.getByRole('button', { name: '更正這一項' }).click()
  // 更正表單（儲存按鈕與實測欄位）出現後才能斷言「沒有改判定入口」。
  await page.getByRole('button', { name: '儲存更正' }).waitFor()
  await measure(/^實測坡度/).waitFor()
  ledger.equal(
    'AC29',
    'correction form cannot change outcome or severity',
    [
      await page.locator('.field-result-options button').count(),
      await page.getByRole('group', { name: /嚴重度/ }).count(),
    ],
    [0, 0],
  )
  await measure(/^實測坡度/).fill('0.6')
  await page.getByLabel(/^註解/).fill('DEMO 更正：複測坡度 0.6%。')
  await page.getByRole('button', { name: '儲存更正' }).click()
  // 數字實測值更正未填原因：錯誤出現在原因欄旁，資料不變。
  await page.locator('[id="/reason-error"]').waitFor()
  ledger.equal(
    'AC29',
    'numeric correction without reason is rejected beside the field',
    await page
      .locator('[data-error-path="/reason"]')
      .getAttribute('aria-invalid'),
    'true',
  )
  await snap('09-field-correction-reason-required')
  await page.getByLabel(/更正原因/).fill('DEMO 複測後修正。')
  await page.getByRole('button', { name: '儲存更正' }).click()
  await page.getByText('已儲存更正。').waitFor()
  await page.getByText(/實測坡度：0\.6/).waitFor()
  ledger.ok('AC29', 'saved correction shows the latest content', true)
  await snap('10-field-corrected')

  // 任務清單的「有缺失」標示（CMV-AC33）。
  await page.getByRole('button', { name: '返回查核結果' }).click()
  await page.getByRole('link', { name: '返回任務' }).click()
  await page.getByRole('heading', { name: '我的查驗單' }).waitFor()
  // 完成後回到清單：記錄是否仍把已完成任務留在「進行中」清單（舊快取）。
  const staleActive = await page
    .locator('main a:has(> h3.card-name)')
    .filter({ hasText: TASK })
    .filter({ hasText: '進行中' })
    .count()
  if (staleActive) {
    findings.push({
      id: 'stale-active-list-after-complete',
      ac: 'AC33',
      detail: '完成後回清單，已完成任務仍以「進行中」留在我的任務清單',
    })
  }
  await page.reload()
  await page.getByRole('heading', { name: '我的查驗單' }).waitFor()
  // 正向對照：重新載入後清單仍有任務卡片（其他進行中任務），下面的
  // 「0」才不會是清單還沒載入或整頁空白造成的空過。
  await page
    .locator('main a:has(> h3.card-name)')
    .first()
    .waitFor({ state: 'visible' })
  ledger.ok(
    'AC33',
    'after reload the task list still renders task cards',
    (await page.locator('main a:has(> h3.card-name)').count()) > 0,
  )
  ledger.equal(
    'AC33',
    'after reload the completed task leaves the active list',
    await page
      .locator('main a:has(> h3.card-name)')
      .filter({ hasText: TASK })
      .filter({ hasText: '進行中' })
      .count(),
    0,
  )
  await page.getByRole('button', { name: /近期已完成/ }).click()
  const listCard = page
    .locator('#recent-completed-list')
    .locator('a')
    .filter({ hasText: TASK })
  await listCard.waitFor()
  ledger.ok(
    'AC33',
    'field recent-completed list shows the defect badge',
    (await listCard.filter({ hasText: '有缺失' }).count()) === 1,
  )
  await snap('11-field-list-has-defects')

  // ── 4. 內業：登記複查與更正（CMV-AC33、AC11、AC30、AC19、AC17、AC13）─────────
  await login('office')
  await officeResultsTab()
  await page.getByText('不符合 1 項，已改善 0／1').first().waitFor()
  ledger.ok(
    'AC33',
    'office results page shows the same defect badge',
    (await page.getByText('有缺失', { exact: true }).count()) >= 1,
  )
  const firstDone = await apiGet(`/inspection-tasks/${taskId}`)
  ledger.equal(
    'AC11',
    'first completion: has_defects true, defect_count 1, improved_count 0',
    [
      firstDone.body.status,
      firstDone.body.has_defects,
      firstDone.body.defect_count,
      firstDone.body.improved_count,
    ],
    ['COMPLETED', true, 1, 0],
  )
  await page.getByLabel('結果篩選').selectOption('issues')
  await page.getByText('不符合 1 項，已改善 0 項').waitFor()
  await snap('12-office-results-issues')
  await page.getByLabel('結果篩選').selectOption('all')
  await page.getByRole('button', { name: /檢查項目 1：排水橫管坡度/ }).click()
  ledger.equal(
    'AC30',
    'follow-up and correction are separate entries',
    [
      await page.getByRole('button', { name: '登記改善複查' }).count(),
      await page.getByRole('button', { name: '更正結果' }).count(),
    ],
    [1, 1],
  )
  await snap('13-office-result-detail')

  await page.getByRole('button', { name: '登記改善複查' }).click()
  await page.getByLabel('複查結果（必填）').selectOption('IMPROVED')
  await page.getByLabel('說明（必填）').fill('DEMO 已更換固定件並複測。')
  await page.getByRole('button', { name: '儲存複查' }).click()
  await page.getByText('已改善必須附至少一張改善照片。').waitFor()
  const photoField = await page.evaluate(() => {
    const input = document.querySelector('#follow-photos')
    const describedBy = input?.getAttribute('aria-describedby')
    return {
      invalid: input?.getAttribute('aria-invalid'),
      message: describedBy
        ? document.getElementById(describedBy)?.textContent
        : null,
      focused: document.activeElement === input,
    }
  })
  ledger.ok(
    'AC30',
    'IMPROVED without photo is rejected beside the photo field',
    photoField.invalid === 'true',
    photoField,
  )
  await snap('14-office-follow-up-photo-required')
  await page.getByLabel(/改善照片/).setInputFiles(fixture)
  await page.getByRole('button', { name: '儲存複查' }).click()
  await page.getByText('已儲存複查。').waitFor()
  await page.getByText('不符合 1 項，已改善 1／1').first().waitFor()
  ledger.ok('AC19', 'improved count shows 已改善 1／1', true)
  await snap('15-office-improved')
  const followUps = await apiGet(
    `/inspection-tasks/${taskId}/results/${readPoints[0].point_id}/follow-ups`,
  )
  ledger.equal(
    'AC17',
    'follow-up history keeps the registered entry with a photo',
    followUps.body.items.map((entry) => [entry.outcome, entry.photos.length]),
    [['IMPROVED', 1]],
  )

  // 內業更正（非原檢查人）；儲存後仍停在同一項次詳情。
  await page.getByRole('button', { name: '更正結果' }).click()
  await page.getByRole('heading', { name: '更正結果' }).waitFor()
  await page.getByLabel('註解').fill('DEMO 內業更正：補充施工位置。')
  // #1009 T31：所有更正都必填原因。
  await page.getByLabel(/更正原因/).fill('DEMO 內業補充施工位置。')
  await page.getByRole('button', { name: '儲存更正' }).click()
  await page.getByText('已儲存更正。').waitFor()
  await page.locator('summary', { hasText: '更正紀錄' }).click()
  await page.getByText('是否為原檢查人：否').first().waitFor()
  await page.getByText('是否為原檢查人：是').first().waitFor()
  const corrections = await apiGet(`/inspection-tasks/${taskId}/corrections`)
  ledger.equal(
    'AC13',
    'field correction is flagged original inspector, office is not',
    corrections.body.items
      .map((entry) => [
        entry.corrected_by.name_zh,
        entry.is_original_inspector,
      ])
      .sort(),
    [
      ['吳怡君', true],
      ['林承安', false],
    ],
  )
  await snap('16-office-corrected')

  // 計畫頁的任務列同樣標示「有缺失」與改善計數（CMV-AC33、AC19）。
  await officeOpenTask()
  const planRow = page.locator('li, tr, article').filter({ hasText: TASK })
  await planRow.first().waitFor()
  const planText = (await planRow.last().innerText()).replace(/\s+/g, ' ')
  ledger.ok(
    'AC33',
    'plan page task row shows defect badge and improved count',
    planText.includes('有缺失') && /已改善\s*1／1/.test(planText),
    { planText },
  )
  await snap('16b-office-plan-has-defects')

  // ── 5. 內業改標準選「要」重查（CMV-AC21）───────────────────
  await openMyProjects()
  const card = page.getByRole('row').filter({ hasText: PROJECT })
  await card.getByRole('link', { name: '開啟專案' }).click()
  await page.getByRole('link', { name: '檢查表', exact: true }).click()
  await page
    .getByRole('link', { name: `修改「${ITEM}」`, exact: true })
    .click()
  await page
    .getByLabel('項目說明', { exact: true })
    .fill('DEMO 標準變更：依更新後規範重新量測坡度與吊架間距。')
  await page.getByRole('button', { name: '儲存變更', exact: true }).click()
  await page
    .getByRole('radio', { name: '要，用新標準重新查核', exact: true })
    .check()
  await page
    .getByText(/舊結果與照片會保留可查/)
    .first()
    .waitFor()
  await snap('17-office-standard-change-confirm')
  await page.getByRole('button', { name: '確認儲存', exact: true }).click()
  await page.getByRole('heading', { name: '修改結果', exact: true }).waitFor()
  await snap('17b-office-standard-changed')
  // 回到專案清單再進任務，不手改網址。
  await openMyProjects()
  await page.waitForURL((url) => url.pathname === '/projects')
  await page.getByRole('heading', { name: '我的專案' }).waitFor()
  await page.waitForLoadState('networkidle')

  await officeResultsTab()
  await page.getByText(/待填／待補查 2 項/).waitFor()
  await page.getByText('作廢的舊結果（已作廢）').first().click()
  await page
    .getByText(/標準變更作廢/)
    .first()
    .waitFor()
  ledger.ok('AC21', 'old results are voided and kept for office', true)
  const afterChange = await apiGet(`/inspection-tasks/${taskId}`)
  ledger.equal(
    'AC21',
    'task returns to IN_PROGRESS after a re-inspect standard change',
    afterChange.body.status,
    'IN_PROGRESS',
  )
  const voided = await apiGet(`/inspection-tasks/${taskId}/voided-results`)
  ledger.ok(
    'AC21',
    'voided results retained (including the improved follow-up target)',
    voided.body.items.length === 2,
    { count: voided.body.items.length },
  )
  const followAfter = await apiGet(
    `/inspection-tasks/${taskId}/results/${readPoints[0].point_id}/follow-ups`,
  )
  ledger.equal(
    'AC21',
    'follow-up history is retained after voiding',
    followAfter.body.items.length,
    1,
  )
  await snap('18-office-needs-reinspection')

  // ── 6. 現場補查再完成（CMV-AC21）──────────────────────────
  await login('field-a')
  await fieldOpenTask()
  await page.getByText('0／2 項已填').waitFor()
  await snap('19-field-reinspection-needed')
  await page.getByRole('button', { name: /檢查並完成/ }).click()
  await page.getByText(/還有 \d+ 個問題未完成/).waitFor()
  ledger.equal(
    'AC21',
    'completion is blocked until the changed item is answered again',
    await page
      .getByRole('button', { name: '檢查並完成', exact: true })
      .isDisabled(),
    true,
  )
  await page.getByRole('button', { name: '填寫這個檢查項目' }).first().click()
  await answerHeading('排水橫管坡度').waitFor()
  await measure(/管線編號/).fill('DEMO-P01')
  await measure(/實測坡度/).fill('1.5')
  await page.getByRole('button', { name: '符合', exact: true }).click()
  await page
    .getByRole('button', { name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/ })
    .click()
  await page.getByRole('heading', { name: '完成前檢查' }).waitFor()
  await page.getByRole('button', { name: '填寫這個檢查項目' }).click()
  await answerHeading('支撐吊架間距').waitFor()
  await measure(/吊架間距/).fill('1.5')
  await page.getByRole('button', { name: '符合', exact: true }).click()
  await page
    .getByRole('button', { name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/ })
    .click()
  await completionCheck()
  await uploadPhoto('DEMO-補查-1', {
    phase: 'reinspection',
    revision: 2,
    sourcePoint: '排水橫管坡度',
    alsoPoints: ['支撐吊架間距'],
    coverage: [
      { point: '排水橫管坡度', photoCount: 1, minCount: 1 },
      { point: '支撐吊架間距', photoCount: 1, minCount: 2 },
    ],
  })
  await uploadPhoto('DEMO-補查-2', {
    phase: 'reinspection',
    revision: 2,
    sourcePoint: '支撐吊架間距',
    alsoPoints: [],
    coverage: [
      { point: '排水橫管坡度', photoCount: 1, minCount: 1 },
      { point: '支撐吊架間距', photoCount: 2, minCount: 2 },
    ],
  })
  await page
    .getByRole('status')
    .filter({ hasText: /都齊了/ })
    .waitFor({ state: 'visible' })
  await snap('20-field-recheck-ready')

  // 代登（CMV-R22、AC36）：吳怡君替專案成員陳柏勳登錄補查結果。
  // 候選名單只含同專案有效成員的鍵與姓名；未選人、選外部人員未填姓名
  // 都在欄位旁被擋，最後選專案成員完成。
  const candidates = await apiGet(
    `/inspection-tasks/${taskId}/inspector-candidates`,
  )
  ledger.equal(
    'AC36',
    'candidates are exactly the project members, with key and name only',
    [
      candidates.body.items.map((row) => row.name).sort(),
      candidates.body.items.map((row) => Object.keys(row).sort().join()),
    ],
    [
      expectedCandidates,
      expectedCandidates.map(() => 'name,project_member_id'),
    ],
  )
  await page.getByLabel(/我替別人登錄/).check()
  await page.getByLabel(/^實際檢查人/).waitFor()
  await page
    .getByLabel(/^實際檢查人/)
    .locator('option', { hasText: '陳柏勳' })
    .waitFor({ state: 'attached' })
  await page.getByRole('button', { name: '檢查並完成', exact: true }).click()
  await page
    .locator('[id="/actual_inspector_project_member_id-error"]')
    .waitFor()
  ledger.equal(
    'AC36',
    'proxy without an actual inspector is rejected beside the field',
    [
      await page.locator('#actual-inspector').getAttribute('aria-invalid'),
      await page.getByText('確認完成這個任務？').count(),
    ],
    ['true', 0],
  )
  await snap('20b-field-proxy-inspector-required')
  await page.getByLabel(/^實際檢查人/).selectOption({ label: '外部人員' })
  await page.getByLabel(/^外部人員姓名/).waitFor()
  await page.getByRole('button', { name: '檢查並完成', exact: true }).click()
  await page.locator('[id="/actual_inspector-error"]').waitFor()
  ledger.equal(
    'AC36',
    'external inspector without a name is rejected beside the field',
    [
      await page
        .locator('#actual-inspector-name')
        .getAttribute('aria-invalid'),
      await page.getByText('確認完成這個任務？').count(),
    ],
    ['true', 0],
  )
  await snap('20c-field-proxy-external-name-required')
  await page.getByLabel(/^實際檢查人/).selectOption({ label: '陳柏勳' })
  ledger.equal(
    'AC36',
    'choosing a project member hides the external name field',
    await page.getByLabel(/^外部人員姓名/).count(),
    0,
  )
  await snap('20d-field-proxy-member-selected')
  await page.getByRole('button', { name: '檢查並完成', exact: true }).click()
  await page.getByText('確認完成這個任務？').waitFor()
  // 「已完成」與唯讀畫面由樂觀更新立即出現，has_defects 要等詳情回讀；
  // 先掛上回讀的等待，再按確認，回讀回來才斷言沒有「有缺失」。
  const detailPath = `/api/v1/field/inspection-tasks/${taskId}`
  const detailReloaded = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === detailPath,
  )
  await confirmFinish().click()
  await detailReloaded
  await page.getByText('任務已完成。').waitFor()
  // 先等唯讀畫面與「已完成」標示出現，再斷言沒有「有缺失」。
  await page
    .getByRole('button', { name: /^查看結果，檢查項目 \d+：/ })
    .first()
    .waitFor()
  await page.getByText('已完成', { exact: true }).first().waitFor()
  ledger.equal(
    'AC21',
    'after re-inspection the task completes without a defect badge',
    await page.getByText('有缺失', { exact: true }).count(),
    0,
  )
  await snap('21-field-recompleted')

  // 代登完成後，吳怡君不再是原檢查人（原檢查人是陳柏勳）：她更正
  // 補查結果會被標示「否」（CMV-AC36、R22、R11；現場看不到更正紀錄，
  // 由內業端讀回確認）。
  await page
    .getByRole('button', {
      name: /^查看結果，檢查項目 1：排水橫管坡度$/,
    })
    .click()
  await page.getByRole('button', { name: '更正這一項' }).click()
  await page.getByRole('button', { name: '儲存更正' }).waitFor()
  await measure(/^實測坡度/).fill('1.6')
  await page.getByLabel(/更正原因/).fill('DEMO 代登後由吳怡君複測更正。')
  await page.getByRole('button', { name: '儲存更正' }).click()
  await page.getByText('已儲存更正。').waitFor()
  await page.getByText(/實測坡度：1\.6/).waitFor()
  await snap('21b-field-proxy-corrected')

  // 原檢查人（代登時選的專案成員陳柏勳）本人登入更正同一筆結果，
  // 內業端讀回要標示「是原檢查人」（CMV-AC36、AC13）。
  await login('field-b')
  await fieldOpenCompletedTaskAsMember()
  await page
    .getByRole('button', {
      name: /^查看結果，檢查項目 1：排水橫管坡度$/,
    })
    .click()
  await page.getByRole('button', { name: '更正這一項' }).click()
  await page.getByRole('button', { name: '儲存更正' }).waitFor()
  await measure(/^實測坡度/).fill('1.7')
  await page.getByLabel(/更正原因/).fill('DEMO 原檢查人陳柏勳複測更正。')
  await page.getByRole('button', { name: '儲存更正' }).click()
  await page.getByText('已儲存更正。').waitFor()
  await page.getByText(/實測坡度：1\.7/).waitFor()
  await snap('21c-field-member-corrected')

  await login('office')
  await officeResultsTab()
  await page.getByText('作廢的舊結果（已作廢）').first().waitFor()
  await page.getByText('已完成', { exact: true }).first().waitFor()
  ledger.equal(
    'AC21',
    'office sees no red defect badge when active fails are zero',
    await page.getByText('有缺失', { exact: true }).count(),
    0,
  )
  await snap('22-office-recompleted')
  const proxyCorrections = await apiGet(
    `/inspection-tasks/${taskId}/corrections`,
  )
  ledger.equal(
    'AC36',
    'after a proxy completion the chosen member is the original ' +
      'inspector and the member who typed it is not',
    proxyCorrections.body.items
      .map((entry) => [
        entry.corrected_by.name_zh,
        entry.is_original_inspector,
      ])
      .sort(),
    [
      ['吳怡君', false],
      ['吳怡君', true],
      ['林承安', false],
      ['陳柏勳', true],
    ],
  )
  const finalTask = await apiGet(`/inspection-tasks/${taskId}`)
  ledger.equal(
    'AC21',
    'task is COMPLETED again with no active defects after re-inspection',
    [
      finalTask.body.status,
      finalTask.body.has_defects,
      finalTask.body.defect_count,
    ],
    ['COMPLETED', false, 0],
  )

  assert.deepEqual(errors, [])
  assert.deepEqual(
    findings.filter((entry) => entry.id === 'horizontal-overflow'),
    [],
  )
  const deviations = findings
    .filter((entry) => KNOWN_DEVIATIONS[entry.id])
    .map((entry) => ({ ...KNOWN_DEVIATIONS[entry.id], finding: entry.id }))
  const untracked = findings.filter((entry) => !KNOWN_DEVIATIONS[entry.id])
  // 未登記的發現不能默默放行：必須先開 issue 並登記進 KNOWN_DEVIATIONS。
  assert.deepEqual(untracked, [], 'untracked findings')
  const result = deviations.length
    ? `PASS（含已知偏差 ${deviations.length} 項）`
    : 'PASS'
  await writeFile(
    path.join(output, 'walkthrough.json'),
    JSON.stringify(
      {
        result,
        // 這份結果只代表「這個 commit、這一天」的一次走查；已知偏差
        // 修好後要重跑更新。dirty 排除截圖目錄本身。
        run: {
          commit: git(['rev-parse', 'HEAD']),
          dirty:
            git(['status', '--porcelain', '--', '.', EXCLUDE_SHOTS]) !== '',
          date: new Date().toISOString(),
        },
        knownDeviations: deviations,
        untrackedFindings: untracked,
        screenshots,
        findings,
        acChecks: ledger.rows,
        writes,
        errors,
        navigation:
          'login then UI clicks only (one reload to verify the task-list ' +
          'cache); API GET used for read-back; no API writes outside the UI',
      },
      null,
      2,
    ),
  )
  console.log(
    `${result}: completion walkthrough ` +
      `(${ledger.rows.length} checks, ${untracked.length} untracked findings)`,
  )
} catch (error) {
  await page.screenshot({
    path: path.join(output, 'blocked.png'),
    fullPage: true,
  })
  await writeFile(
    path.join(output, 'blocked.txt'),
    [
      error.stack,
      `URL ${page.url()}`,
      consoleLog.slice(-20).join('\n'),
      await page.locator('body').innerText(),
    ].join('\n\n'),
  )
  throw error
} finally {
  await browser.close()
}
