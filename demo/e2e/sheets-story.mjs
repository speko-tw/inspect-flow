// 查驗單全流程走查（v0.8.0）：真後端、只靠畫面點擊（不改網址），四種身分。
//
// 故事：經理開單（單張、一次多張、貼上 Excel）→ 現場填寫（暫存、照片、不符合）
// → 完成並產生缺失 → 工程師處理缺失 → 概況數字 → 改派、更正基本資料、作廢、
// 恢復 → 結案後全部唯讀；查閱人員只能看。
//
// 每一步都記錄通過與否與失敗的請求；環境變數：
//   DEMO_BASE_URL、DEMO_WORK_DIR（要有 seed-result.json）、STORY_WIDTH（預設 1440）
//   STORY_DIR（截圖與 steps JSON 輸出位置，預設 DEMO_WORK_DIR/story）
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'
import { ready, capture } from './walkthrough-ready.mjs'

const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
assert.ok(work, '請設定 DEMO_WORK_DIR')
const width = Number(process.env.STORY_WIDTH ?? 1440)
const out = process.env.STORY_DIR ?? path.join(work, 'story')
await mkdir(out, { recursive: true })
const tag = String(width)
// 名稱帶寬度與時間，同一份資料重跑不會撞名。
const stamp = `${tag}-${Date.now().toString(36).slice(-4)}`

const PEOPLE = {
  manager: ['demo-office', 'DemoOffice2026'],
  engineer: ['demo-field-b', 'DemoFieldB2026'],
  inspector: ['demo-field-a', 'DemoFieldA2026'],
  viewer: ['demo-consultant', 'DemoConsultant2026'],
  inspectorB: ['demo-field-a', 'DemoFieldA2026'],
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const steps = []
const visualChecks = []
let shotCount = 0
const sessions = {}

/** 登入一個身分；同一身分重複呼叫會換新的乾淨 context。 */
async function session(who) {
  if (sessions[who]) await sessions[who].context.close()
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 812 : 900 },
    reducedMotion: 'reduce',
    isMobile: width < 600,
    hasTouch: width < 600,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.bad = []
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  page.on('response', (res) => {
    const url = new URL(res.url())
    if (!url.pathname.startsWith('/api/') || res.status() < 400) return
    if (/\/auth\/me$/.test(url.pathname) && res.status() === 401) return
    page.bad.push(`${res.request().method()} ${res.status()} ${url.pathname}`)
  })
  const [user, password] = PEOPLE[who]
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(user)
  await page.getByLabel('密碼', { exact: true }).fill(password)
  const passwordInput = page.getByLabel('密碼', { exact: true })
  assert.equal(
    await passwordInput.getAttribute('type'),
    'password',
    '登入密碼欄位必須使用 password 型別',
  )
  const visibleLoginText = await page.locator('body').innerText()
  assert.ok(
    !visibleLoginText.includes(password),
    '登入畫面的可見文字不得包含輸入的密碼',
  )
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.getByLabel('帳號名稱或 Email').waitFor({ state: 'detached' })
  sessions[who] = { context, page }
  return page
}

/** 等這次異動後的明細讀回，避免成功提示先出現而仍拍到舊內容。 */
async function changeSheet(page, click) {
  const id = new URL(page.url()).pathname.split('/').at(-1)
  const detailPath = `/api/v1/inspection-tasks/${id}`
  let written = false
  const [write, read] = await Promise.all([
    page.waitForResponse((response) => {
      const matches = new URL(response.url()).pathname.startsWith(detailPath)
      if (matches && response.request().method() !== 'GET') {
        written = true
        return true
      }
      return false
    }),
    page.waitForResponse(
      (response) =>
        written &&
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === detailPath,
    ),
    click(),
  ])
  assert.ok(write.ok(), `異動回應 ${write.status()}`)
  assert.equal(read.status(), 200, '異動後必須成功讀回明細')
  await read.json()
  await ready(page)
}

/** 前置失敗就停下，先保存原始錯誤與截圖，避免連帶錯誤掩蓋根因。 */
async function step(who, name, fn) {
  const page = sessions[who].page
  const from = page.bad.length
  const before = shotCount
  const entry = { who, name, ok: false }
  try {
    await fn(page)
    // 每一步都要有可查閱的畫面，含兩個視窗各自未儲存的內容。
    if (shotCount === before) {
      await shot(page, `step-${steps.length + 1}`)
    }
    entry.ok = true
  } catch (error) {
    entry.error = String(error.message ?? error)
    const callsite = String(error.stack ?? '').match(
      /sheets-story\.mjs:\d+:\d+/,
    )
    if (callsite) entry.callsite = callsite[0]
    entry.screenshot = `FAIL-${tag}-${steps.length + 1}.png`
    try {
      await page.screenshot({
        path: path.join(out, entry.screenshot),
        fullPage: true,
      })
    } catch (captureError) {
      entry.screenshotError = String(captureError)
    }
    throw error
  } finally {
    entry.badRequests = page.bad.slice(from)
    steps.push(entry)
    await writeFile(
      path.join(out, `steps-${tag}.json`),
      JSON.stringify(steps, null, 1),
    )
    console.log(entry.ok ? 'OK' : 'FAIL', name, entry.error ?? '')
  }
}

