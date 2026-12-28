import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { demoBaseUrl } from './base-url.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const demo = path.resolve(here, '..')
const base = demoBaseUrl()
const work = process.env.DEMO_WORK_DIR ?? '/private/tmp/inspectflow-demo-e2e'
const screenshots =
  process.env.DEMO_SCREENSHOTS_DIR ?? path.join(demo, 'screenshots')
const result = JSON.parse(
  await readFile(path.join(work, 'seed-result.json'), 'utf8'),
)

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--no-sandbox'],
})
const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
})
page.setDefaultTimeout(15000)

async function signIn(username, password) {
  await page.context().clearCookies()
  await page.goto(base)
  await page.getByLabel('帳號名稱或 Email').fill(username)
  await page.getByLabel('密碼').fill(password)
  const loginResponse = page.waitForResponse((response) =>
    response.url().endsWith('/auth/login'),
  )
  await page.getByRole('button', { name: '登入' }).click()
  assert.equal((await loginResponse).status(), 200)
  await page.getByLabel('帳號名稱或 Email').waitFor({ state: 'detached' })
}

async function api(pathname, method = 'GET', body, headers = {}) {
  return page.evaluate(
    async ({ pathname, method, body, headers }) => {
      const response = await fetch(`/api/v1${pathname}`, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return {
        status: response.status,
        data: await response.json().catch(() => null),
      }
    },
    { pathname, method, body, headers },
  )
}

// 範本庫各層的寫入入口。名稱必須對到畫面上實際的按鈕名稱：「新增系統」
// 實際叫「在「類別名」新增系統」，用 exact 比對會永遠是 0 而變成空斷言，
// 所以改用 regex；並用有權限的帳號確認同一組比對找得到（見 walkLibrary）。
const WRITE_CONTROLS = {
  library: [{ name: '新增工程類別', exact: true }],
  category: [
    { name: '重新命名', exact: true },
    { name: '刪除', exact: true },
    { name: /^在「.+」新增系統$/ },
  ],
  system: [
    { name: '重新命名', exact: true },
    { name: '刪除', exact: true },
    { name: '新增查核項目', exact: true },
  ],
  item: [
    { name: '編輯查核項目', exact: true },
    { name: '刪除查核項目', exact: true },
  ],
}

async function checkWriteControls(level, canWrite) {
  for (const control of WRITE_CONTROLS[level]) {
    const count = await page.getByRole('button', control).count()
    if (canWrite) {
      assert.ok(count > 0, `有權限的帳號在${level}層應看到「${control.name}」`)
    } else {
      assert.equal(count, 0, `唯讀在${level}層不得出現「${control.name}」`)
    }
  }
}

/**
 * 實際走進範本庫的類別頁、系統頁與項次頁，逐層檢查寫入入口。
 * canWrite=true 用來證明比對本身有效（找得到），canWrite=false 才有意義。
 */
async function walkLibrary(canWrite) {
  await page.goto(`${base}/templates`)
  if (canWrite) {
    await page.getByRole('button', { name: '新增工程類別' }).waitFor()
  } else {
    await page.getByText('唯讀查看', { exact: true }).waitFor()
  }
  await page
    .getByRole('button', { name: /建築工程/ })
    .first()
    .waitFor()
  await checkWriteControls('library', canWrite)
  await page
    .getByRole('button', { name: /建築工程/ })
    .first()
    .click()
  await page.getByRole('heading', { level: 2, name: '建築工程' }).waitFor()
  await checkWriteControls('category', canWrite)
  await page
    .getByRole('button', { name: /電氣設備/ })
    .first()
    .click()
  await page.getByRole('heading', { level: 2, name: '電氣設備' }).waitFor()
  await checkWriteControls('system', canWrite)
  await page
    .getByRole('button', { name: /配電盤外觀檢查/ })
    .first()
    .click()
  await page
    .getByRole('heading', { level: 2, name: '配電盤外觀檢查' })
    .waitFor()
  await checkWriteControls('item', canWrite)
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

const PROJECT_IDS = {
  示範廠擴建機電工程: result.projects.B,
  示範大樓機電工程: result.projects.A,
}

/** 專案檢查表頁的「從範本挑」→ 從檢查表範本挑選加入（新頁面一次勾選多份）。 */
async function openApply(projectName) {
  await openMyProjects()
  const project = page.getByRole('row').filter({ hasText: projectName })
  await project.getByRole('link', { name: '開啟專案' }).click()
  await page.getByRole('link', { name: '檢查表', exact: true }).click()
  await page.getByRole('button', { name: '從範本挑', exact: true }).click()
  await page.getByRole('heading', { name: '從檢查表範本挑選加入' }).waitFor()
  assert.ok(page.url().includes(`/projects/${PROJECT_IDS[projectName]}/`))
}

/** 新範本頁沒有類別與系統的逐層選擇；電氣設備的範本在同一張表的同一組。 */
async function selectElectricalSystem() {
  await page.getByText('配電盤外觀檢查', { exact: true }).first().waitFor()
}

/** 勾選並加入；每份範本各送一次套用，回傳各次的回應狀態。 */
async function applySelected(titles) {
  for (const title of titles) {
    await page.getByRole('checkbox', { name: title, exact: true }).check()
  }
  const statuses = []
  const onResponse = (response) => {
    if (response.url().includes('apply-template')) {
      statuses.push(response.status())
    }
  }
  page.on('response', onResponse)
  await page
    .getByRole('button', { name: `加入 ${titles.length} 份檢查表` })
    .click()
  await page.getByText(`成功加入 ${titles.length} 份`).waitFor()
  page.off('response', onResponse)
  return statuses
}

try {
  await mkdir(screenshots, { recursive: true })
  await signIn('demo-office', 'DemoOffice2026')
  await openApply('示範廠擴建機電工程')
  await selectElectricalSystem()
  // 以前的「整個系統」＝電氣設備底下的兩份範本，現在改成兩個都勾。
  const applied = await applySelected(['配電盤外觀檢查', '接地電阻量測'])
  assert.deepEqual(applied, [201, 201])
  await page.getByRole('list', { name: '已加入的檢查表' }).getByText('配電盤外觀檢查').waitFor()
  await page.getByRole('list', { name: '已加入的檢查表' }).getByText('接地電阻量測').waitFor()
  await page.screenshot({
    path: path.join(screenshots, '07-template-system-applied.png'),
    fullPage: true,
  })

  const categories = await api('/template-categories')
  assert.equal(categories.status, 200)
  const category = categories.data.items.find(
    (item) => item.name === '建築工程',
  )
  const systems = await api(`/template-categories/${category.id}/systems`)
  const electrical = systems.data.items.find(
    (item) => item.name === '電氣設備',
  )
  const templatePage = await api(
    `/template-systems/${electrical.id}/templates`,
  )
  const resistance = templatePage.data.items.find(
    (item) => item.title === '接地電阻量測',
  )
  const resistancePoint = resistance.inspection_points[0]
  const resistanceField = resistancePoint.measurement_fields[0]
  assert.equal(
    resistancePoint.numeric_standard.measurement_field_id,
    resistanceField.id,
  )
  assert.equal(resistanceField.unit, 'Ω')
  assert.equal(resistancePoint.numeric_standard.unit, 'Ω')
  assert.equal(resistancePoint.numeric_standard.range_form, 'interval')
  const beforeDuplicate = await api(
    `/projects/${result.projects.B}/inspection-items`,
  )
  const duplicate = await api(
    `/projects/${result.projects.B}/inspection-items:apply-template`,
    'POST',
    { system_id: electrical.id },
  )
  assert.equal(duplicate.status, 409)
  assert.match(JSON.stringify(duplicate.data), /duplicate_name/)
  const afterDuplicate = await api(
    `/projects/${result.projects.B}/inspection-items`,
  )
  assert.equal(
    afterDuplicate.data.items.length,
    beforeDuplicate.data.items.length,
  )

  await openApply('示範大樓機電工程')
  await selectElectricalSystem()
  assert.deepEqual(await applySelected(['接地電阻量測']), [201])
  // 新清單預設不帶項目內容；要核對標準與實測欄綁定就明確要 include=points。
  const copiedItems = await api(
    `/projects/${result.projects.A}/inspection-items?include=points`,
  )
  const copiedResistance = copiedItems.data.items.find(
    (item) => item.title === '接地電阻量測',
  )
  const copiedPoint = copiedResistance.inspection_points[0]
  assert.equal(
    copiedPoint.numeric_standard.measurement_field_id,
    copiedPoint.measurement_fields[0].id,
  )
  assert.equal(copiedPoint.measurement_fields[0].unit, 'Ω')

  await signIn('admin', 'DemoAdmin2026')
  // 「存成範本」在檢查表編輯頁最下面的「放進範本庫」：選分類、系統與名稱。
  await page
    .getByRole('navigation', { name: '管理功能' })
    .getByRole('link', { name: '全部專案', exact: true })
    .click()
  await page
    .getByRole('link', { name: '示範廠擴建機電工程', exact: true })
    .click()
  await page.getByRole('link', { name: '檢查表', exact: true }).click()
  await page.getByRole('link', { name: '接地電阻量測', exact: true }).click()
  const saveAsTemplate = page.getByRole('button', {
    name: '將「接地電阻量測」存成範本',
  })
  await saveAsTemplate.click()
  const saveDialog = page.getByRole('group', { name: /存成範本/ })
  await saveDialog.getByLabel('放進哪個分類').selectOption({ label: '建築工程' })
  await saveDialog.getByLabel('放進哪個系統').selectOption({ label: '電氣設備' })
  await saveDialog.getByRole('button', { name: '存成範本', exact: true }).click()
  await saveDialog
    .getByRole('alert')
    .getByText(/已有「接地電阻量測」|同名/)
    .waitFor()
  await page.screenshot({
    path: path.join(screenshots, '08-template-name-conflict.png'),
    fullPage: true,
  })
  // 同名被擋下，範本庫沒有新增任何範本。
  const templatesBefore = await api(
    `/template-systems/${electrical.id}/templates`,
  )
  // 換個名稱就能存；成功要說去處並附「到範本庫查看」，再清掉這份測試資料。
  await saveDialog.getByLabel('範本名稱').fill('接地電阻量測（專案存回）')
  await saveDialog.getByRole('button', { name: '存成範本', exact: true }).click()
  await page
    .getByText('已將「接地電阻量測（專案存回）」存入「建築工程 / 電氣設備」。')
    .waitFor()
  await page.getByRole('link', { name: '到範本庫查看' }).waitFor()
  const templatesAfter = await api(
    `/template-systems/${electrical.id}/templates`,
  )
  assert.equal(
    templatesAfter.data.items.length,
    templatesBefore.data.items.length + 1,
  )
  const savedTemplate = templatesAfter.data.items.find(
    (item) => item.title === '接地電阻量測（專案存回）',
  )
  assert.ok(savedTemplate, 'saved template should be listed in the system')
  assert.equal((await api(`/templates/${savedTemplate.id}`, 'DELETE')).status, 204)

  // 先以範本管理者確認上述比對在每一層都找得到寫入入口，唯讀檢查才不是空斷言。
  await signIn('demo-template-manager', 'DemoTemplate2026')
  await walkLibrary(true)

  await signIn('demo-consultant', 'DemoConsultant2026')
  const externalProjectCards = page.getByRole('row')
  await openMyProjects()
  const externalProject = externalProjectCards.filter({
    hasText: '示範廠擴建機電工程',
  })
  await externalProject.getByRole('link', { name: '開啟專案' }).waitFor()
  await externalProject.getByRole('link', { name: '套用範本' }).waitFor({
    state: 'detached',
  })
  assert.equal(
    await page.getByRole('link', { name: '檢查表範本', exact: true }).count(),
    0,
  )
  // 專案查閱人員沒有「範本」導覽，但直接開網址可唯讀查看範本庫：
  // 走進類別、系統與項次頁，看得到內容，且每一層都沒有寫入入口。
  await walkLibrary(false)
  assert.equal(await page.getByRole('heading', { name: '無權限' }).count(), 0)
  await page
    .getByRole('navigation')
    .getByRole('link', { name: '我的專案', exact: true })
    .click()
  await page.waitForURL(`${base}/projects`)
  await page.getByRole('heading', { name: '我的專案' }).waitFor()
  const homeProject = page.getByRole('row').filter({
    hasText: '示範廠擴建機電工程',
  })
  await homeProject.getByRole('link', { name: '開啟專案' }).waitFor()
  await page.goto(
    `${base}/projects/${result.projects.B}/checklists/library`,
  )
  await page.getByRole('heading', { name: '從檢查表範本挑選加入' }).waitFor()
  // 專案查閱人員沒有「套用範本」權：專案內的範本清單回 403，畫面說明原因、
  // 沒有加入入口；範本庫本身仍可在「檢查表範本」頁唯讀瀏覽（上面已走過）。
  await page.getByText('你沒有修改此專案查核項目的權限。').waitFor()
  await page.getByText('沒有權限查看檢查表範本').waitFor()
  assert.equal(
    (await api(`/projects/${result.projects.B}/templates`)).status,
    403,
  )
  assert.equal(
    await page.getByRole('button', { name: /^加入 \d+ 份檢查表$/ }).count(),
    0,
  )
  assert.equal(await api('/template-categories').then((r) => r.status), 200)
  const deniedWrite = await api('/template-categories', 'POST', {
    name: '不應建立的外部範本類別',
  })
  assert.equal(deniedWrite.status, 403)
  const deniedApply = await api(
    `/projects/${result.projects.B}/inspection-items:apply-template`,
    'POST',
    { system_id: electrical.id },
  )
  assert.equal(deniedApply.status, 403)

  await signIn('demo-field-b', 'DemoFieldB2026')
  // TPL-R09：任一專案成員可讀範本庫，但不能寫入。
  assert.equal((await api('/template-categories')).status, 200)
  assert.equal(
    (await api('/template-categories', 'POST', { name: '不該建立' })).status,
    403,
  )

  // IP-AC23～26：真 API 保留草稿，UI 停用、過濾與恢復，兩種外觀留證。
  await signIn('admin', 'DemoAdmin2026')
  const itemBase = `/projects/${result.projects.B}/inspection-items`
  const uiItemBase = `/projects/${result.projects.B}/checklists`
  const activationItems = await api(itemBase)
  assert.equal(activationItems.status, 200)
  const activationItem = activationItems.data.items.find(
    (item) => item.title === '接地電阻量測',
  )
  assert.ok(activationItem, 'fixture must contain the item applied above')
  // 測試產物跟隨隔離工作目錄，交付時再複製到指定位置。
  const shots = path.join(work, 'screenshots', 'project-items')
  await mkdir(shots, { recursive: true })
  const activationZones = await api(`/projects/${result.projects.B}/zones`)
  assert.equal(activationZones.status, 200)
  assert.ok(activationZones.data.items.length > 0)
  const activationZoneId = activationZones.data.items[0].id
  const originalAppearance = (await api('/auth/me')).data.appearance
  assert.equal(
    (await api('/auth/me', 'PATCH', { appearance: 'system' })).status,
    200,
  )
  for (const [width, scheme] of [
    [1280, 'light'],
    [360, 'dark'],
  ]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.emulateMedia({ colorScheme: scheme })
    assert.equal(
      (await api('/auth/me', 'PATCH', { appearance: scheme })).status,
      200,
    )
    // 現有查驗單用到這張檢查表：開一張草稿單，停用前後都不能被動到。
    const opened = await api(
      `/projects/${result.projects.B}/inspection-tasks:create-batch`,
      'POST',
      {
        mode: 'DRAFT',
        rows: [
          {
            name: `保留停用項目 ${width}`,
            inspection_type: 'TEST',
            system: { name: 'DEMO' },
            checklist_id: activationItem.id,
            locations: [{ zone_id: activationZoneId }],
          },
        ],
      },
      { 'Idempotency-Key': crypto.randomUUID() },
    )
    assert.equal(opened.status, 201, JSON.stringify(opened.data))
    const taskPath = `/inspection-tasks/${opened.data.items[0].sheet.id}`
    const beforeActivation = await api(taskPath)
    await page.goto(`${base}${uiItemBase}`)
    await page.waitForFunction(
      (theme) => document.documentElement.dataset.theme === theme,
      scheme,
    )
    const rowButton = (name) =>
      page.getByRole('button', { name: `${name}：${activationItem.title}` })
    await rowButton('停用').click()
    const confirmation = page.getByRole('group', {
      name: `停用「${activationItem.title}」？`,
    })
    await confirmation.getByText(/既有紀錄不受影響/).waitFor()
    // 停用可以恢復，確認鈕是一般按鈕，不是紅色。
    assert.doesNotMatch(
      await confirmation
        .getByRole('button', { name: '停用檢查表' })
        .getAttribute('class'),
      /danger/,
    )
    await page.screenshot({
      path: path.join(shots, `${width}-${scheme}-confirm.png`),
      fullPage: true,
    })
    const deactivation = page.waitForResponse((r) =>
      r.url().endsWith(':deactivate'),
    )
    await confirmation.getByRole('button', { name: '停用檢查表' }).click()
    assert.equal((await deactivation).status(), 200)
    const summary = page.getByText('已停用（1 份）', { exact: true })
    await summary.waitFor()
    await summary.click()
    await rowButton('恢復').waitFor()
    await page.screenshot({
      path: path.join(shots, `${width}-${scheme}-inactive.png`),
      fullPage: true,
    })
    // 既有查驗單完全不變。
    assert.deepEqual((await api(taskPath)).data, beforeActivation.data)
    // 停用的檢查表只能先恢復才能改。
    await page.goto(`${base}${uiItemBase}/${activationItem.id}`)
    await page
      .getByText('檢查表已停用，請先恢復再修改。', { exact: true })
      .waitFor()
    assert.equal(
      await page.getByRole('button', { name: '儲存檢查表' }).isDisabled(),
      true,
    )
    // 新開單選到停用的檢查表會被伺服器擋下，不會留下半張單。
    const rejectedNew = await api(
      `/projects/${result.projects.B}/inspection-tasks:create-batch`,
      'POST',
      {
        mode: 'DRAFT',
        rows: [
          {
            name: '不可新增停用選項',
            inspection_type: 'TEST',
            system: { name: 'DEMO' },
            checklist_id: activationItem.id,
            locations: [{ zone_id: activationZoneId }],
          },
        ],
      },
      { 'Idempotency-Key': crypto.randomUUID() },
    )
    assert.equal(rejectedNew.status, 409, JSON.stringify(rejectedNew.data))
    assert.deepEqual((await api(taskPath)).data, beforeActivation.data)

    await page.goto(`${base}${uiItemBase}`)
    await page.getByText('已停用（1 份）', { exact: true }).click()
    const [reactivation] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(':activate')),
      rowButton('恢復').click(),
    ])
    assert.equal(reactivation.status(), 200)
    await rowButton('停用').waitFor()
    assert.equal(
      await page.getByText('已停用（1 份）', { exact: true }).count(),
      0,
    )
    await page.screenshot({
      path: path.join(shots, `${width}-${scheme}-restored.png`),
      fullPage: true,
    })
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    )
  }
  assert.equal(
    (await api('/auth/me', 'PATCH', { appearance: originalAppearance }))
      .status,
    200,
  )

  process.stdout.write(
    JSON.stringify(
      {
        result: 'PASS',
        activation: 'filtering, draft dispatch and restoration verified',
        browser: 'Google Chrome via Playwright',
        wholeSystem: 'two items applied from the demo-office project route',
        singleItem: 'bound numeric field and unit applied from the UI',
        duplicate: 'real API returned 409 without partial writes',
        saveConflict: 'real API conflict visible in the Admin UI',
        external: 'library readable; template write and project apply denied',
        memberRead: 'any project member can read the library; writes denied',
      },
      null,
      2,
    ) + '\n',
  )
} catch (error) {
  await writeFile(
    path.join(work, '717-browser-failure.txt'),
    await page.locator('body').innerText(),
  )
  await page.screenshot({
    path: path.join(work, '717-browser-failure.png'),
    fullPage: true,
  })
  throw error
} finally {
  await browser.close()
}
