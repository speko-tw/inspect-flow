/* global document */
// @ts-nocheck — 參數多半是 Playwright 與 DOM 物件，由 selftest.mjs 實跑把關。
// 版面量測的共用輔助：載入 Playwright、啟動瀏覽器、在頁面上跑規則。
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { auditInPage } from './rules.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const frontendRoot = path.resolve(here, '..', '..')
export const repoRoot = path.resolve(frontendRoot, '..')

/**
 * Playwright 裝在 demo/（e2e 共用同一份），frontend 不另裝一份。
 * 找不到時直接說明怎麼裝，不要讓使用者看 stack trace。
 */
export function loadPlaywright() {
  const require = createRequire(path.join(repoRoot, 'demo', 'package.json'))
  try {
    return require('playwright')
  } catch (error) {
    throw new Error(
      '找不到 Playwright：請先執行 `npm --prefix demo ci`，' +
        '並以 `cd demo && npx playwright install chrome` 安裝瀏覽器。',
      { cause: error },
    )
  }
}

/** 預設用系統的 Chrome（與 CI 的 e2e 相同）；可用環境變數換通道。 */
export async function launchBrowser() {
  const { chromium } = loadPlaywright()
  const channel = process.env.LAYOUT_AUDIT_CHANNEL ?? 'chrome'
  try {
    return await chromium.launch({ channel })
  } catch (error) {
    if (process.env.LAYOUT_AUDIT_CHANNEL) throw error
    // 沒有 Chrome 時退回 Playwright 內建的 Chromium。
    return await chromium.launch()
  }
}

/**
 * 開一個指定寬度與深淺色的頁面。
 * 深色同時做兩件事：模擬 `prefers-color-scheme`，並寫入應用程式的外觀偏好，
 * 這樣展示頁與正式頁都會切到深色。
 */
export async function newAuditPage(browser, { width, theme }) {
  const context = await browser.newContext({
    viewport: { width, height: width <= 640 ? 800 : 900 },
    colorScheme: theme,
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  await context.addInitScript((value) => {
    try {
      localStorage.setItem('inspectflow.appearance', value)
    } catch {
      /* 沒有 localStorage 時維持預設 */
    }
  }, theme)
  const page = await context.newPage()
  return { context, page }
}

/** 等頁面穩定（字型載入、版面不再變動），再跑規則。 */
export async function auditPage(page, config) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(config.settleMs ?? 120)
  return page.evaluate(auditInPage, config)
}