/** 截圖等資料與照片，不用固定等待；手機另留捲到底的真實 viewport。 */
async function shot(page, name) {
  if (
    [
      'deficiency-tab',
      'deficiency-improving',
      'deficiency-improved',
      'viewer-open-deficiency',
    ].includes(name)
  ) {
    // 缺失卡先出現，照片資料另一次讀取；先證明照片節點已掛載。
    await page
      .locator('[data-deficiency-card] .thumb img')
      .first()
      .waitFor({ state: 'attached' })
  }
  const checks = await capture(page, out, `${tag}-${name}`)
  visualChecks.push(...checks)
  shotCount += 1
}

/** 手機與電腦都不得出現橫向捲動。 */
const noOverflow = async (page, name) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    `${name}：橫向捲動`,
  )

/** 用瀏覽器截一小塊畫面當作測試照片（每張大小不同，雜湊才不會重複）。 */
async function jpeg(page, name, w) {
  const file = path.join(out, `${name}.jpg`)
  await writeFile(
    file,
    await page.screenshot({
      type: 'jpeg',
      quality: 60,
      clip: { x: 0, y: 0, width: w, height: 120 },
    }),
  )
  return file
}
const addPhoto = async (page, file) => {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '從相簿選擇' }).click(),
  ])
  await chooser.setFiles(file)
  await page.getByRole('button', { name: '下一步：歸屬與註記' }).click()
  await page.getByRole('button', { name: '上傳這張照片' }).click()
  await page.getByText(/本項照片（[1-9]/).waitFor()
}

/**
 * 打開缺失卡片的處理表單。頁首（手機是底部列）也有一顆「處理缺失」，
 * 但那顆只是帶去缺失分頁，所以從最後一顆往前試，哪顆真的開出表單就用哪顆。
 */
const openHandleDialog = async (page) => {
  await page.getByText('歷次改善紀錄').first().waitFor()
  const buttons = page.getByRole('button', { name: '處理缺失', exact: true })
  for (let i = (await buttons.count()) - 1; i >= 0; i -= 1) {
    await buttons.nth(i).click()
    try {
      await page.getByRole('dialog').waitFor({ timeout: 3000 })
      return page.getByRole('dialog')
    } catch {
      // 這顆只是導覽，換下一顆。
    }
  }
  throw new Error('找不到能開出處理表單的「處理缺失」')
}

const openProject = async (page) => {
  await page
    .getByRole('navigation', { name: /^(全站導覽|管理功能|我的功能)$/ })
    .getByRole('link', { name: '我的專案', exact: true })
    .click()
  await page
    .getByRole('row')
    .filter({ hasText: '示範廠擴建機電工程' })
    .getByRole('link', { name: '開啟專案' })
    .click()
  await page.getByRole('heading', { name: /DEMO-B/ }).waitFor()
}
const tab = (page, name) =>
  page.getByRole('link', { name, exact: true }).first().click()

/** 用現行選擇器明選整張表，確認類型與檢查項目數。 */
const selectChecklist = async (page, type, title, pointCount) => {
  await page.getByRole('button', { name: '換一張', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '選擇檢查表' })
  await picker.getByLabel('檢查表類型').selectOption({ label: type })
  await picker.getByRole('radio', { name: new RegExp(`^${title}`) }).check()
  await picker.getByRole('button', { name: '用這份', exact: true }).click()
  const current = page.locator('#open-checklist_id')
  await current.getByText(title, { exact: true }).waitFor()
  await current
    .getByText(`${pointCount} 個檢查項目`, { exact: true })
    .waitFor()
}

/** 現場清單：點導覽的「我的查驗單」，用搜尋框找到單再點開。 */
const openFieldSheet = async (page, name) => {
  await page
    .getByRole('navigation', { name: /^(全站導覽|我的功能)$/ })
    .getByRole('link', { name: '我的查驗單', exact: true })
    .click()
  await ready(page)
  const search = page.getByPlaceholder('搜尋分項名稱或位置')
  if (!(await search.isVisible())) {
    await page.getByText('查驗單篩選與搜尋', { exact: false }).click()
  }
  await search.fill(name)
  await page.getByText(name, { exact: true }).first().click()
  await page.getByRole('heading', { name, exact: true }).waitFor()
  await ready(page)
  await page.getByRole('tab', { name: /^(項目|檢查項目)（/ }).waitFor()
}

