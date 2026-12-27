#!/usr/bin/env node
/* global document */
// @ts-nocheck — 參數多半是 Playwright 與 DOM 物件，由 selftest.mjs 實跑把關。
// 量測工具的自我測試：六個故意做壞的反例各自必須被抓到，對照組必須零違規。
// 沒有這個測試，工具壞掉時「零違規」會被誤當成「版面沒問題」。
// 用法（在 frontend/ 下）：node scripts/layout-audit/selftest.mjs
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { auditPage, launchBrowser, newAuditPage } from './lib.mjs'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

/** 檔名、量測寬度、必須被抓到的規則與關鍵字。 */
const BAD = [
  { file: 'bad-overlap.html', width: 375, rule: 'R42-1', note: '文字重疊' },
  {
    file: 'bad-stacked-buttons.html',
    width: 375,
    rule: 'R42-2',
    note: '按鈕直排',
  },
  { file: 'bad-date-wrap.html', width: 375, rule: 'R42-3', note: '日期斷行' },
  {
    file: 'bad-single.html',
    width: 1440,
    rule: 'R42-5',
    note: '標成單行的欄位被折行（不論字數）',
    match: /標記為單行/,
  },
  {
    file: 'bad-id-wrap.html',
    width: 375,
    rule: 'R42-3',
    note: '報告編號 R-0009 斷行',
    match: /R-0009/,
  },
  {
    file: 'bad-label-glue.html',
    width: 375,
    rule: 'R42-4',
    note: '標籤黏欄位',
  },
  {
    file: 'bad-misaligned.html',
    width: 1440,
    rule: 'R42-5',
    note: '欄位高低不齊',
  },
  {
    file: 'bad-mobile-scroll.html',
    width: 375,
    rule: 'R42-6',
    note: '手機橫捲',
  },
  {
    file: 'bad-clipped.html',
    width: 1440,
    rule: 'R42-1',
    note: '內容被容器裁切',
    match: /裁切/,
  },
  {
    file: 'bad-overflow-container.html',
    width: 1440,
    rule: 'R42-1',
    note: '內容伸出有框的容器',
    match: /超出容器/,
  },
  {
    file: 'bad-badge-glue.html',
    width: 1440,
    rule: 'R42-2',
    note: '相鄰標籤黏在一起',
    match: /標籤/,
  },
  {
    file: 'bad-squeezed.html',
    width: 1440,
    rule: 'R42-5',
    note: '短句欄被擠成多行',
    match: /被擠成/,
  },
  {
    file: 'bad-name-squeezed.html',
    width: 375,
    rule: 'R42-5',
    note: '8 字名稱被旁邊的元素擠成多行（容器其實很寬）',
    match: /名稱「/,
  },
  {
    file: 'bad-name-narrow-column.html',
    width: 1440,
    rule: 'R42-5',
    note: '12 字名稱在 60px 欄被擠成多行',
  },
  {
    file: 'bad-chip-squeezed.html',
    width: 375,
    rule: 'R42-5',
    note: '晶片裡的短名稱被固定窄寬擠成多行',
    match: /名稱「/,
  },
  {
    // 要求有 sticky 底部列、頁面卻沒有：量測不能默默空轉。
    file: 'good.html',
    width: 375,
    rule: 'R42-1',
    note: '找不到 sticky 底部列（量測空轉）',
    match: /sticky/,
    config: { expectSticky: true },
  },
  {
    file: 'bad-bar-cover.html',
    width: 375,
    rule: 'R42-1',
    note: '底部列蓋住輸入中的欄位',
  },
]

const browser = await launchBrowser()
let failed = 0
try {
  async function run(file, width, extra = {}) {
    const { context, page } = await newAuditPage(browser, {
      width,
      theme: 'light',
    })
    try {
      await page.setContent(fs.readFileSync(path.join(dir, file), 'utf8'))
      await page.evaluate(() => document.fonts.ready)
      return await auditPage(page, { width, settleMs: 30, ...extra })
    } finally {
      await context.close()
    }
  }
  for (const item of BAD) {
    const { violations } = await run(item.file, item.width, item.config)
    const hit = violations.filter(
      (v) =>
        v.rule === item.rule && (!item.match || item.match.test(v.message)),
    )
    const ok = hit.length > 0
    if (!ok) failed += 1
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${item.note}（${item.file}）→ ${item.rule} ` +
        (ok ? `抓到 ${hit.length} 處：${hit[0].message}` : '沒有抓到'),
    )
  }
  for (const width of [375, 360]) {
    // 手機列卡（儲存格是滿寬區塊）裡的 40 字名稱自然換行是對照組。
    const { violations } = await run('good-name-card-row.html', width)
    const ok = violations.length === 0
    if (!ok) failed += 1
    console.log(
      `${ok ? 'PASS' : 'FAIL'} 列卡內 40 字名稱自然換行 ${width}px 應零違規` +
        (ok
          ? ''
          : `，卻有：${violations.map((v) => `${v.rule} ${v.message}`).join('；')}`),
    )
  }
  for (const width of [375, 360]) {
    // 晶片裡的 38 字位置名自然換行（扣掉 ✓ 與張數後的寬度）是對照組，不得誤報。
    const { violations } = await run('good-chip-long-name.html', width)
    const ok = violations.length === 0
    if (!ok) failed += 1
    console.log(
      `${ok ? 'PASS' : 'FAIL'} 晶片 38 字名稱自然換行 ${width}px 應零違規` +
        (ok
          ? ''
          : `，卻有：${violations.map((v) => `${v.rule} ${v.message}`).join('；')}`),
    )
  }
  for (const width of [375, 360]) {
    // 長名稱自然換成 3 行是對照組，不得誤報。
    const { violations } = await run('good-name-long.html', width)
    const ok = violations.length === 0
    if (!ok) failed += 1
    console.log(
      `${ok ? 'PASS' : 'FAIL'} 40 字名稱自然換行 ${width}px 應零違規` +
        (ok
          ? ''
          : `，卻有：${violations.map((v) => `${v.rule} ${v.message}`).join('；')}`),
    )
  }
  for (const width of [1440, 375, 360]) {
    const { violations } = await run('good.html', width)
    const ok = violations.length === 0
    if (!ok) failed += 1
    console.log(
      `${ok ? 'PASS' : 'FAIL'} 對照組 ${width}px 應零違規` +
        (ok
          ? ''
          : `，卻有：${violations.map((v) => `${v.rule} ${v.message}`).join('；')}`),
    )
  }
} finally {
  await browser.close()
}
if (failed > 0) {
  console.error(`\n自我測試失敗：${failed} 項`)
  process.exit(1)
}
console.log(
  '\n自我測試通過：十七個反例（六條規則加十個補查）都被抓到，對照組零違規',
)
