#!/usr/bin/env node
/* global document, window, getComputedStyle */
// @ts-nocheck — 真瀏覽器驗證認證卡片；不以 jsdom 推測幾何（#1305）。
// 用法：AUTH_CARDS_BASE_URL=http://127.0.0.1:6178 node
// scripts/layout-audit/auth-cards.mjs --out <產物目錄> [--case login]
// --css-file <舊樣式> 可重現修正前反例；只替換隔離頁面中的外框樣式。
// API 僅攔截為 DEMO 回應，pending 必須真的暫停請求；不寫入後端。
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import process from 'node:process'
import { auditPage, launchBrowser, newAuditPage } from './lib.mjs'

const args = process.argv.slice(2)
const option = (name) => args[args.indexOf(name) + 1]
const out = args.includes('--out')
  ? path.resolve(option('--out'))
  : await fs.mkdtemp(path.join(os.tmpdir(), 'auth-cards-'))
const baselineCss = args.includes('--css-file')
  ? await fs.readFile(option('--css-file'), 'utf8')
  : null
const base = process.env.AUTH_CARDS_BASE_URL
if (!base) throw new Error('請以 AUTH_CARDS_BASE_URL 指定隔離的開發伺服器')
const cases = [
  { name: 'login', url: '/login', endpoint: '/auth/login' },
  {
    name: 'forgot',
    url: '/forgot-password',
    endpoint: '/auth/password-reset-requests',
  },
  { name: 'forgot-off', url: '/forgot-password', off: true },
  {
    name: 'reset',
    url: '/reset-password#token=DEMO',
    endpoint: '/auth/password-resets',
  },
  {
    name: 'invite',
    url: '/accept-invitation#token=DEMO',
    endpoint: '/auth/invitation-acceptances',
  },
  {
    name: 'confirm-email',
    url: '/confirm-email-change#token=DEMO',
    auth: true,
    endpoint: '/auth/email-changes',
  },
  {
    name: 'confirm-password',
    url: '/confirm-password-change#token=DEMO',
    auth: true,
    endpoint: '/auth/password-changes',
  },
  {
    name: 'verify',
    url: '/verify-email#token=DEMO',
    endpoint: '/auth/email-verifications',
  },
  { name: 'setup-code', url: '/setup', step: 1 },
  {
    name: 'setup-password',
    url: '/setup',
    step: 2,
    endpoint: '/setup/admin-password',
  },
  { name: 'setup-first-user', url: '/setup', step: 3, endpoint: '/users' },
  {
    name: 'forced-password',
    url: '/settings',
    auth: true,
    forced: true,
    endpoint: '/auth/password',
  },
].filter((c) => !args.includes('--case') || c.name === option('--case'))
if (!cases.length) throw new Error('指定的 case 不存在')
await fs.mkdir(out, { recursive: true })
const rows = []
let failures = 0
const browser = await launchBrowser()

