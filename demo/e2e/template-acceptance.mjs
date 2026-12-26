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
const planningMeasurements = []
const planningButtonStates = []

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

async function api(pathname, method = 'GET', body) {
  return page.evaluate(
    async ({ pathname, method, body }) => {
      const response = await fetch(`/api/v1${pathname}`, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return {
        status: response.status,
        data: await response.json().catch(() => null),
      }
    },
    { pathname, method, body },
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

async function openApply(projectName) {
  await openMyProjects()
  const project = page.getByRole('row').filter({ hasText: projectName })
  await project.getByRole('link', { name: '套用範本' }).click()
  await page.getByRole('heading', { name: '套用範本到專案' }).waitFor()
}

async function selectElectricalSystem() {
  await page.getByRole('button', { name: '建築工程' }).click()
  await page.getByRole('button', { name: '電氣設備' }).click()
  await page
    .getByRole('heading', {
      name: '套用範本：電氣設備',
    })
    .waitFor()
}

try {
  await mkdir(screenshots, { recursive: true })
  await signIn('demo-office', 'DemoOffice2026')
  await openApply('示範廠擴建機電工程')
  await selectElectricalSystem()
  await page.getByRole('radio', { name: /整個系統/ }).check()
  await page.getByRole('button', { name: '套用至專案' }).click()
  const applyResponse = page.waitForResponse((response) =>
    response.url().includes('apply-template'),
  )
  await page.getByRole('button', { name: '確認套用' }).click()
  const appliedResponse = await applyResponse
  assert.equal(appliedResponse.status(), 201)
  const applyResult = await appliedResponse.json()
  assert.equal(applyResult.length, 2)
  await page.getByText('已新增 2 個項目到').waitFor()
  await page.getByText('配電盤外觀檢查').waitFor()
  await page.getByText('接地電阻量測', { exact: true }).waitFor()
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

  await openMyProjects()
  const projectA = page.getByRole('row').filter({
    hasText: '示範大樓機電工程',
  })
  await projectA.getByRole('link', { name: '套用範本' }).click()
  await page.getByRole('heading', { name: '套用範本到專案' }).waitFor()
  await selectElectricalSystem()
  await page
    .getByRole('radio', {
      name: '單一項目：接地電阻量測',
    })
    .check()
  const singleApplyResponse = page.waitForResponse((response) =>
    response.url().includes('apply-template'),
  )
  await page.getByRole('button', { name: '套用至專案' }).click()
  assert.equal((await singleApplyResponse).status(), 201)
  await page.getByText('已新增 1 個項目到').waitFor()
  await page.getByText('接地電阻量測', { exact: true }).waitFor()
  const copiedItems = await api(
    `/projects/${result.projects.A}/inspection-items`,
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
  await page
    .getByRole('navigation', { name: '管理功能' })
    .getByRole('link', { name: '全部專案', exact: true })
    .click()
  await page
    .getByRole('link', { name: '示範廠擴建機電工程', exact: true })
    .click()
  await page.getByRole('link', { name: '檢查表', exact: true }).click()
  await page.getByRole('link', { name: '從範本新增查核項目' }).click()
  await page.getByRole('heading', { name: '套用範本到專案' }).waitFor()
  const sourceItem = page.locator('.tpl-project-items li').filter({
    hasText: '接地電阻量測',
  })
  await sourceItem.getByRole('button', { name: '存為範本' }).click()
  await page.getByRole('button', { name: '建築工程' }).click()
  await page.getByRole('button', { name: '電氣設備' }).click()
  await page.getByRole('button', { name: '存入這個系統' }).click()
  await page
    .getByRole('alert')
    .getByText(/已有「接地電阻量測」/)
    .waitFor()
  await page.screenshot({
    path: path.join(screenshots, '08-template-name-conflict.png'),
    fullPage: true,
  })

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
  await page.getByRole('heading', { name: '套用範本到專案' }).waitFor()
  // 專案查閱人員只能唯讀瀏覽：先選到系統，再確認沒有套用入口並說明原因。
  await selectElectricalSystem()
  await page.getByText('你沒有修改此專案查核項目的權限。').waitFor()
  assert.equal(
    await page.getByRole('button', { name: '套用至專案' }).count(),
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
  const planningShots = path.join(work, 'screenshots', 'planning')
  await mkdir(planningShots, { recursive: true })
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
    const planName = `停用選單驗收 ${width}`
    const plan = await api(
      `/projects/${result.projects.B}/inspection-plans`,
      'POST',
      {
        name: planName,
      },
    )
    assert.equal(plan.status, 201)
    const draft = await api(
      `/inspection-plans/${plan.data.id}/tasks`,
      'POST',
      {
        name: `保留停用項目 ${width}`,
        item_ids: [activationItem.id],
        zone_id: activationZoneId,
      },
    )
    assert.equal(draft.status, 201, JSON.stringify(draft.data))
    const taskPath = `/inspection-tasks/${draft.data.id}`
    const beforeActivation = await api(taskPath)
    await page.goto(`${base}${uiItemBase}`)
    await page.waitForFunction(
      (theme) => document.documentElement.dataset.theme === theme,
      scheme,
    )
    const itemRow = page.getByRole('row').filter({
      has: page.getByRole('link', {
        name: `修改「${activationItem.title}」`,
        exact: true,
      }),
    })
    await itemRow
      .getByRole('button', { name: `刪除「${activationItem.title}」` })
      .click()
    const blocked = itemRow.getByRole('group', { name: '無法刪除查核項目' })
    await blocked.getByRole('button', { name: '停用這個項目' }).waitFor()
    await page.screenshot({
      path: path.join(shots, `${width}-${scheme}-panel.png`),
      fullPage: true,
    })
    await blocked.getByRole('button', { name: '停用這個項目' }).click()
    const confirmation = itemRow.getByRole('group', { name: '停用查核項目' })
    await confirmation.getByText(/既有任務與查核紀錄不受影響/).waitFor()
    await page.screenshot({
      path: path.join(shots, `${width}-${scheme}-confirm.png`),
      fullPage: true,
    })
    const deactivation = page.waitForResponse((r) =>
      r.url().endsWith(':deactivate'),
    )
    await confirmation.getByRole('button', { name: '確認停用' }).click()
    assert.equal((await deactivation).status(), 200)
    const summary = page.getByText('已停用（1）', { exact: true })
    await summary.waitFor()
    assert.equal(
      await page
        .getByRole('link', {
          name: `修改「${activationItem.title}」`,
          exact: true,
        })
        .count(),
      0,
    )
    await summary.click()
    await page
      .getByRole('button', { name: `恢復「${activationItem.title}」` })
      .waitFor()
    await page.screenshot({
      path: path.join(shots, `${width}-${scheme}-inactive.png`),
      fullPage: true,
    })
    assert.deepEqual((await api(taskPath)).data, beforeActivation.data)
    await page.goto(`${base}${uiItemBase}/${activationItem.id}`)
    await page
      .getByText('此查核項目已停用，請先在已停用清單恢復。', { exact: true })
      .waitFor()
    assert.equal(
      await page.getByRole('button', { name: '儲存變更' }).isDisabled(),
      true,
    )
    const rejectedNew = await api(
      `/inspection-plans/${plan.data.id}/tasks`,
      'POST',
      {
        name: '不可新增停用選項',
        item_ids: [activationItem.id],
        zone_id: activationZoneId,
      },
    )
    assert.equal(rejectedNew.status, 409)
    if (width === 360) {
      await page
        .getByRole('button', {
          name: /切換專案頁面/,
        })
        .click()
    }
    await page.getByRole('link', { name: '查核計畫', exact: true }).click()
    const activationPlanButton = page
      .locator('.plan-list')
      .getByRole('link', { name: new RegExp(planName) })
    await activationPlanButton.waitFor()
    const activationPlanLabel = await activationPlanButton.innerText()
    assert.equal(
      activationPlanLabel.replace(/\s/g, ''),
      planName.replace(/\s/g, ''),
    )
    assert.match(
      await activationPlanButton.locator('xpath=ancestor::tr').innerText(),
      /草稿/,
    )
    process.stdout.write(JSON.stringify({ activationPlanLabel }) + '\n')
    // IP-AC27～29：沿站內入口走過六種獨立頁，以真 Chrome 留證。
    const planningShot = async (name) => {
      await page.getByText('載入中…', { exact: true }).waitFor({
        state: 'hidden',
      })
      const itemEdit = page.getByRole('button', {
        name: '修改查核項目',
        exact: true,
      })
      const buttonState = () =>
        itemEdit.evaluate((el) => ({
          classes: el.className,
          hovered: el.matches(':hover'),
          focused: el === document.activeElement,
          focusVisible: el.matches(':focus-visible'),
          textDecorationLine: getComputedStyle(el).textDecorationLine,
          textButton: el.classList.contains('btn-text'),
          background: getComputedStyle(el).backgroundColor,
          outline: getComputedStyle(el).outlineStyle,
        }))
      const before = name === 'task-detail' ? await buttonState() : null
      // 中性截圖移開指標並清掉按鈕焦點，避免把互動態誤當一般樣式。
      const neutralize = async () => {
        await page.mouse.move(0, 0)
        await page.evaluate(() => {
          const active = document.activeElement
          if (active instanceof HTMLElement && active.matches('button,.btn')) {
            active.blur()
          }
        })
      }
      await neutralize()
      // 沿用主題驗收的字型與兩個 frame 等待，不在字型或版面更新中拍照。
      const settled = async () => {
        await page.evaluate(() => document.fonts.ready)
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            }),
        )
      }
      await settled()
      if (before) {
        const settleButton = async () =>
          page.waitForFunction(
            (element) => element.getAnimations().length === 0,
            await itemEdit.elementHandle(),
          )
        await settleButton()
        const neutral = await buttonState()
        await itemEdit.hover()
        await settleButton()
        const hover = await buttonState()
        if (neutral.textButton) {
          assert.equal(hover.background, neutral.background)
          assert.match(hover.textDecorationLine, /underline/)
        } else {
          assert.notEqual(hover.background, neutral.background)
        }
        await neutralize()
        await settleButton()
        await itemEdit.focus()
        const focus = await buttonState()
        assert.equal(focus.background, neutral.background)
        await neutralize()
        await settled()
        planningButtonStates.push({
          width,
          scheme,
          before,
          neutral,
          hover,
          focus,
          screenshot: await buttonState(),
        })
      }
      const root = page
        .locator(
          'section[aria-labelledby="planning-heading"], ' +
            'section[aria-labelledby^="task-"]',
        )
        .first()
      const measurement = await root.evaluate((root) => {
        const visible = (el) =>
          el.getClientRects().length > 0 &&
          getComputedStyle(el).visibility !== 'hidden'
        const controls = [...root.querySelectorAll('button,.btn')]
          .filter(visible)
          .filter((el) => !el.closest('[role="dialog"]'))
          .map((el) => ({
            text: el.textContent.trim(),
            classes: el.className,
            height: el.getBoundingClientRect().height,
            fontWeight: Number(getComputedStyle(el).fontWeight),
            kind: el.classList.contains('planning-plan-link')
              ? 'row-link'
              : el.classList.contains('btn-primary')
                ? 'primary'
                : el.classList.contains('btn-danger-outline')
                  ? 'danger-outline'
                  : el.classList.contains('btn-emphasis')
                    ? 'emphasis'
                    : el.classList.contains('btn-text')
                      ? 'tertiary'
                      : el.classList.contains('segmented-filter-option') &&
                          el.getAttribute('aria-pressed') === 'true'
                        ? 'selected-segment'
                        : el.classList.contains('btn-danger')
                          ? 'danger'
                          : 'secondary',
          }))
        return {
          primaryCount: controls.filter((el) => el.kind === 'primary').length,
          solidDangerCount: controls.filter((el) => el.kind === 'danger')
            .length,
          horizontalOverflow:
            document.documentElement.scrollWidth > innerWidth,
          controls,
        }
      })
      assert.ok(measurement.primaryCount <= 1)
      assert.equal(measurement.solidDangerCount, 0)
      assert.equal(measurement.horizontalOverflow, false)
      for (const control of measurement.controls) {
        if (control.kind === 'primary') {
          assert.ok(control.height >= 48, JSON.stringify(control))
          assert.equal(control.fontWeight, 700)
        } else if (control.kind === 'selected-segment') {
          assert.ok(control.height >= 44, JSON.stringify(control))
          assert.equal(control.fontWeight, 700)
        } else {
          if (control.kind === 'secondary') {
            assert.equal(
              Math.round(control.height),
              44,
              JSON.stringify(control),
            )
            assert.equal(control.fontWeight, 500)
          } else {
            // 文字鈕與 main 的 2px 外框變體字重 600，高度至少 44px。
            assert.ok(control.height >= 44, JSON.stringify(control))
            if (control.kind !== 'row-link') {
              assert.equal(control.fontWeight, 600)
            }
          }
        }
      }
      planningMeasurements.push({
        width,
        scheme,
        page: name,
        url: page.url(),
        ...measurement,
      })
      await page.evaluate(() => scrollTo(0, 0))
      await page.screenshot({
        path: path.join(planningShots, `${width}-${scheme}-${name}.png`),
        fullPage: true,
        animations: 'disabled',
      })
    }
    await planningShot('plan-list')
    await page.getByRole('link', { name: '新增查核計畫', exact: true }).click()
    await page.getByLabel('計畫名稱', { exact: false }).waitFor()
    await planningShot('plan-new')
    await page
      .getByLabel('計畫名稱', { exact: false })
      .fill(`獨立頁計畫 ${width}`)
    await page
      .getByRole('button', { name: '新增查核計畫', exact: true })
      .click()
    await page
      .getByRole('heading', {
        name: `獨立頁計畫 ${width}`,
        exact: true,
      })
      .waitFor()
    await page.getByText(/已新增查核計畫，接著新增查核任務。/).waitFor()
    await page.waitForFunction(() => history.state?.usr == null)
    await page.reload()
    assert.equal(
      await page.getByText(/已新增查核計畫，接著新增查核任務。/).count(),
      0,
    )
    await page.goBack()
    await activationPlanButton.waitFor()
    await activationPlanButton.click()
    await page.getByRole('heading', { name: planName, exact: true }).waitFor()
    const taskRow = page.getByRole('link', {
      name: `保留停用項目 ${width}`,
      exact: true,
    })
    const taskRowBox = await taskRow.boundingBox()
    const taskRowStyle = await taskRow.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        height: style.height,
        minHeight: style.minHeight,
        display: style.display,
        visibility: style.visibility,
        clientHeight: element.clientHeight,
        offsetHeight: element.offsetHeight,
      }
    })
    process.stdout.write(
      JSON.stringify({ width, taskRowBox, taskRowStyle }) + '\n',
    )
    assert.ok(taskRowBox && taskRowBox.height >= 44)
    await planningShot('plan-detail')
    await page.getByRole('button', { name: '＋ 新增任務' }).click()
    await page.getByRole('button', { name: '新增草稿查核任務' }).waitFor()
    await planningShot('task-new')
    const taskForm = page.locator('[data-error-context="task"]')
    assert.equal(
      await taskForm.locator(`input[value="${activationItem.id}"]`).count(),
      0,
    )
    await taskForm.getByRole('button', { name: '取消', exact: true }).click()
    await page
      .getByRole('link', { name: `保留停用項目 ${width}`, exact: true })
      .click()
    await page.getByRole('button', { name: '修改地點', exact: true }).waitFor()
    await planningShot('task-detail')
    const draftArticle = page.locator('article').filter({
      has: page.getByRole('heading', {
        name: new RegExp(`保留停用項目 ${width}`),
      }),
    })
    await draftArticle.getByRole('button', { name: '修改查核項目' }).click()
    const retainedInput = page
      .locator('[data-error-context="items"]')
      .locator(`input[value="${activationItem.id}"]`)
    assert.equal(await retainedInput.isChecked(), true)
    await planningShot('task-edit-items')
    await page.reload()
    assert.equal(await retainedInput.isChecked(), true)
    await page
      .locator('form')
      .getByRole('button', { name: '取消', exact: true })
      .click()
    await page.getByRole('button', { name: '修改地點', exact: true }).click()
    const locationForm = page.locator('[data-error-context="location"]')
    await locationForm.getByLabel('補充地點').waitFor()
    await planningShot('task-edit')
    await locationForm.getByLabel('補充地點').fill(`北側 ${width}`)
    await locationForm.getByRole('button', { name: '儲存地點' }).click()
    await page.getByText(/已更新任務地點。/).waitFor()
    assert.equal((await api(taskPath)).data.location_text, `北側 ${width}`)
    await page
      .getByRole('button', { name: '指定建議指派人', exact: true })
      .click()
    await page.locator('[data-error-context="assignee"]').waitFor()
    await planningShot('task-edit-assignee')
    await page
      .locator('form')
      .getByRole('button', { name: '取消', exact: true })
      .click()

    assert.equal((await api(`${taskPath}:dispatch`, 'POST')).status, 200)
    if (width === 1280) {
      const planningBase = `/projects/${result.projects.B}/sheets/planning`
      const pagePath = `${planningBase}/${plan.data.id}`
      const taskPage = `${pagePath}/tasks/${draft.data.id}`
      await page.goto(`${base}${taskPage}`)
      await page.getByText(/任務已派出，不能更換查核項目/).waitFor()
      await planningShot('task-dispatched')
      assert.equal(
        (await api(`/inspection-plans/${plan.data.id}:archive`, 'POST'))
          .status,
        200,
      )
      await page.goto(`${base}${pagePath}`)
      await page
        .getByText(/計畫已封存。恢復計畫後才能新增、修改或派出任務。/)
        .waitFor()
      await planningShot('plan-archived')
      assert.equal(
        (await api(`/inspection-plans/${plan.data.id}:unarchive`, 'POST'))
          .status,
        200,
      )
      let failDetail = true
      const detailApi = `**/api/v1/inspection-plans/${plan.data.id}`
      await page.route(detailApi, async (route) => {
        if (failDetail && route.request().method() === 'GET') {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'unavailable' } }),
          })
        } else await route.continue()
      })
      await page.goto(`${base}${taskPage}`)
      await page.getByRole('alert').waitFor()
      await page.getByRole('button', { name: '重新載入' }).waitFor()
      await planningShot('load-error')
      failDetail = false
      await page.getByRole('button', { name: '重新載入' }).click()
      await page
        .getByRole('heading', {
          name: new RegExp(`保留停用項目 ${width}`),
          level: 2,
        })
        .waitFor()
      await page.unroute(detailApi)
    }

    await page.goto(`${base}${uiItemBase}`)
    await page.getByText('已停用（1）', { exact: true }).click()
    await page
      .getByRole('button', { name: `恢復「${activationItem.title}」` })
      .click()
    // 一起等待點擊與回應，讓任一失敗都進入下方的畫面／文字證據保存。
    const [reactivation] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(':activate')),
      page.getByRole('button', { name: '確認恢復' }).click(),
    ])
    assert.equal(reactivation.status(), 200)
    await page
      .getByRole('link', {
        name: `修改「${activationItem.title}」`,
        exact: true,
      })
      .waitFor()
    assert.equal(
      await page.getByText('已停用（1）', { exact: true }).count(),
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

  await writeFile(
    path.join(work, 'planning-theme-measurements.json'),
    JSON.stringify(planningMeasurements, null, 2) + '\n',
  )
  await writeFile(
    path.join(work, 'planning-button-states.json'),
    JSON.stringify(planningButtonStates, null, 2) + '\n',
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
