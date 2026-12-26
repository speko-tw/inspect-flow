// #1080：真後端管理台流程與手機／桌面深淺色驗收。
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR
const output = process.env.DEMO_SCREENSHOTS_DIR
assert(work && output, '請指定本輪 DEMO 與證據目錄')
const seed = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
page.setDefaultTimeout(20000)
const createdName = `DEMO 管理台驗收工程 ${Date.now()}`
const outsiderName = `DEMO 非成員開案工程 ${Date.now()}`
const measurements = []
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
async function ready() {
  await page
    .getByRole('heading', { level: 1, name: '全部專案', exact: true })
    .waitFor()
  await page.getByLabel('概況', { exact: true }).waitFor()
}
async function login(username, password) {
  await page.goto(`${base}/login`)
  await page.getByLabel('帳號名稱或 Email').fill(username)
  await page.getByLabel('密碼', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await ready()
}
async function screenshot(label) {
  const metrics = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    controls: Array.from(
      document.querySelectorAll(
        '.projects-console button, .projects-console a, ' +
          '.projects-console select, .projects-console input, ' +
          '.projects-console summary',
      ),
    )
      .filter((node) => node.getClientRects().length)
      .map((node) => ({
        label: node.textContent || node.getAttribute('aria-label'),
        width: node.getBoundingClientRect().width,
        height: node.getBoundingClientRect().height,
      })),
  }))
  assert(metrics.scrollWidth <= metrics.width, `${label}: 水平溢位`)
  assert(
    metrics.controls.every(
      (control) => control.width >= 44 && control.height >= 44,
    ),
    JSON.stringify(metrics),
  )
  measurements.push({ label, ...metrics })
  await page.screenshot({
    path: path.join(output, `${label}.png`),
    fullPage: true,
  })
}
async function selectProject(name) {
  const input = page.getByLabel('搜尋專案', { exact: true })
  if ((await input.inputValue()) !== name) {
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/admin/dashboard/console?') &&
        new URL(r.url()).searchParams.get('q') === name &&
        r.status() === 200,
    )
    await input.fill(name)
    await response
  }
  await page.getByRole('link', { name, exact: true }).waitFor()
}

async function changed(name = createdName) {
  await page.getByText(new RegExp(`「${name}」`)).waitFor()
  await page.waitForFunction(
    (name) => document.activeElement?.textContent?.includes(name),
    name,
  )
}