/** 同時量卡片內框、操作列及按鈕；overflow:hidden 不能掩蓋失敗。 */
async function capture(page, c, width, theme, state) {
  await page.evaluate(() => document.fonts.ready)
  const audit = await auditPage(page, { maxPerRule: 40 })
  // audit 會捲動頁面，結束後重回頂部；幾何採相同文件座標。
  await page.evaluate(() => window.scrollTo(0, 0))
  const metrics = await page.evaluate(() => {
    const rect = (e) => {
      const r = e.getBoundingClientRect()
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      }
    }
    const visible = (e) =>
      e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
    const card = document.querySelector('.auth-card')
    if (!card) return { card: null, url: window.location.pathname }
    const cs = getComputedStyle(card)
    const bounds = rect(card)
    const content = {
      left:
        bounds.left +
        parseFloat(cs.borderLeftWidth) +
        parseFloat(cs.paddingLeft),
      right:
        bounds.right -
        parseFloat(cs.borderRightWidth) -
        parseFloat(cs.paddingRight),
      bottom:
        bounds.bottom -
        parseFloat(cs.borderBottomWidth) -
        parseFloat(cs.paddingBottom),
    }
    const bars = [...card.querySelectorAll('.bottom-bar')]
      .filter(visible)
      .map((e) => ({
        ...rect(e),
        position: getComputedStyle(e).position,
        borderTop: getComputedStyle(e).borderTopWidth,
      }))
    const buttons = [
      ...card.querySelectorAll(
        'button[type="submit"],button.btn-primary,a.btn-primary',
      ),
    ]
      .filter(visible)
      .map((e) => ({ text: e.textContent.trim(), ...rect(e) }))
    const inputs = [
      ...card.querySelectorAll(
        'input:not([type="checkbox"])' +
          ':not([type="radio"]):not([type="hidden"])',
      ),
    ]
      .filter(visible)
      .map(rect)
    const links = [...card.querySelectorAll('.auth-help__link')]
      .filter(visible)
      .map((e) => {
        const range = document.createRange()
        range.selectNodeContents(e)
        return {
          text: e.textContent.trim(),
          ...rect(e),
          textRect: rect(range),
        }
      })
    const focusOrder = [
      ...card.querySelectorAll('a,button,input,select,textarea'),
    ]
      .filter(visible)
      .map((e) => ({
        tag: e.tagName,
        text: e.textContent.trim() || e.getAttribute('name') || e.id,
        tabIndex: e.tabIndex,
      }))
    return {
      card: bounds,
      content,
      bars,
      buttons,
      inputs,
      links,
      focusOrder,
      text: card.textContent,
      scrollWidth: document.documentElement.scrollWidth,
      url: window.location.pathname,
    }
  })
  const violations = []
  if (!metrics.card) violations.push('auth card missing')
  else {
    const b = metrics.content
    for (const item of [...metrics.bars, ...metrics.buttons]) {
      if (
        item.left < b.left - 1 ||
        item.right > b.right + 1 ||
        item.bottom > b.bottom + 1
      )
        violations.push(`action outside card content: ${JSON.stringify(item)}`)
    }
    for (const bar of metrics.bars) {
      if (bar.position !== 'static' || parseFloat(bar.borderTop) !== 0)
        violations.push(
          'auth action bar must be normal flow without separator',
        )
    }
    if (metrics.scrollWidth > width)
      violations.push('horizontal page overflow')
    if (c.name === 'login' && state !== 'success') {
      const input = metrics.inputs[0]
      const [left, right] = metrics.links
      if (
        metrics.links.length !== 2 ||
        !input ||
        Math.abs(left.textRect.left - input.left) > 1 ||
        Math.abs(right.textRect.right - input.right) > 1
      )
        violations.push('help text edges not aligned to inputs')
      if (metrics.links.some((link) => link.height < 44))
        violations.push('help touch height below 44')
      const action = metrics.buttons.at(-1)
      if (
        !action ||
        Math.abs(action.right - input.right) > 1 ||
        (width <= 640 && Math.abs(action.left - input.left) > 1)
      )
        violations.push('login action not aligned to inputs')
    }
  }
  const file = `${c.name}-${state}-${width}-${theme}.png`
  await page.screenshot({ path: path.join(out, file), fullPage: true })
  await page.screenshot({
    path: path.join(out, file.replace('.png', '-viewport.png')),
  })
  rows.push({
    case: c.name,
    width,
    theme,
    state,
    file,
    metrics,
    violations,
    rawLayoutViolations: audit.violations,
  })
  failures += violations.length
  await fs.writeFile(
    path.join(out, 'metrics.json'),
    JSON.stringify(rows, null, 2),
  )
  console.log(
    `${violations.length ? 'FAIL' : 'PASS'} ${c.name} ${state} ` +
      `${width} ${theme}: ${violations.join('; ')}`,
  )
}