/** 內業清單很長，用搜尋框縮小後再點名稱（和使用者做法相同）。 */
const searchSheets = async (page, name) => {
  await page
    .getByRole('heading', { name: '查驗單', exact: true })
    .first()
    .waitFor()
  const search = page.getByLabel('搜尋', { exact: true })
  // 手機把篩選收在「篩選」按鈕後面，要先展開。
  if (!(await search.isVisible())) {
    await page.locator('summary', { hasText: '篩選' }).first().click()
  }

  // 防止搜尋防抖在開啟明細後才跳回清單。
  const currentQuery = new URL(page.url()).searchParams.get('q')
  const currentInput = await search.inputValue()
  if (currentQuery !== name) {
    const [listResponse, statsResponse] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          url.pathname.endsWith('/inspection-tasks') &&
          url.searchParams.get('q') === name
        )
      }),
      page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          url.pathname.endsWith('/inspection-task-stats') &&
          url.searchParams.get('q') === name
        )
      }),
      page.waitForURL(
        (url) =>
          url.pathname.endsWith('/sheets') &&
          url.searchParams.get('q') === name,
      ),
      currentInput !== name ? search.fill(name) : Promise.resolve(),
    ])
    assert.equal(listResponse.status(), 200, '搜尋清單載入失敗')
    assert.equal(statsResponse.status(), 200, '搜尋概況載入失敗')
  } else if (currentInput !== name) {
    await search.fill(name)
  }

  const targetLink = page.getByRole('link', { name, exact: true })
  await targetLink.first().waitFor({ state: 'visible' })
  assert.equal(await targetLink.count(), 1, `搜尋結果不是唯一列：${name}`)
  const targetRow = page.getByRole('row').filter({ hasText: name })
  assert.equal(await targetRow.count(), 1, `搜尋結果不在唯一列：${name}`)
  return targetLink.first()
}
const openSheetByName = async (page, name) => {
  await tab(page, '查驗單')
  const targetLink = await searchSheets(page, name)
  const targetHref = await targetLink.getAttribute('href')
  assert.ok(targetHref, `搜尋結果沒有詳情連結：${name}`)
  const targetPath = new URL(targetHref, page.url()).pathname
  await Promise.all([
    page.waitForURL((url) => url.pathname === targetPath),
    targetLink.click(),
  ])
  await page.getByRole('heading', { name, exact: true }).waitFor()
  await ready(page)
  await page.getByRole('tab', { name: /^(項目|檢查項目)（/ }).waitFor()
}