async function action(label) {
  const panel = page.getByRole('region', { name: '專案狀態', exact: true })
  await panel.getByRole('button', { name: label, exact: true }).click()
  await panel.getByRole('button', { name: '取消', exact: true }).waitFor()
  return panel
}
try {
  await login('admin', 'DemoAdmin2026')
  const candidate = await page.request.get(
    `${base}/api/v1/users/${seed.users.no_access}`,
  )
  assert.equal(candidate.status(), 200)
  if (!(await candidate.json()).is_active) {
    const restored = await page.request.post(
      `${base}/api/v1/users/${seed.users.no_access}:reactivate`,
      { data: { restore: {} } },
    )
    assert.equal(restored.status(), 200, await restored.text())
  }
  await page.context().clearCookies()
  await login('demo-manager', 'DemoManager2026')
  for (const width of [375, 1280]) {
    for (const colorScheme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      for (const [view, label] of [
        ['依專案', 'projects'],
        ['依專案經理', 'managers'],
        ['依人員', 'people'],
      ]) {
        const response = page.waitForResponse(
          (response) =>
            response.url().includes('/admin/dashboard/console?') &&
            response.status() === 200,
        )
        if (view === '依專案') await page.goto(`${base}/overview`)
        else
          await page.getByRole('button', { name: view, exact: true }).click()
        await response
        await ready()
        await page.getByRole('table').waitFor()
        await screenshot(`${width}-${colorScheme}-${label}`)
      }
    }
  }
  // R8：以真實 API 識別字往返經理範圍，包含 SQLite 的 32 碼 UUID。
  await page.getByRole('button', { name: '依專案經理', exact: true }).click()
  await page.getByRole('button', { name: '查看負責專案' }).first().waitFor()
  await page.getByRole('button', { name: '查看負責專案' }).first().click()
  await page.waitForURL((url) => url.searchParams.has('manager'))
  const managerUrl = page.url()
  const managerId = new URL(managerUrl).searchParams.get('manager')
  assert.match(managerId, /^[\da-f]{32}$|^[\da-f-]{36}$/i)
  await page.getByRole('button', { name: '返回經理彙總' }).waitFor()
  await page.reload()
  await page.getByRole('button', { name: '返回經理彙總' }).waitFor()
  assert.equal(page.url(), managerUrl, '重新載入後經理範圍遺失')
  await page.getByRole('table').waitFor()
  // R5：逐字搜尋與鍵盤晶片不得卸載概況或改變搜尋框位置。
  await page.goto(`${base}/overview`)
  await page.getByRole('table').waitFor()
  const search = page.getByLabel('搜尋專案', { exact: true })
  const beforeY = (await search.boundingBox()).y
  for (const text of ['D', 'DE', 'DEMO', '']) {
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/admin/dashboard/console?') && r.status() === 200,
    )
    await search.fill(text)
    await response
    assert(
      Math.abs((await search.boundingBox()).y - beforeY) < 1,
      '搜尋框位置移動',
    )
  }
  const chip = page.getByRole('button', { name: /逾期計畫 \d/ })
  for (let n = 0; n < 2; n++) {
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/admin/dashboard/console?') && r.status() === 200,
    )
    await chip.focus()
    await chip.press('Space')
    await response
    assert(
      await chip.evaluate((node) => document.activeElement === node),
      '晶片焦點遺失',
    )
  }
  // 必修 10：真瀏覽器輸入法組字（注音「走查」）與連續快速輸入。
  const queries = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.endsWith('/admin/dashboard/console'))
      queries.push(url.searchParams.get('q') ?? '')
  })
  await page.goto(`${base}/overview`)
  await page.getByRole('table').waitFor()
  queries.length = 0
  const cdp = await page.context().newCDPSession(page)
  await search.focus()
  for (const text of ['ㄗ', 'ㄗㄡ', 'ㄗㄡˇ']) {
    await cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    })
    await page.waitForTimeout(150)
  }
  // 組字期間超過停頓時間，網址與查詢都不能動，輸入框保留組字內容。
  await page.waitForTimeout(800)
  assert.equal(
    new URL(page.url()).searchParams.get('q'),
    null,
    '組字中寫了網址',
  )
  assert.equal(await search.inputValue(), 'ㄗㄡˇ', '組字內容被還原')
  assert(!queries.some((q) => /[ㄅ-ㄩ]/.test(q)), '組字中送出查詢')
  await cdp.send('Input.insertText', { text: '走查' })
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get('q') === '走查',
  )
  assert.equal(await search.inputValue(), '走查', '注音輸入結果不是走查')
  // 對照組：專案管理頁同一段輸入的結果。
  await search.fill('')
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get('q') === null,
  )
  await search.pressSequentially('DEMO-W03', { delay: 25 })
  assert.equal(await search.inputValue(), 'DEMO-W03', '連續快速輸入掉字')
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get('q') === 'DEMO-W03',
  )
  assert.equal(await search.inputValue(), 'DEMO-W03')
  assert(
    !queries.some((q) => q && q !== 'DEMO-W03' && !'走查'.startsWith(q)),
    `出現中間值查詢：${JSON.stringify(queries)}`,
  )
  // 重新進入帶搜尋的網址與瀏覽器返回時，輸入框跟著網址同步。
  await page.goto(`${base}/overview?q=ABC`)
  await ready()
  assert.equal(await search.inputValue(), 'ABC')
  await page.goto(`${base}/overview?q=XYZ`)
  await ready()
  assert.equal(await search.inputValue(), 'XYZ')
  await page.goBack()
  await page.waitForFunction(
    () => document.querySelector('input[type="search"]')?.value === 'ABC',
  )
  // 必修 11：帶著異常晶片切到已封存，異常清掉，清單不是空的篩選。
  await page.goto(`${base}/overview`)
  await page.getByRole('table').waitFor()
  const stalled = page.getByRole('button', { name: /停滯任務 \d/ })
  await stalled.click()
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get('anomaly') === 'stalled',
  )
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('ARCHIVED')
  await page.waitForFunction(() => {
    const params = new URL(location.href).searchParams
    return (
      params.get('lifecycle') === 'ARCHIVED' && params.get('anomaly') === null
    )
  })
  // 封存檢視不應顯示異常晶片（等畫面依網址重畫完再看）。
  await page
    .getByRole('group', { name: '異常篩選' })
    .waitFor({ state: 'detached' })
  const archivedResponse = page.waitForResponse(
    (r) =>
      r.url().includes('/admin/dashboard/console?') &&
      new URL(r.url()).searchParams.get('lifecycle') === 'ARCHIVED',
  )
  await page.goto(`${base}/overview?lifecycle=ARCHIVED&anomaly=stalled`)
  assert.equal(
    new URL((await archivedResponse).url()).searchParams.get('anomaly'),
    null,
    '網址同時帶已封存與異常時不應送出異常篩選',
  )
  await ready()
  await page.setViewportSize({ width: 360, height: 900 })
  await page.goto(`${base}/overview`)
  await ready()
  await page.getByRole('table').waitFor()
  await screenshot('360-dark-projects')
  const projectLink = page.locator('.projects-console .data-table a').first()
  assert.match(
    await projectLink.getAttribute('href'),
    /^\/overview\/projects\//,
  )
  await projectLink.click()
  await page.getByRole('heading', { name: '進度摘要', exact: true }).waitFor()
  await page.getByRole('heading', { name: '任務清單', exact: true }).waitFor()
  assert.equal(
    await page.getByRole('link', { name: '報告', exact: true }).count(),
    0,
  )
  const tasks = await page.request.get(
    `${base}/api/v1/admin/dashboard/projects/${seed.projects.B}/tasks`,
  )
  assert.equal(tasks.status(), 200)
  const taskItems = (await tasks.json()).items
  assert(taskItems.length > 0)
  for (const task of taskItems)
    assert.deepEqual(
      Object.keys(task).sort(),
      [
        'task_id',
        'name',
        'status',
        'plan_archived',
        'location',
        'suggested_assignee',
      ].sort(),
    )
  // 新增由正式畫面操作，經理選擇自己；另一案選他人驗非成員導向。
  await page
    .getByRole('link', { name: '全部專案', exact: true })
    .first()
    .click()
  await ready()
  await page
    .getByRole('button', { name: '管理專案', exact: true })
    .first()
    .click()
  const preview = await action('結案專案')
  const safeTasks = preview.getByRole('link', {
    name: '查看任務清單',
    exact: true,
  })
  assert.match(
    await safeTasks.getAttribute('href'),
    /^\/overview\/projects\/.+\/sheets$/,
  )
  await safeTasks.click()
  await page.getByRole('heading', { name: '任務清單', exact: true }).waitFor()
  await page
    .getByRole('link', { name: '全部專案', exact: true })
    .first()
    .click()
  await ready()
  await page.getByRole('link', { name: '新增專案', exact: true }).click()
  await page.getByLabel('專案代號', { exact: false }).fill('DEMO-1080')
  await page.getByLabel('工程名稱', { exact: false }).fill(createdName)
  await page.getByLabel('業主', { exact: false }).fill('DEMO 示範公司')
  await page.getByLabel('整體工程地點', { exact: false }).fill('DEMO 示範工區')
  await page.getByRole('searchbox', { name: '搜尋人員' }).fill('demo-office')
  await page
    .locator('#manager-user option')
    .filter({ hasText: 'demo-office' })
    .waitFor({ state: 'attached' })
  await page.locator('#manager-user').selectOption(seed.users.office)
  await page.getByRole('button', { name: '新增專案', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: /DEMO/ }).waitFor()
  assert.match(page.url(), /\/overview\/projects\/.+\/sheets$/)
  await page
    .getByRole('link', { name: '全部專案', exact: true })
    .first()
    .click()
  await ready()
  await selectProject(createdName)
  if (
    await page.getByRole('button', { name: '管理專案', exact: true }).count()
  )
    await page.getByRole('button', { name: '管理專案', exact: true }).click()
  let panel = await action('結案專案')
  await panel.getByRole('button', { name: '結案專案', exact: true }).click()
  await changed()
  await ready()
  if (
    await page.getByRole('button', { name: '管理專案', exact: true }).count()
  )
    await page.getByRole('button', { name: '管理專案', exact: true }).click()
  panel = await action('封存專案')
  await panel.getByRole('button', { name: '封存專案', exact: true }).click()
  await changed()
  await ready()
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('ARCHIVED')
  await page.getByRole('link', { name: createdName, exact: true }).waitFor()
  if (
    await page.getByRole('button', { name: '管理專案', exact: true }).count()
  )
    await page.getByRole('button', { name: '管理專案', exact: true }).click()
  panel = await action('恢復專案')
  await panel.getByLabel('恢復原因（必填）').fill('DEMO 需要重新處理')
  await panel.getByRole('button', { name: '恢復專案', exact: true }).click()
  await changed()
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('CLOSED')
  await page.getByRole('link', { name: createdName, exact: true }).waitFor()
  if (
    await page.getByRole('button', { name: '管理專案', exact: true }).count()
  )
    await page.getByRole('button', { name: '管理專案', exact: true }).click()
  panel = await action('恢復專案')
  await panel.getByLabel('恢復原因（必填）').fill('DEMO 恢復現場查核')
  await panel.getByRole('button', { name: '恢復專案', exact: true }).click()
  await changed()
  // 建案指定他人，成功後不得誤入專案內容；候選仍經正式搜尋。
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('current')
  await page.getByRole('link', { name: '新增專案', exact: true }).click()
  await page.getByLabel('專案代號', { exact: false }).fill('DEMO-1080')
  await page.getByLabel('工程名稱', { exact: false }).fill(outsiderName)
  await page.getByLabel('業主', { exact: false }).fill('DEMO 示範公司')
  await page.getByLabel('整體工程地點', { exact: false }).fill('DEMO 示範工區')
  await page
    .getByRole('searchbox', { name: '搜尋人員' })
    .fill('demo-no-access')
  await page
    .locator('#manager-user option')
    .filter({ hasText: 'demo-no-access' })
    .waitFor({ state: 'attached' })
  await page.locator('#manager-user').selectOption(seed.users.no_access)
  await page.getByRole('button', { name: '新增專案', exact: true }).click()
  await page.getByRole('heading', { name: '進度摘要', exact: true }).waitFor()
  assert.match(page.url(), /\/overview\/projects\/.+\/sheets$/)
  await page
    .getByText(`已新增專案「${outsiderName}」`, { exact: true })
    .waitFor()
  await page.getByText(/代號重複.*仍已儲存/).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: '進度摘要', exact: true }).waitFor()
  assert.equal(
    await page
      .getByText(`已新增專案「${outsiderName}」`, { exact: true })
      .count(),
    0,
  )
  assert.equal(await page.getByText(/代號重複.*仍已儲存/).count(), 0)
  await page.context().clearCookies()
  await login('admin', 'DemoAdmin2026')
  await selectProject(outsiderName)
  const adminLink = page.getByRole('link', { name: outsiderName, exact: true })
  assert.match(await adminLink.getAttribute('href'), /^\/projects\//)
  const returnUrl = page.url()
  await adminLink.click()
  await page.getByRole('button', { name: /切換專案頁面/ }).click()
  await page.getByRole('link', { name: '查核計畫', exact: true }).click()
  await page.waitForURL(/\/sheets\/planning/)
  const crumb = page
    .getByRole('navigation', { name: '麵包屑' })
    .getByRole('link', { name: '全部專案', exact: true })
  // 必修 7：頁面載入後會清掉自己的一次性狀態；持續取樣 1.5 秒，
  // 麵包屑任何時刻都不能變成「我的專案」，不能只在清除前點一次。
  for (let n = 0; n < 15; n++) {
    assert.equal(
      await page
        .getByRole('navigation', { name: '麵包屑' })
        .getByRole('link', { name: '我的專案', exact: true })
        .count(),
      0,
      '查核計畫頁的麵包屑變成我的專案',
    )
    await page.waitForTimeout(100)
  }
  // 查核計畫 → 概況 → 返回：換頁籤後來源仍在。
  await page.getByRole('button', { name: /切換專案頁面/ }).click()
  await page.getByRole('link', { name: '概況', exact: true }).click()
  await page.waitForURL((url) => /^\/projects\/[^/]+$/.test(url.pathname))
  await crumb.waitFor()
  await page.waitForTimeout(500)
  await crumb.click()
  assert.equal(page.url(), returnUrl, '換頁籤後應回全部專案原篩選')
  // 必修 7（第 3 輪）：專案內更深的頁面也要回原管理台篩選。
  const deepName = 'DEMO 給水管更新（從進料到試壓）'
  const deepReturn = `${base}/overview?q=${encodeURIComponent('給水管更新')}&sort=name`
  const crumbLabels = page
    .getByRole('navigation', { name: '麵包屑' })
    .getByRole('link')
  async function enterProject() {
    await page.goto(deepReturn)
    await ready()
    await page.getByRole('link', { name: deepName, exact: true }).waitFor()
    await page.getByRole('link', { name: deepName, exact: true }).click()
    await page.getByRole('navigation', { name: '麵包屑' }).waitFor()
  }
  async function openTab(name) {
    const menu = page.getByRole('button', { name: /切換專案頁面/ })
    if (await menu.isVisible()) await menu.click()
    await page.getByRole('link', { name, exact: true }).first().click()
  }
  async function backToConsole(label) {
    // 等頁面的一次性狀態清完再檢查，不趕在清除之前。
    await page.waitForTimeout(800)
    assert.equal(
      await crumbLabels.first().textContent(),
      '全部專案',
      `${label}：麵包屑第一層不是全部專案`,
    )
    await crumbLabels.first().click()
    await ready()
    const back = new URL(page.url())
    assert.equal(back.pathname, '/overview', `${label}：沒有回到全部專案`)
    assert.equal(
      back.searchParams.get('q'),
      '給水管更新',
      `${label}：搜尋條件遺失`,
    )
    assert.equal(back.searchParams.get('sort'), 'name', `${label}：排序遺失`)
  }
  await enterProject()
  await openTab('查核計畫')
  await page.getByRole('link', { name: '新增查核計畫', exact: true }).click()
  await page.waitForURL(/\/sheets\/planning\/new/)
  await backToConsole('新增計畫頁')
  await enterProject()
  await openTab('查核計畫')
  await page
    .getByRole('link', { name: /1 進料查驗/ })
    .first()
    .click()
  await page.waitForURL(/\/sheets\/planning\/[^/]+$/)
  await backToConsole('計畫詳情頁')
  await enterProject()
  await openTab('成員')
  await page
    .getByRole('link', { name: '加入成員', exact: true })
    .first()
    .click()
  await page.waitForURL(/\/members\/new/)
  await backToConsole('新增成員頁')
  await enterProject()
  await openTab('查核項目')
  await page.getByRole('link', { name: '分區', exact: true }).click()
  await page.getByRole('link', { name: '新增分區', exact: true }).click()
  await page.waitForURL(/\/zones\/new/)
  await backToConsole('新增分區頁')
  // 從專案管理清單重新進入，不得帶到剛才的管理台篩選。
  await page.goto(`${base}/projects/manage`)
  await page
    .getByRole('row', { name: /給水管更新/ })
    .getByRole('link', { name: '開啟專案', exact: true })
    .click()
  await page.getByRole('navigation', { name: '麵包屑' }).waitFor()
  assert.equal(await crumbLabels.first().textContent(), '專案管理')
  await openTab('成員')
  assert.equal(await crumbLabels.first().textContent(), '專案管理')

  // 必修 12：組字中點異常晶片、打字後立刻改狀態，條件都不能被計時器取消。
  await page.goto(`${base}/overview`)
  await ready()
  const cdp12 = await page.context().newCDPSession(page)
  const search12 = page.getByLabel('搜尋專案', { exact: true })
  await search12.focus()
  await cdp12.send('Input.imeSetComposition', {
    text: 'ㄗㄡˇ',
    selectionStart: 3,
    selectionEnd: 3,
  })
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('ARCHIVED')
  await page.waitForTimeout(900)
  assert.equal(
    await page.getByRole('combobox', { name: /^專案狀態/ }).inputValue(),
    'ARCHIVED',
    '組字中改選已封存後被改回',
  )
  assert.equal(new URL(page.url()).searchParams.get('lifecycle'), 'ARCHIVED')
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('current')
  await search12.fill('')
  await page.waitForTimeout(600)
  await search12.pressSequentially('DEMO', { delay: 20 })
  await page
    .getByRole('combobox', { name: /^專案狀態/ })
    .selectOption('CLOSED')
  await page.getByRole('combobox', { name: /^排序/ }).selectOption('name')
  await page.waitForTimeout(900)
  const finalParams = new URL(page.url()).searchParams
  assert.equal(finalParams.get('q'), 'DEMO')
  assert.equal(finalParams.get('lifecycle'), 'CLOSED')
  assert.equal(finalParams.get('sort'), 'name')
  assert.equal(
    await page.getByRole('combobox', { name: /^專案狀態/ }).inputValue(),
    'CLOSED',
  )
  const chip12 = page.getByRole('button', { name: /逾期計畫 \d/ })
  await chip12.click()
  await page.waitForTimeout(900)
  assert.equal(new URL(page.url()).searchParams.get('anomaly'), 'overdue')
  assert.equal(await chip12.getAttribute('aria-pressed'), 'true')
  await chip12.click()
  await search12.fill('')
  await page.waitForTimeout(600)

  // 只用正式 API 準備沒有啟用經理的既有專案，再從畫面補指定。
  const disable = await page.request.put(
    `${base}/api/v1/users/${seed.users.no_access}/active`,
    { data: { is_active: false } },
  )
  assert.equal(disable.status(), 200, await disable.text())
  await page.context().clearCookies()
  await login('demo-manager', 'DemoManager2026')
  await selectProject(outsiderName)
  await page.setViewportSize({ width: 375, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await screenshot('375-dark-unmanaged')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await screenshot('1280-light-unmanaged')
  await page.setViewportSize({ width: 360, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByRole('button', { name: '指定專案經理', exact: true }).click()
  const assignment = page.getByRole('region', {
    name: '指定專案經理',
    exact: true,
  })
  await assignment
    .getByRole('searchbox', { name: '搜尋經理人選' })
    .fill('demo-field-b')
  await assignment
    .locator('option')
    .filter({ hasText: 'demo-field-b' })
    .waitFor({ state: 'attached' })
  await assignment
    .getByLabel('經理人選', { exact: true })
    .selectOption(seed.users.field_b)
  await assignment.getByRole('checkbox').check()
  await assignment
    .getByRole('button', { name: '確認指定', exact: true })
    .click()
  await changed(outsiderName)
  await ready()
  await page.getByRole('table').waitFor()
  await screenshot('360-dark-assigned-manager')
  assert.deepEqual(errors, [])
  await writeFile(
    path.join(output, 'measurements.json'),
    JSON.stringify({ measurements, errors }, null, 2),
  )
  console.log(
    `PASS：三檢視、非成員投影、新增與可逆生命週期、${measurements.length} 張截圖及指定經理及觸控／溢位量測`,
  )
} finally {
  await browser.close()
}