try {
  for (const c of cases)
    for (const width of [1440, 375, 360])
      for (const theme of ['light', 'dark']) {
        const { context, page } = await newAuditPage(browser, { width, theme })
        await page.setViewportSize({
          width,
          height: width === 1440 ? 900 : 812,
        })
        page.setDefaultTimeout(10000)
        let authed = !!c.auth
        let armed = false
        let mode = 'success'
        let release
        let received
        const errors = []
        const unknown = []
        page.on('pageerror', (e) => errors.push(e.message))
        // Node 守門不匯入 app 的 TS 模組，避免把 bundler 型別解析帶入
        // NodeNext；資料欄位仍與後端共用契約逐項核對。
        const user = {
          id: 'user-1',
          appearance: theme,
          username: 'demo',
          email: 'demo@example.com',
          email_verified: false,
          pending_email: null,
          email_verification_prompt: false,
          name_en: null,
          name_zh: '示範使用者',
          is_admin: false,
          management_rights: {
            people: false,
            all_projects: false,
            templates: false,
          },
          is_system: false,
          must_change_password: !!c.forced,
          has_office_access: false,
          has_field_access: false,
          can_inspect_tasks: false,
          has_template_access: false,
          can_browse_templates: false,
          can_manage_template_library: false,
          project_roles: [],
          can_create_project: false,
          has_project_access: false,
          company: null,
          department: null,
          location: null,
          employee_no: null,
          extension_1: null,
          extension_2: null,
          mobile: null,
          line_id: null,
          wechat_id: null,
          responsibilities: null,
          management_grants: {
            people: false,
            all_projects: false,
            templates: false,
          },
        }
        const contract = JSON.parse(
          await fs.readFile(
            new URL(
              '../../src/auth/fixtures/current-user-contract.json',
              import.meta.url,
            ),
            'utf8',
          ),
        )
        if (
          JSON.stringify(Object.keys(user).sort()) !==
          JSON.stringify(contract.current_user_keys)
        )
          throw new Error('DEMO current user does not match backend contract')
        await page.route('**/api/v1/**', async (route) => {
          const req = route.request()
          const suffix = new URL(req.url()).pathname.replace('/api/v1', '')
          const json = (body, status = 200) =>
            route.fulfill({
              status,
              contentType: 'application/json',
              body: JSON.stringify(body),
            })
          if (req.method() === 'GET') {
            if (suffix === '/setup/status')
              return json({ setup_required: !!c.step })
            if (suffix === '/deployment/profile')
              return json({
                identity: {
                  display_name: '示範公司',
                  environment_label: 'DEMO',
                },
                branding: { logo: null },
                support: { contacts: [] },
                auth: {
                  password_reset_enabled: !c.off,
                  mail_simulated: true,
                  mail_delivery_notice: null,
                },
              })
            if (suffix === '/auth/me') return json(user, authed ? 200 : 401)
            if (
              suffix === '/companies' ||
              suffix === '/me/template-suggestions'
            )
              return json({ items: [], next_cursor: null })
            if (suffix === '/me/mail-preferences')
              return json({ overdue_email_enabled: true })
          }
          if (req.method() === 'POST' && suffix === c.endpoint && armed) {
            if (mode === 'pending') {
              received?.()
              await new Promise((resolve) => {
                release = resolve
              })
            }
            if (mode === 'error')
              return json(
                { error: { code: 'DEMO.unavailable', message: 'DEMO' } },
                503,
              )
            if (suffix === '/auth/login') {
              authed = true
              user.must_change_password = true
              return json(user)
            }
            if (suffix === '/auth/password') user.must_change_password = false
            if (suffix === '/users')
              return json(
                {
                  ...user,
                  username: 'DEMO',
                  temporary_password: 'DemoTemporary2026',
                },
                201,
              )
            if (suffix === '/auth/password-reset-requests')
              return json({ delivery: 'simulated' }, 202)
            return route.fulfill({ status: 204 })
          }
          if (suffix === '/setup/admin-password' && !armed)
            return route.fulfill({ status: 204 })
          unknown.push(`${req.method()} ${suffix}`)
          return json({ error: { code: 'DEMO.unmocked' } }, 404)
        })
        try {
          await page.goto(base + c.url)
          await page.locator('.auth-card').waitFor()
          if (baselineCss !== null) {
            await page.evaluate((css) => {
              const style = [...document.querySelectorAll('style')].find(
                (item) =>
                  item.dataset.viteDevId?.endsWith('/src/auth/AuthLayout.css'),
              )
              if (!style) throw new Error('認證外框樣式未載入，不可跳過反例')
              style.textContent = css
            }, baselineCss)
          }
          if (c.step >= 2) {
            await page.getByLabel('首次登入碼').fill('DEMO')
            await page
              .getByRole('button', { name: '下一步', exact: true })
              .click()
            await page.getByLabel('新密碼', { exact: true }).waitFor()
          }
          if (c.step === 3) {
            await page
              .getByLabel('新密碼', { exact: true })
              .fill('DemoPassword2026')
            await page
              .getByLabel('再次輸入新密碼', { exact: true })
              .fill('DemoPassword2026')
            await page
              .getByRole('button', { name: '設定密碼', exact: true })
              .click()
            await page.getByLabel('帳號名稱', { exact: false }).waitFor()
          }
          if (c.name === 'forgot-off')
            await page
              .getByText('目前沒有提供自助重設。', { exact: false })
              .waitFor()
          else if (c.endpoint)
            await page
              .locator(
                '.auth-card button[type="submit"],' +
                  '.auth-card button.btn-primary',
              )
              .first()
              .waitFor()
          await capture(page, c, width, theme, 'default')
          if (c.off) {
            rows.push({
              case: c.name,
              width,
              theme,
              state: 'other-states',
              notApplicable: '功能關閉，無送出、成功或提交錯誤狀態',
            })
            continue
          }
          const submit = () =>
            page
              .locator(
                '.auth-card button[type="submit"],' +
                  '.auth-card button.btn-primary',
              )
              .last()
              .click()
          if (c.step === 1) {
            await submit()
            await page.locator('[aria-invalid="true"]').waitFor()
            await capture(page, c, width, theme, 'error')
            await page.getByLabel('首次登入碼').fill('DEMO')
            await submit()
            await page.getByLabel('新密碼', { exact: true }).waitFor()
            await capture(page, c, width, theme, 'success')
            rows.push({
              case: c.name,
              width,
              theme,
              state: 'pending',
              notApplicable: '第一步只做同步本地驗證，不送出請求',
            })
            continue
          }
          for (const input of await page
            .locator(
              '.auth-card input:enabled:not([type="checkbox"])' +
                ':not([type="radio"]):not([type="hidden"])',
            )
            .all()) {
            const type = await input.getAttribute('type')
            const name = await input.getAttribute('name')
            await input.fill(
              type === 'password' || name?.includes('password')
                ? 'DemoPassword2026'
                : type === 'email'
                  ? 'demo@example.com'
                  : 'DEMO',
            )
          }
          armed = true
          mode = 'pending'
          const requestSeen = new Promise((resolve) => {
            received = resolve
          })
          await submit()
          await Promise.race([
            requestSeen,
            new Promise((_, reject) =>
              setTimeout(
                () => reject(new Error('pending request not received')),
                10000,
              ),
            ),
          ])
          await capture(page, c, width, theme, 'pending')
          mode = 'error'
          release()
          await page.waitForFunction(
            () => !!document.querySelector('.auth-card [role="alert"]'),
          )
          await capture(page, c, width, theme, 'error')
          mode = 'success'
          const response = page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' &&
              new URL(r.url()).pathname.endsWith(c.endpoint) &&
              r.ok(),
          )
          await submit()
          await response
          // 回應完成仍可能在路由切換中，等待原本的成功落點再量幾何。
          if (c.name === 'login')
            await page
              .getByRole('heading', { name: '請先設定新密碼', exact: true })
              .waitFor()
          else if (['reset', 'invite'].includes(c.name))
            await page
              .getByRole('heading', { name: '登入', exact: true })
              .waitFor()
          else if (
            ['confirm-email', 'confirm-password', 'forced-password'].includes(
              c.name,
            )
          )
            await page
              .getByRole('heading', { name: '個人設定', exact: true })
              .waitFor()
          else if (c.name === 'setup-password')
            await page.getByLabel('帳號名稱', { exact: false }).waitFor()
          else if (c.name === 'setup-first-user')
            await page
              .getByRole('heading', { name: '帳號已新增', exact: true })
              .waitFor()
          else if (c.name === 'verify')
            await page.getByText('信箱已驗證。', { exact: false }).waitFor()
          else if (c.name === 'forgot')
            await page
              .getByRole('button', { name: '重新輸入', exact: true })
              .waitFor()
          await capture(page, c, width, theme, 'success')
          if (errors.length || unknown.length)
            throw new Error(JSON.stringify({ errors, unknown }))
        } catch (error) {
          failures++
          rows.push({
            case: c.name,
            width,
            theme,
            error: String(error),
            errors,
            unknown,
          })
          console.error(c.name, width, theme, String(error))
          await fs.writeFile(
            path.join(out, 'metrics.json'),
            JSON.stringify(rows, null, 2),
          )
        } finally {
          release?.()
          await context.close()
        }
      }
} finally {
  await browser.close()
  await fs.writeFile(
    path.join(out, 'metrics.json'),
    JSON.stringify(rows, null, 2),
  )
}
console.log(`Auth card checks: ${failures} violations; evidence ${out}`)
process.exitCode = failures ? 1 : 0