try {
  // ---------- 經理：開單 ----------
  await session('manager')
  const nameOne = `STORY 單張 ${stamp}`
  await step('manager', '開單：單張建立並派出', async (page) => {
    await openProject(page)
    await tab(page, '查驗單')
    await page.getByRole('link', { name: '＋ 開查驗單' }).first().click()
    await page.getByRole('button', { name: '施工', exact: true }).click()
    await page.getByLabel(/系統/).first().selectOption({ label: '給排水' })
    await selectChecklist(page, '施工', '止水閥標示檢查', 1)
    await page.getByLabel(/分項名稱/).fill(nameOne)
    await page.getByRole('button', { name: '一樓', exact: true }).click()
    await page.getByLabel('派給').selectOption({ label: '吳怡君' })
    await shot(page, 'open-single-filled')
    await noOverflow(page, '開單頁')
    await page.getByRole('button', { name: '建立並派出' }).click()
    await page.getByRole('region', { name: '開單結果' }).waitFor()
    await shot(page, 'open-single-result')
  })
  const manyNames = [`STORY 多張甲 ${stamp}`, `STORY 多張乙 ${stamp}`]
  await step(
    'manager',
    '一次多張：表格輸入一列、貼上 Excel 兩列',
    async (page) => {
      await tab(page, '查驗單')
      await page.getByRole('link', { name: '＋ 開查驗單' }).first().click()
      await page.getByRole('button', { name: '一次多張' }).click()
      // URL 先切換；等多張共用設定就緒再選類型。
      await page
        .getByRole('heading', {
          name: '共用設定（每列都可另選）',
          exact: true,
        })
        .waitFor({ state: 'visible' })
      await page.locator('#open-checklist_id .card-name').waitFor({
        state: 'visible',
      })
      const testTypeButton = page.getByRole('button', {
        name: '測試',
        exact: true,
      })
      await testTypeButton.click()
      await page.waitForFunction(() => {
        const group = document.querySelector(
          '[role="group"][aria-label="類型"]',
        )
        return [...(group?.querySelectorAll('button') ?? [])].some(
          (button) =>
            button.textContent?.trim().replace(/^✓\s*/, '') === '測試' &&
            button.getAttribute('aria-pressed') === 'true',
        )
      })
      await page.getByLabel(/系統/).first().selectOption({ label: '給排水' })
      await selectChecklist(page, '測試', '給水管試壓檢查', 2)
      const rowChecklist = page.getByLabel('第 1 列 檢查表', { exact: true })
      if (!(await rowChecklist.isVisible())) {
        await page
          .getByRole('button', { name: '其他設定 ▾', exact: true })
          .first()
          .click()
      }
      await rowChecklist.selectOption({ label: '給水管試壓檢查' })
      await page.getByLabel('第 1 列 分項名稱').fill(`STORY 多張丙 ${stamp}`)
      await page.getByRole('button', { name: '貼上 Excel 資料' }).click()
      await page
        .locator('textarea')
        .fill(manyNames.map((name) => `${name}\t一樓`).join('\n'))
      await page.getByRole('button', { name: '對照', exact: true }).click()
      await shot(page, 'many-paste-compared')
      await page.getByRole('button', { name: '帶入 2 列' }).click()
      await page.getByText('將建立 3 張查驗單').waitFor()
      await shot(page, 'many-rows-ready')
      await noOverflow(page, '一次多張')
      await page.getByLabel('派給', { exact: true }).first().selectOption({
        label: '吳怡君',
      })
      await page.getByRole('button', { name: '全部建立並派出' }).click()
      const result = page.getByRole('region', { name: '開單結果' })
      await result.waitFor()
      await result.getByText(/3 張/).first().waitFor()
      await shot(page, 'many-result')
    },
  )
  // ---------- 現場：填寫 ----------
  await session('inspector')
  await step(
    'inspector',
    '我的查驗單：看到剛派的單並開始填寫',
    async (page) => {
      await openFieldSheet(page, nameOne)
      await shot(page, 'field-detail')
      await page.getByRole('button', { name: '開始填寫' }).first().click()
      await page.getByText(/第 \d／\d 項/).waitFor()
      await page.getByText('閥件標示與開關方向', { exact: true }).waitFor()
      await shot(page, 'field-fill-first')
    },
  )
  await step(
    'inspector',
    '第 1 項：不符合、嚴重度、備註、拍照，暫存離開',
    async (page) => {
      await page.getByRole('radio', { name: '不符合', exact: true }).check()
      await page.getByRole('radio', { name: '一般' }).check()
      await page.locator('main textarea').first().fill('標示脫落')
      await addPhoto(page, await jpeg(page, 'p1', 150))
      await shot(page, 'field-fill-filled')
      await noOverflow(page, '現場填寫')
      await page.getByRole('button', { name: '暫存離開' }).click()
      // 暫存離開回到我的查驗單；卡片顯示「繼續填寫」。
      await page
        .getByRole('heading', { name: '我的查驗單', exact: true })
        .waitFor()
      await page
        .getByRole('heading', { name: nameOne, level: 3, exact: true })
        .waitFor()
      await shot(page, 'field-saved-and-left')
    },
  )
  await step(
    'inspector',
    '重新進來：草稿還在，完成查驗並確認',
    async (page) => {
      await openFieldSheet(page, nameOne)
      await page
        .getByRole('button', { name: /繼續填寫|開始填寫/ })
        .first()
        .click()
      // 這張單只有一項，暫存時已填齊，回來直接進完成前檢視；填的內容都在。
      await page.getByRole('heading', { name: '完成前，先看一眼' }).waitFor()
      await page.getByText('不符合說明：標示脫落').waitFor()
      await shot(page, 'field-review')
      await page.getByRole('button', { name: /完成查驗/ }).click()
      await page
        .getByRole('dialog', { name: '確認完成這張查驗單？' })
        .getByRole('button', { name: '確認完成查驗' })
        .click()
      await page.getByText(`已完成查驗：${nameOne}`).waitFor()
      await page
        .getByRole('heading', { name: manyNames[0], level: 3, exact: true })
        .waitFor()
      await shot(page, 'field-completed')
    },
  )

  // ---------- 現場：兩個視窗同時改同一項（衝突） ----------
  const twoItems = manyNames[0]
  let conflictedTaskId
  let conflictedPointId
  await session('inspectorB')
  const goFill = async (page) => {
    await openFieldSheet(page, twoItems)
    await page
      .getByRole('button', { name: /繼續填寫|開始填寫/ })
      .first()
      .click()
    await page.getByText(/第 \d／\d 項/).waitFor()
  }
  const fillPressure = async (page, value) => {
    await page.getByLabel(/保壓壓力/).fill(value)
    await page.getByRole('radio', { name: '符合', exact: true }).check()
  }
  await step(
    'inspectorB',
    '同一項兩個視窗：B 先打開並填好、還沒存',
    async (page) => {
      await goFill(page)
      await fillPressure(page, '0.5')
    },
  )
  await step(
    'inspector',
    '同一項兩個視窗：A 填 1.2 並存「下一項」',
    async (page) => {
      await goFill(page)
      await fillPressure(page, '1.2')
      await page.getByRole('button', { name: '下一項' }).click()
      await page.getByText(/第 2／\d 項/).waitFor()
    },
  )
  await step(
    'inspectorB',
    '同一項兩個視窗：舊版存檔出現衝突',
    async (page) => {
      const [response] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url())
          return (
            response.request().method() === 'PUT' &&
            /\/inspection-tasks\/[^/]+\/results\/[^/]+$/.test(url.pathname)
          )
        }),
        page.getByRole('button', { name: '下一項' }).click(),
      ])
      assert.equal(response.status(), 409, '舊版本存檔應回報衝突')
      const responsePath = new URL(response.url()).pathname.split('/')
      conflictedTaskId = responsePath.at(-3)
      conflictedPointId = responsePath.at(-1)
      assert.ok(conflictedTaskId && conflictedPointId, '衝突回應需指向同一項')
      const body = await response.json()
      assert.ok(
        body.current?.measurements?.some((item) => item.value === '1.2'),
        '衝突回應應帶回先送出的 1.2',
      )
      assert.equal(
        await page.getByLabel(/保壓壓力/).inputValue(),
        '0.5',
        '衝突後仍要保留本機輸入',
      )
      await page
        .getByText('已讀取目前內容。你填的內容還在，' + '請選一份再繼續。')
        .waitFor()
      const comparison = page.getByRole('group', {
        name: '兩份填寫內容',
      })
      await comparison.waitFor({ state: 'visible' })
      const comparisonText = await comparison.innerText()
      assert.match(comparisonText, /1\.2/, '畫面應列出先送出的內容')
      assert.match(comparisonText, /0\.5/, '畫面應保留本機輸入')
      await page
        .getByRole('button', { name: '用對方的' })
        .waitFor({ state: 'visible' })
      await page
        .getByRole('button', { name: '用我填的' })
        .waitFor({ state: 'visible' })
      await shot(page, 'field-conflict')
      await noOverflow(page, '衝突畫面')
    },
  )
  await step(
    'inspectorB',
    '衝突：核對兩份內容並保存自己的結果',
    async (page) => {
      const resultPath = [
        '/inspection-tasks',
        conflictedTaskId,
        'results',
        conflictedPointId,
      ].join('/')
      const readbackPath = [
        '/inspection-tasks',
        conflictedTaskId,
        'results',
      ].join('/')
      const [saved, readback] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url())
          return (
            response.request().method() === 'PUT' &&
            url.pathname.endsWith(resultPath)
          )
        }),
        page.waitForResponse((response) => {
          const url = new URL(response.url())
          return (
            response.request().method() === 'GET' &&
            url.pathname.endsWith(readbackPath)
          )
        }),
        page.getByRole('button', { name: '用我填的' }).click(),
      ])
      assert.equal(saved.status(), 200, '採用本機內容後應存成正式結果')
      const savedBody = await saved.json()
      assert.equal(savedBody.outcome, 'PASS')
      assert.ok(
        savedBody.measurements?.some((item) => item.value === '0.5'),
        '正式結果應保存本機的 0.5',
      )
      assert.equal(readback.status(), 200, '正式結果應可重新讀取')
      const resultSheet = await readback.json()
      const savedPoint = resultSheet.items
        .flatMap((group) => group.points)
        .find((point) => point.point_id === conflictedPointId)
      assert.ok(savedPoint?.result, '重新讀取後應有正式結果')
      assert.equal(savedPoint.result.outcome, 'PASS')
      assert.ok(
        savedPoint.result.measurements.some((item) => item.value === '0.5'),
        '重新讀取後應仍有正式結果 0.5',
      )
      await page.getByRole('button', { name: '下一項' }).click()
      await page.getByText(/第 2／\d 項/).waitFor()
      await shot(page, 'field-conflict-resolved')
    },
  )

  // ---------- 經理：缺失、概況、更正 ----------
  const counts = {}
  /** 概況格子「N › 標籤」的數字。 */
  const tileCount = async (page, label) => {
    const text = await page.locator('main').innerText()
    const match = text
      .replace(/\s+/g, ' ')
      .match(new RegExp(`(\\d+) (?:› )?${label}`))
    assert.ok(match, `找不到概況格子 ${label}`)
    return Number(match[1])
  }
  await step('manager', '概況：缺失待處理的數字', async (page) => {
    await tab(page, '概況')
    await page.getByRole('heading', { name: /DEMO-B/ }).waitFor()
    await page.getByText('缺失待處理', { exact: true }).first().waitFor()
    await shot(page, 'overview-before')
    counts.before = await tileCount(page, '缺失待處理')
  })
  await step('manager', '缺失：打開剛完成的單，登記改善中', async (page) => {
    await openSheetByName(page, nameOne)
    await page
      .getByText(/^缺失與處置/)
      .first()
      .click()
    await page.getByText('歷次改善紀錄').first().waitFor()
    const registrationActions = page.locator(
      '[data-deficiency-card] .deficiency-card-action button',
    )
    await registrationActions.first().waitFor({ state: 'visible' })
    assert.ok((await registrationActions.count()) > 0)
    await shot(page, 'deficiency-tab')
    const dialog = await openHandleDialog(page)
    await dialog.getByRole('radio', { name: '改善中' }).check()
    await dialog.getByRole('combobox').selectOption({ index: 1 })
    await dialog.getByRole('textbox', { name: /說明/ }).fill('已安排補貼標示')
    await dialog.getByRole('button', { name: '確認登記' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByText('已登記：改善中', { exact: true }).waitFor()
    await shot(page, 'deficiency-improving')
  })
  await step('manager', '缺失：登記已改善（附改善後照片）', async (page) => {
    const dialog = await openHandleDialog(page)
    await dialog.getByRole('radio', { name: '已改善' }).check()
    await dialog.getByRole('textbox', { name: /說明/ }).fill('標示已補貼')
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      dialog
        .getByRole('button', { name: /從相簿|選擇照片|相簿/ })
        .first()
        .click(),
    ])
    await chooser.setFiles(await jpeg(page, 'p-improve', 230))
    await dialog.getByText('已上傳').first().waitFor({ timeout: 30000 })
    await dialog.getByRole('button', { name: '確認登記' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByText('已登記：已改善', { exact: true }).waitFor()
    await shot(page, 'deficiency-improved')
  })
  await step(
    'manager',
    '概況：改善後缺失待處理少 1，與清單一致',
    async (page) => {
      await tab(page, '概況')
      await page.getByRole('heading', { name: /DEMO-B/ }).waitFor()
      await page.getByText('缺失待處理', { exact: true }).first().waitFor()
      counts.after = await tileCount(page, '缺失待處理')
      await shot(page, 'overview-after')
      assert.equal(
        counts.after,
        counts.before - 1,
        `概況數字 ${counts.before} → ${counts.after}`,
      )
    },
  )

  // ---------- 經理：改派、更正、作廢、恢復、刪除草稿 ----------
  const manyTwo = manyNames[1]
  const searchRaceName = '搜尋後立刻點單並停在明細'
  await step('manager', searchRaceName, async (page) => {
    await tab(page, '查驗單')
    // 先等清單可互動；填入查詢後仍立即點擊以驗 debounce 競態。
    await page
      .getByRole('heading', { name: '查驗單', exact: true })
      .waitFor({ state: 'visible' })
    const search = page.getByLabel('搜尋', { exact: true })
    if (!(await search.isVisible())) {
      await page.locator('summary', { hasText: '篩選' }).first().click()
    }
    await search.waitFor({ state: 'visible' })
    const targetLink = page.getByRole('link', {
      name: manyTwo,
      exact: true,
    })
    await targetLink.waitFor({ state: 'visible' })
    assert.equal(await targetLink.count(), 1, '起始清單須有唯一目標列')
    const targetHref = await targetLink.getAttribute('href')
    assert.ok(targetHref, '目標列沒有明細連結')
    const targetPath = new URL(targetHref, page.url()).pathname
    const currentQuery = new URL(page.url()).searchParams.get('q')
    assert.notEqual(await search.inputValue(), manyTwo)
    assert.notEqual(currentQuery, manyTwo)
    await Promise.all([
      page.waitForURL((url) => url.pathname === targetPath),
      (async () => {
        await search.fill(manyTwo)
        await targetLink.click()
      })(),
    ])
    await page
      .getByRole('heading', { name: manyTwo })
      .waitFor({ state: 'visible' })
    // SPA 網路閒置不代表明細可用；等本單檢查表內容就緒後再驗網址。
    await page
      .getByText('給水管試壓檢查', { exact: true })
      .waitFor({ state: 'visible' })
    await page
      .getByRole('tab', { name: '檢查項目（2）', exact: true })
      .waitFor({ state: 'visible' })
    await page
      .getByRole('tabpanel', { name: '檢查項目', exact: true })
      .waitFor({ state: 'visible' })
    assert.equal(
      new URL(page.url()).pathname,
      targetPath,
      '搜尋後點選查驗單後仍應停在明細',
    )
  })
  await step('manager', '改派：把「多張乙」改派給陳柏勳', async (page) => {
    await openSheetByName(page, manyTwo)
    await page.getByRole('button', { name: '改派', exact: true }).click()
    await shot(page, 'reassign-dialog')
    await page.getByRole('combobox').selectOption({ label: '陳柏勳' })
    await changeSheet(page, () =>
      page.getByRole('button', { name: '確認改派' }).click(),
    )
    await page
      .getByRole('button', { name: '確認改派' })
      .waitFor({ state: 'detached' })
    await page.getByText('陳柏勳').first().waitFor()
    await shot(page, 'reassigned')
  })
  const renamed = `${manyTwo} 改名`
  await step('manager', '修改內容：待填的單改名', async (page) => {
    await page.getByRole('button', { name: '修改內容' }).click()
    await page.locator('input').first().fill(renamed)
    await changeSheet(page, () =>
      page.getByRole('button', { name: '儲存修改' }).click(),
    )
    await page.getByRole('heading', { name: renamed }).waitFor()
    await shot(page, 'edited')
  })
  await step('manager', '作廢：待填的單作廢並寫原因', async (page) => {
    await page.getByRole('button', { name: '作廢這張單' }).click()
    await shot(page, 'void-dialog')
    await page.getByRole('textbox').last().fill('STORY 重複開單')
    await changeSheet(page, () =>
      page.getByRole('button', { name: /^確認作廢/ }).click(),
    )
    await page
      .getByText(/已作廢/)
      .first()
      .waitFor()
    await shot(page, 'voided')
  })
  await step('manager', '恢復：作廢的單恢復', async (page) => {
    await page.getByRole('button', { name: '恢復', exact: true }).click()
    const confirm = page.getByRole('button', { name: /^確認恢復/ })
    await confirm.waitFor()
    await changeSheet(page, () => confirm.click())
    await page.getByRole('button', { name: '作廢這張單' }).waitFor()
    await shot(page, 'restored')
  })
  await step(
    'manager',
    '更正基本資料：已完成的單（舊值保留）',
    async (page) => {
      await openSheetByName(page, nameOne)
      await page.getByRole('button', { name: '更正基本資料' }).click()
      await page
        .getByRole('dialog')
        .getByRole('combobox')
        .filter({ has: page.locator('option', { hasText: '一樓' }) })
        .waitFor()
      await shot(page, 'correct-dialog')
      const corrected = `${nameOne} 更正`
      await page.getByRole('dialog').locator('input').first().fill(corrected)
      await page.getByRole('dialog').locator('textarea').fill('STORY 名稱打錯')
      await changeSheet(page, () =>
        page.getByRole('button', { name: '確認更正' }).click(),
      )
      await page.getByRole('heading', { name: corrected }).waitFor()
      await page.getByRole('tab', { name: '紀錄', exact: true }).click()
      await page
        .getByRole('tabpanel')
        .getByText('STORY 名稱打錯', { exact: false })
        .waitFor()
      await page.getByText(nameOne, { exact: false }).first().waitFor()
      await shot(page, 'corrected-history')
    },
  )

  // ---------- 經理改成員角色；工程師開草稿並刪除 ----------
  await step('manager', '成員：把陳柏勳改成專案工程師', async (page) => {
    await tab(page, '成員')
    await page
      .getByRole('heading', { name: '成員', exact: true })
      .first()
      .waitFor()
    await page.getByText('修改角色', { exact: true }).nth(1).click()
    await shot(page, 'member-role-edit')
    await page.getByRole('radio', { name: /專案工程師/ }).check()
    await page.getByRole('button', { name: '儲存角色' }).click()
    const confirm = page.getByRole('button', { name: /^確認修改角色/ })
    if (await confirm.count()) await confirm.click()
    await page
      .locator('.member-row')
      .filter({ hasText: 'demo-field-b' })
      .getByText('專案工程師', { exact: true })
      .waitFor()
    await shot(page, 'member-role-saved')
  })

  // ---------- 工程師：存草稿、刪草稿 ----------
  const draftName = `STORY 草稿 ${stamp}`
  await session('engineer')
  await step(
    'engineer',
    '工程師：開單先存草稿（稍後再指派）',
    async (page) => {
      await openProject(page)
      await tab(page, '查驗單')
      await page.getByRole('link', { name: '＋ 開查驗單' }).first().click()
      await page.getByRole('button', { name: '施工', exact: true }).click()
      await page.getByLabel(/系統/).first().selectOption({ label: '給排水' })
      await selectChecklist(page, '施工', '止水閥標示檢查', 1)
      await page.getByLabel(/分項名稱/).fill(draftName)
      await page.getByRole('button', { name: '一樓', exact: true }).click()
      await page.getByRole('button', { name: '先存草稿' }).click()
      await page.getByRole('region', { name: '開單結果' }).waitFor()
      await shot(page, 'engineer-draft-saved')
    },
  )
  await step('engineer', '工程師：從清單刪除這張草稿', async (page) => {
    await tab(page, '查驗單')
    await searchSheets(page, draftName)
    const draftRow = page.getByRole('row').filter({ hasText: draftName })
    await draftRow.waitFor({ state: 'visible' })
    assert.equal(await draftRow.count(), 1)
    await draftRow.getByRole('button', { name: '刪除草稿' }).click()
    await shot(page, 'delete-confirm')
    const confirm = page
      .getByRole('dialog')
      .getByRole('button', { name: /刪除/ })
    await confirm.click()
    await page
      .getByText(draftName, { exact: true })
      .waitFor({ state: 'detached' })
    await shot(page, 'draft-deleted')
  })

  // ---------- 結案：全部唯讀 ----------
  await step('manager', '結案：概況按「結案專案」並確認', async (page) => {
    await tab(page, '概況')
    await page.getByRole('button', { name: '結案專案' }).click()
    await shot(page, 'close-confirm')
    await page.getByRole('button', { name: '確認結案' }).click()
    await page
      .getByText(/已結案/)
      .first()
      .waitFor()
    await shot(page, 'closed-overview')
  })
  await step(
    'manager',
    '結案後：清單沒有開單入口，單張沒有操作鈕',
    async (page) => {
      await tab(page, '查驗單')
      await page
        .getByRole('heading', { name: '查驗單', exact: true })
        .first()
        .waitFor()
      await ready(page)
      await page
        .getByRole('link', { name: manyNames[0], exact: true })
        .waitFor()
      assert.equal(
        await page.getByRole('link', { name: '＋ 開查驗單' }).count(),
        0,
      )
      await shot(page, 'closed-list')
      await openSheetByName(page, manyNames[0])
      await ready(page)
      await page
        .getByText('專案已結案，查驗資料唯讀。', { exact: true })
        .waitFor()
      for (const label of [
        '派出',
        '改派',
        '修改內容',
        '作廢這張單',
        '刪除這張單',
      ]) {
        assert.equal(
          await page.getByRole('button', { name: label, exact: true }).count(),
          0,
          `結案後不該出現「${label}」`,
        )
      }
      await page.getByText('專案已結案', { exact: false }).first().waitFor()
      await shot(page, 'closed-detail')
    },
  )
  await step(
    'inspector',
    '結案後：現場打開進行中的單不能填寫',
    async (page) => {
      await openFieldSheet(page, manyNames[0])
      await page
        .locator('.project-readonly-notice')
        .filter({
          hasText: '專案已結案，查核資料只能查看，報告仍可處理。',
        })
        .waitFor()
      await ready(page)
      assert.equal(
        await page.getByRole('button', { name: /繼續填寫|開始填寫/ }).count(),
        0,
      )
      await shot(page, 'closed-field')
    },
  )
  await step('manager', '恢復專案：寫原因後回到進行中', async (page) => {
    await tab(page, '概況')
    // 結案提示條裡也有一顆「恢復專案」捷徑；這裡走專案狀態區的那顆。
    await page.getByRole('button', { name: '恢復專案' }).last().click()
    await page.getByLabel('恢復原因（必填）').fill('STORY 走查完成，恢復')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '恢復專案' })
      .click()
    await page.getByRole('button', { name: '結案專案' }).waitFor()
    await shot(page, 'reopened')
  })

  // ---------- 查閱人員：只能看 ----------
  await session('viewer')
  await step(
    'viewer',
    '查閱：看得到清單與單張內容，沒有任何操作鈕',
    async (page) => {
      await openProject(page)
      await tab(page, '查驗單')
      await ready(page)
      await page
        .getByRole('link', { name: manyNames[0], exact: true })
        .waitFor()
      assert.equal(
        await page.getByRole('link', { name: '＋ 開查驗單' }).count(),
        0,
      )
      await shot(page, 'viewer-list')
      await noOverflow(page, '查閱清單')
      const corrected = `${nameOne} 更正`
      await openSheetByName(page, corrected)
      await ready(page)
      for (const label of ['派出', '改派', '更正基本資料', '作廢這張單']) {
        assert.equal(
          await page.getByRole('button', { name: label, exact: true }).count(),
          0,
          `查閱人員不該看到「${label}」`,
        )
      }
      await shot(page, 'viewer-detail')
      // 還有待處理缺失的單：查閱人員一樣不能處理。
      await openSheetByName(page, '嚴重缺失與非原檢查人更正')
      // 頁首那顆「處理缺失」只是帶去缺失分頁（對查閱人員的字面誤導，記在報告），
      // 到了分頁一定不能有處理表單的入口。
      await page
        .getByText(/^缺失與處置/)
        .first()
        .click()
      await page.getByText('歷次改善紀錄').first().waitFor()
      const deficiencyCards = page.locator('[data-deficiency-card]')
      await deficiencyCards.first().waitFor({ state: 'visible' })
      assert.ok((await deficiencyCards.count()) > 0)
      await shot(page, 'viewer-open-deficiency')
      // 登記入口有專用容器；照片／歷史等唯讀控制不屬此容器。
      assert.equal(
        await page
          .locator('[data-deficiency-card] .deficiency-card-action button')
          .count(),
        0,
        '查閱人員不應在缺失卡看到任何登記操作',
      )
    },
  )
  await step('viewer', '查閱：看照片', async (page) => {
    await page.getByRole('tab', { name: /^照片/ }).click({ timeout: 8000 })
    const officePhotos = page.locator('.office-photo-card img')
    await officePhotos.first().waitFor({ state: 'visible', timeout: 8000 })
    assert.equal(await officePhotos.count(), 2)
    await page.waitForFunction(
      () => {
        const photos = [...document.querySelectorAll('.office-photo-card img')]
        return (
          photos.length === 2 &&
          photos.every((photo) => photo.complete && photo.naturalWidth > 0)
        )
      },
      undefined,
      { timeout: 8000 },
    )
    await shot(page, 'viewer-photos')
  })
} catch (error) {
  console.error('走查停止：', String(error.message ?? error))
  process.exitCode = 1
} finally {
  await writeFile(
    path.join(out, `visual-${tag}.json`),
    JSON.stringify(
      {
        width,
        isMobile: width < 600,
        hasTouch: width < 600,
        checks: visualChecks,
      },
      null,
      2,
    ),
  )
  await writeFile(
    path.join(out, `steps-${tag}.json`),
    JSON.stringify(steps, null, 1),
  )
  await browser.close()
}
const failed = steps.filter((s) => !s.ok)
console.log(
  JSON.stringify({
    width,
    total: steps.length,
    failed: failed.length,
    notRun: 28 - steps.length,
  }),
)
process.exitCode = failed.length || process.exitCode ? 1 : 0
