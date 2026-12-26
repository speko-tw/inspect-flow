#!/usr/bin/env node
/* global document, window, getComputedStyle */
// @ts-nocheck — Playwright 與 DOM 物件由本檔實跑把關。
// 共用元件的真瀏覽器檢查（#1305）：
//  1. 底部操作列的 DOM 順序＝視覺順序＝Tab 順序：電腦直排主要在最上面、
//     Tab 先到；手機橫排退出在左、主要在右；全頁沒有正 tabindex。
//  2. 可換行多選晶片遇 40 字名稱在 360／375 不撐破整頁，完整名稱保留、
//     高度 ≥ 44、鍵盤焦點環 ≥ 3px。
// 用法（在 frontend/ 下）：node scripts/layout-audit/shared-components.mjs
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'

import {
  auditPage,
  frontendRoot,
  launchBrowser,
  newAuditPage,
} from './lib.mjs'

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function startVite() {
  const port = await freePort()
  // 直接用 node 執行 vite：經過 npx 會多一層程序，結束時殺不到真正的伺服器。
  const child = spawn(
    process.execPath,
    [
      path.join(frontendRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: frontendRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let log = ''
  child.stdout.on('data', (chunk) => (log += chunk))
  child.stderr.on('data', (chunk) => (log += chunk))
  const stop = () => {
    if (child.exitCode === null) child.kill('SIGTERM')
  }
  // 無論正常結束、例外或 Ctrl-C，都要把自己開的伺服器關掉。
  process.on('exit', stop)
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      stop()
      process.exit(130)
    })
  }
  const base = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 60_000
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`vite 啟動失敗：\n${log}`)
    }
    try {
      const response = await fetch(
        `${base}/src/components/showcase/index.html`,
      )
      if (response.ok) break
    } catch {
      /* 還沒起來 */
    }
    if (Date.now() > deadline) {
      stop()
      throw new Error(`vite 60 秒內沒有起來：\n${log}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return { base, stop }
}

function readFixture(relativePath) {
  return JSON.parse(
    readFileSync(path.join(frontendRoot, relativePath), 'utf8'),
  )
}

const LONG = '示範位置'.repeat(10)
// 驗收可重用 heavy wrapper 外啟動的 direct Vite，避免 server 佔 heavy slot。
const externalBase = process.env.SHARED_COMPONENTS_BASE_URL?.replace(
  /\/+$/,
  '',
)
const { base, stop } = externalBase
  ? { base: externalBase, stop: () => {} }
  : await startVite()
const browser = await launchBrowser()
let failed = 0
const check = (ok, note) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${note}`)
}
try {
  for (const theme of ['light', 'dark']) {
    for (const width of [1440, 375, 360]) {
      const { context, page } = await newAuditPage(browser, { width, theme })
      await page.goto(
        `${base}/src/components/showcase/index.html?theme=${theme}`,
      )
      await page.waitForSelector('[data-showcase="bottom-bar"]')
      const where = `${width}px ${theme}`
      // 1. 底部列順序
      const bar = page.locator('[data-bottom-bar][data-stacked]').first()
      await bar.scrollIntoViewIfNeeded()
      const boxes = await bar.evaluate((element) =>
        [...element.querySelectorAll('button')]
          .filter((button) => button.getBoundingClientRect().height > 0)
          .map((button) => {
            const r = button.getBoundingClientRect()
            return {
              text: button.textContent.trim(),
              primary: button.classList.contains('btn-primary'),
              x: r.x,
              y: r.y,
            }
          }),
      )
      const ascending = (key) =>
        boxes.every((box, i) => i === 0 || box[key] > boxes[i - 1][key] + 1)
      if (width >= 641) {
        check(
          boxes.length >= 2 && boxes[0].primary && ascending('y'),
          `電腦直排 ${where}：DOM 順序由上到下、主要鈕在最上面（${boxes.map((b) => b.text).join('→')}）`,
        )
      } else {
        check(
          boxes.length === 2 && boxes[1].primary && ascending('x'),
          `手機橫排 ${where}：退出在左、主要在右（${boxes.map((b) => b.text).join('→')}）`,
        )
      }
      // 真的按 Tab：焦點順序要等於視覺順序
      const buttons = bar.locator('button:visible')
      await buttons.first().focus()
      const seen = []
      for (let i = 0; i < boxes.length; i += 1) {
        seen.push(
          await page.evaluate(() => {
            const r = document.activeElement.getBoundingClientRect()
            return {
              text: document.activeElement.textContent.trim(),
              x: r.x,
              y: r.y,
            }
          }),
        )
        await page.keyboard.press('Tab')
      }
      check(
        JSON.stringify(seen.map((s) => s.text)) ===
          JSON.stringify(boxes.map((b) => b.text)) &&
          seen.every(
            (s, i) =>
              i === 0 ||
              (width >= 641 ? s.y > seen[i - 1].y : s.x > seen[i - 1].x),
          ),
        `Tab 順序 ${where}：${seen.map((s) => s.text).join('→')} 與視覺順序一致`,
      )
      const positive = await page.evaluate(
        () =>
          document.querySelectorAll(
            '[tabindex]:not([tabindex="0"]):not([tabindex="-1"])',
          ).length,
      )
      check(positive === 0, `沒有正 tabindex ${where}`)
      await context.close()
    }
  }
  // 2. 可換行多選晶片遇長名稱
  for (const theme of ['light', 'dark']) {
    for (const width of [375, 360]) {
      const { context, page } = await newAuditPage(browser, { width, theme })
      await page.goto(
        `${base}/src/components/showcase/index.html?c=principles&theme=${theme}`,
      )
      await page.waitForSelector('[data-showcase="principles"]')
      const chip = page.locator('[class*="chipWrap"] button', {
        hasText: LONG,
      })
      await chip.scrollIntoViewIfNeeded()
      const m = await chip.evaluate((element) => {
        const r = element.getBoundingClientRect()
        const holder = element
          .closest('[class*="chipWrap"]')
          .getBoundingClientRect()
        return {
          width: r.width,
          height: r.height,
          holder: holder.width,
          page: document.documentElement.scrollWidth,
          viewport: window.innerWidth,
          text: element.textContent,
        }
      })
      const where = `${width}px ${theme}`
      check(
        m.page <= m.viewport,
        `長名稱不撐破整頁 ${where}：scrollWidth ${m.page}／視窗 ${m.viewport}`,
      )
      check(
        m.width <= m.holder + 0.5,
        `單顆寬度受限 ${where}：${Math.round(m.width)}／容器 ${Math.round(m.holder)}`,
      )
      check(m.text.includes(LONG), `完整名稱保留 ${where}`)
      check(
        m.height >= 44,
        `命中區高度 ≥ 44 ${where}：${Math.round(m.height)}`,
      )
      await chip.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      const ring = await page.evaluate(() => {
        const style = getComputedStyle(document.activeElement)
        return {
          width: parseFloat(style.outlineWidth),
          style: style.outlineStyle,
        }
      })
      check(
        ring.width >= 3 && ring.style !== 'none',
        `鍵盤焦點環 ≥ 3px ${where}：${ring.width}px ${ring.style}`,
      )
      // 版面量測：長名稱晶片自然換行不得被 R42-5 當成擠壓。
      const audit = await auditPage(page, { width, settleMs: 120 })
      const squeezed = audit.violations.filter(
        (violation) =>
          violation.rule === 'R42-5' && violation.message.includes('示範位置'),
      )
      check(
        squeezed.length === 0,
        `長名稱晶片不被 R42-5 當成擠壓 ${where}（違規 ${squeezed.length}）`,
      )
      await context.close()
    }
  }
  // 3. 電腦版固定底列只給表單與精靈；檢視頁電腦不固定、手機固定；
  //    內容短時底列不得蓋到後面的兄弟元素。
  for (const width of [1440, 375]) {
    const { context, page } = await newAuditPage(browser, {
      width,
      theme: 'light',
    })
    await page.goto(`${base}/src/components/showcase/index.html?c=sticky-view`)
    await page.waitForSelector('[data-bottom-bar]')
    const view = await page
      .locator('[data-bottom-bar]')
      .evaluate((element) => getComputedStyle(element).position)
    check(
      width >= 641 ? view === 'static' : view === 'sticky',
      `檢視頁底列 ${width}px：電腦不固定、手機固定（position=${view}）`,
    )
    for (const [mode, label] of [
      ['sticky-short', '內容短的表單'],
      ['sticky-view', '檢視頁'],
    ]) {
      await page.goto(`${base}/src/components/showcase/index.html?c=${mode}`)
      await page.waitForSelector('[data-after]')
      for (const scroll of [0, 1]) {
        await page.evaluate(
          (end) =>
            window.scrollTo(
              0,
              end ? document.documentElement.scrollHeight : 0,
            ),
          scroll,
        )
        await page.waitForTimeout(200)
        const gap = await page.evaluate(() => {
          const bar = document
            .querySelector('[data-bottom-bar]')
            .getBoundingClientRect()
          const after = document
            .querySelector('[data-after]')
            .getBoundingClientRect()
          return {
            barBottom: bar.bottom,
            afterTop: after.top,
            barTop: bar.top,
            afterBottom: after.bottom,
          }
        })
        // 底列與兄弟元素不得上下重疊（底列在上方，或完全在兄弟下方的固定位置不算蓋到內容時須分開）。
        const overlap =
          Math.min(gap.barBottom, gap.afterBottom) -
          Math.max(gap.barTop, gap.afterTop)
        // 捲到底時底列一定不得蓋到後面的兄弟元素；捲到頂時手機底列固定在視窗底、
        // 內容在它下面捲動是預期，所以只在電腦檢查。
        const mustNotOverlap = scroll === 1 || width >= 641
        check(
          !mustNotOverlap || overlap <= 0.5,
          `${label} ${width}px 捲動${scroll ? '到底' : '到頂'}：底列未蓋到後面的兄弟元素（重疊 ${Math.max(0, Math.round(overlap))}px）`,
        )
      }
    }
    await context.close()
  }
  // 3b. 電腦側欄版底列（直排、有說明行）：820／1024／1440 寬，原位、窄容器
  //     （320px）、有內距的容器（左右各 48px）都不得讓按鈕伸出底列或整頁橫捲。
  //     原因：data-has-note 設 flex-wrap: wrap，直排再 wrap 會把說明擠成左欄、
  //     按鈕被推到右邊溢出 108px（CI 的 photo-corrections 抓到，#1305）。
  for (const width of [820, 1024, 1440]) {
    const { context, page } = await newAuditPage(browser, {
      width,
      theme: 'light',
    })
    await page.goto(`${base}/src/components/showcase/index.html`)
    await page.waitForSelector('[aria-label="側欄操作"]')
    for (const [label, wrap] of [
      ['原位', null],
      ['窄容器 320px', 'width:320px'],
      ['有內距的容器', 'padding:0 48px'],
    ]) {
      const m = await page.evaluate((style) => {
        const bar = document.querySelector('[aria-label="側欄操作"]')
        if (style) {
          const box = document.createElement('div')
          box.id = 'audit-wrap'
          box.setAttribute('style', style)
          bar.parentElement.insertBefore(box, bar)
          box.appendChild(bar)
        }
        const b = bar.getBoundingClientRect()
        const buttons = [...bar.querySelectorAll('button')]
          .filter((x) => x.getBoundingClientRect().width > 0)
          .map((x) => x.getBoundingClientRect())
        return {
          inside: buttons.every(
            (r) => r.left >= b.left - 0.5 && r.right <= b.right + 0.5,
          ),
          count: buttons.length,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          barOverflow: bar.scrollWidth - bar.clientWidth,
        }
      }, wrap)
      check(
        m.count === 3 && m.inside && m.overflow <= 0 && m.barOverflow <= 0,
        `側欄版底列 ${width}px ${label}：三顆按鈕都在底列內、整頁不橫捲（整頁超出 ${m.overflow}px、底列超出 ${m.barOverflow}px）`,
      )
      if (wrap) {
        await page.evaluate(() => {
          const box = document.getElementById('audit-wrap')
          box.replaceWith(...box.childNodes)
        })
      }
    }
    await context.close()
  }
  // 4. 真頁面：進行中的現場查驗單（20 項）。電腦首屏要看得到填寫主操作，
  //    捲到底時最後一項仍完整可見；對照組把底列排回 DOM 尾端，確認首屏檢查會失敗。
  {
    const count = 20
    const rights = { people: true, all_projects: true, templates: true }
    const user = {
      id: 'demo-admin',
      username: 'admin',
      email: 'admin@example.com',
      name_en: null,
      name_zh: '示範管理員',
      is_admin: true,
      is_system: false,
      must_change_password: false,
      email_verified: true,
      management_rights: rights,
      management_grants: rights,
      has_office_access: true,
      has_field_access: true,
      can_inspect_tasks: true,
      has_template_access: true,
      can_browse_templates: true,
      can_manage_template_library: true,
      project_roles: ['manager'],
      can_create_project: true,
      has_project_access: true,
      company: null,
      mobile: null,
    }
    const taskId = 'task-1'
    const progress = {
      point_count: count,
      judged_count: 0,
      complete_count: 0,
      draft_count: 0,
      fail_count: 0,
      na_count: 0,
    }
    const fieldTemplate = readFixture(
      'src/sheets/fixtures/field.sheets.get.response.json',
    )
    const metadataTemplate = readFixture(
      'src/sheets/fixtures/sheets.get.response.json',
    )
    const points = Array.from({ length: count }, (_, i) => ({
      ...structuredClone(fieldTemplate.points[0]),
      point_id: `6c1f0e0a-0099-4000-8000-${(i + 1)
        .toString(16)
        .padStart(12, '0')}`,
      sequence: i + 1,
      title: `示範查核項目 ${i + 1}`,
      instruction: '依圖說檢查',
      text_standard: { text: '依圖說檢查' },
      numeric_standard: null,
      measurement_fields: [],
      result: null,
      draft: null,
      needs_refill: false,
      photo_count: 0,
    }))
    const fieldDetail = {
      ...structuredClone(fieldTemplate),
      progress,
      points,
    }
    const metadata = {
      ...structuredClone(metadataTemplate),
      progress,
      points,
    }
    const { context, page } = await newAuditPage(browser, {
      width: 1440,
      theme: 'light',
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.route('**/api/v1/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname
      const json = (body) => route.fulfill({ status: 200, json: body })
      if (pathname.endsWith('/auth/me')) return json(user)
      if (pathname.endsWith('/setup/status'))
        return json({ setup_required: false })
      if (pathname.endsWith('/version'))
        return json({ version: '0.0.0', commit: 'audit' })
      if (pathname.endsWith(`/field/inspection-tasks/${taskId}`))
        return json(fieldDetail)
      if (pathname.endsWith(`/inspection-tasks/${taskId}`))
        return json(metadata)
      return json({ items: [], next_cursor: null })
    })
    await page.goto(`${base}/sheets/${taskId}`)
    await page.waitForSelector('ul[aria-label="檢查項目"] > li')
    await page.waitForSelector('[data-bottom-bar]')
    const measure = () =>
      page.evaluate(() => {
        const bar = document.querySelector('[data-bottom-bar]')
        const r = bar.getBoundingClientRect()
        const points = document.querySelectorAll(
          'ul[aria-label="檢查項目"] > li',
        )
        const lastPoint = points[points.length - 1]?.getBoundingClientRect()
        const action = [...bar.querySelectorAll('button')].find(
          (button) => button.getBoundingClientRect().height > 0,
        )
        const actionBox = action?.getBoundingClientRect()
        return {
          position: getComputedStyle(bar).position,
          top: r.top,
          bottom: r.bottom,
          viewport: window.innerHeight,
          pointCount: points.length,
          lastPointBottom: lastPoint?.bottom ?? 0,
          actionLabel: action?.innerText.trim() ?? '',
          actionTop: actionBox?.top ?? 0,
          actionBottom: actionBox?.bottom ?? 0,
          documentHeight: document.documentElement.scrollHeight,
        }
      })
    await page.evaluate(() => window.scrollTo(0, 0))
    const top = await measure()
    check(
      top.position === 'static' &&
        top.top >= 0 &&
        top.bottom <= top.viewport + 0.5 &&
        top.actionTop >= 0 &&
        top.actionBottom <= top.viewport + 0.5 &&
        top.actionLabel.includes(`還剩 ${count} 項`) &&
        top.pointCount === count &&
        top.documentHeight > top.viewport * 2,
      `現場查驗單（${count} 項）1440×900 停在頁首：主操作與項目數在首屏（底列 ${Math.round(top.top)}–${Math.round(top.bottom)}px／視窗 ${top.viewport}px，項目 ${top.pointCount}，頁高 ${top.documentHeight}px）`,
    )
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    )
    await page.waitForTimeout(200)
    const end = await measure()
    check(
      end.position === 'static' &&
        end.lastPointBottom > 0 &&
        end.lastPointBottom <= end.viewport + 0.5,
      `現場查驗單捲到底：桌面底列不固定，最後一項仍在視窗內（最後項目下緣 ${Math.round(end.lastPointBottom)}px／視窗 ${end.viewport}px）`,
    )
    // 對照組把操作列排回 DOM 尾端；首屏檢查必須抓到它已離開可視範圍。
    const order = await page.evaluate(() => {
      const bar = document.querySelector('[data-bottom-bar]')
      const tabs = document.querySelector('.sheet-detail-tabs')
      const values = { bar: bar.style.order, tabs: tabs.style.order }
      tabs.style.order = '0'
      bar.style.order = '1'
      window.scrollTo(0, 0)
      return values
    })
    const control = await measure()
    check(
      control.position === 'static' && control.top > control.viewport,
      `負向校準：操作列排回長清單尾端後，首屏檢查會抓到它不可見（底列 ${Math.round(control.top)}px／視窗 ${control.viewport}px）`,
    )
    const restored = await page.evaluate((values) => {
      const bar = document.querySelector('[data-bottom-bar]')
      const tabs = document.querySelector('.sheet-detail-tabs')
      if (values.bar) bar.style.order = values.bar
      else bar.style.removeProperty('order')
      if (values.tabs) tabs.style.order = values.tabs
      else tabs.style.removeProperty('order')
      window.scrollTo(0, 0)
      const bounds = bar.getBoundingClientRect()
      return {
        position: getComputedStyle(bar).position,
        top: bounds.top,
        bottom: bounds.bottom,
        viewport: window.innerHeight,
      }
    }, order)
    check(
      restored.position === 'static' &&
        restored.top >= 0 &&
        restored.bottom <= restored.viewport + 0.5,
      `恢復現行順序後，桌面主操作回到首屏（${Math.round(restored.top)}–${Math.round(restored.bottom)}px／視窗 ${restored.viewport}px）`,
    )
    await context.close()
  }
} finally {
  await browser.close()
  stop()
}
if (failed > 0) {
  console.error(`\n共用元件檢查失敗：${failed} 項`)
  process.exit(1)
}
console.log('\n共用元件檢查通過')
