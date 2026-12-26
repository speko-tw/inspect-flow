#!/usr/bin/env node
/* global document, window */
// @ts-nocheck — 參數多半是 Playwright 與 DOM 物件，由 selftest.mjs 實跑把關。
// 版面自動量測（UDS-R42、UDS-AC41）：對指定網址與狀態，在 1440／375／360
// 寬、淺色與深色下檢查六條版面規則，輸出違規元素與標註後的截圖。
//
// 用法（在 frontend/ 下）：
//   node scripts/layout-audit/run.mjs                    # 元件展示頁，全部資料集
//   node scripts/layout-audit/run.mjs --url http://localhost:5173/projects/1/sheets \
//        --name sheets --first-row 'tbody tr' --wait 'table'
//   node scripts/layout-audit/run.mjs --config audit.json  # 多個頁面與操作步驟
//
// 選項：
//   --base-url <url>   指定已在跑的開發伺服器；沒給就自己啟動 vite（用完關掉）
//   --url <url>        量測任意網址（可重複）；--name 為報告用名稱
//   --config <file>    JSON 陣列：[{ name, url, waitFor?, steps?, firstRow?,
//                      barSelector? }]；steps 支援 { click }、{ fill: [選擇器, 文字] }、
//                      { press }、{ wait }（毫秒）
//   --widths 1440,820,375,360   --themes light,dark
//   --out <dir>        報告與截圖位置（預設 $LAYOUT_AUDIT_OUT 或系統暫存）
//   --concurrency <n>  同時開幾個頁面（預設 4）
//   --shots all        每組都存截圖（預設只存有違規的）
//   --letter-spacing <值>  壓力測試：字距加寬（例 0.05em），模擬 CI 的 Linux 字型比 macOS 寬
// 結束碼：有任何「error」等級違規為 1；只有 warn（手機第一筆起點）為 0。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

import {
  auditPage,
  frontendRoot,
  launchBrowser,
  newAuditPage,
} from './lib.mjs'
import { RULES } from './rules.mjs'

function parseArgs(argv) {
  const args = { url: [], name: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (!key.startsWith('--')) throw new Error(`不認得的參數：${key}`)
    const name = key.slice(2)
    const value = argv[i + 1]
    if (value === undefined) throw new Error(`${key} 需要一個值`)
    i += 1
    if (name === 'url' || name === 'name' || name === 'first-row') {
      args[name] = [...(args[name] ?? []), value]
    } else args[name] = value
  }
  return args
}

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

/**
 * 第一次載入時 vite 會預打包相依並整頁重載；先序列載入兩次，
 * 等它穩定再並行量測，避免量到載到一半的頁面。
 */
async function warmUp(browser, urls) {
  const { context, page } = await newAuditPage(browser, {
    width: 1440,
    theme: 'light',
  })
  try {
    for (let round = 0; round < 2; round += 1) {
      for (const url of urls) {
        await page.goto(url, { waitUntil: 'load' })
        await page.waitForSelector('[data-showcase]', { timeout: 60_000 })
        await page.waitForLoadState('networkidle')
      }
    }
  } finally {
    await context.close()
  }
}

const SHOWCASE_PATH = '/src/components/showcase/index.html'
const SHOWCASE_TARGETS = [
  // 全部元件各狀態；四種資料集（UDS-R42：長名稱、零筆、大量資料）。
  ...['normal', 'long', 'zero', 'many'].map((data) => ({
    name: `showcase-all-${data}`,
    path: `${SHOWCASE_PATH}?data=${data}`,
    waitFor: '[data-showcase]',
  })),
  // 真的 sticky 的底部列：量測它不蓋住輸入中的欄位。
  ...['normal', 'long'].map((data) => ({
    name: `showcase-sticky-${data}`,
    path: `${SHOWCASE_PATH}?c=sticky&data=${data}`,
    waitFor: '[data-showcase]',
    // 手機寬度必須真的量到 sticky 底部列，否則「不蓋住欄位」的檢查等於空轉。
    expectSticky: true,
  })),
]

async function runStep(page, step) {
  if (step.click) await page.click(step.click)
  else if (step.fill) await page.fill(step.fill[0], step.fill[1])
  else if (step.press) await page.keyboard.press(step.press)
  else if (step.wait) await page.waitForTimeout(step.wait)
  else throw new Error(`不認得的步驟：${JSON.stringify(step)}`)
}

async function runJob(browser, job, out, shots) {
  const { context, page } = await newAuditPage(browser, job)
  try {
    const url = new URL(job.url)
    if (job.themeParam) url.searchParams.set('theme', job.theme)
    await page.goto(url.toString(), { waitUntil: 'load' })
    if (job.letterSpacing) {
      await page.addStyleTag({
        content: `*{letter-spacing:${job.letterSpacing} !important}`,
      })
    }
    if (job.waitFor) await page.waitForSelector(job.waitFor)
    for (const step of job.steps ?? []) await runStep(page, step)
    const result = await auditPage(page, {
      width: job.width,
      firstRow: job.firstRow,
      barSelector: job.barSelector,
      expectSticky: job.expectSticky,
    })
    const failed = result.violations.length > 0
    let shot
    if (failed || shots === 'all') {
      shot = path.join(
        out,
        `${job.name}-${job.width}-${job.theme}.png`.replace(/[^\w.-]/g, '_'),
      )
      await page.addStyleTag({
        content:
          '[data-audit-violation]{outline:3px solid #f0f !important;' +
          'outline-offset:1px !important}',
      })
      const target = await page.evaluate(() => {
        const el = document.querySelector('[data-audit-violation]')
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { top: Math.max(0, r.top + window.scrollY - 160) }
      })
      const height = Math.min(
        1400,
        await page.evaluate(() => document.documentElement.scrollHeight),
      )
      await page.screenshot({
        path: shot,
        fullPage: true,
        clip: {
          x: 0,
          y: target?.top ?? 0,
          width: job.width,
          height: Math.max(1, Math.min(height, 1400)),
        },
      })
    }
    return { ...job, ...result, shot }
  } finally {
    await context.close()
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const widths = (args.widths ?? '1440,820,375,360').split(',').map(Number)
  const themes = (args.themes ?? 'light,dark').split(',')
  const concurrency = Number(args.concurrency ?? 4)
  const out =
    args.out ??
    process.env.LAYOUT_AUDIT_OUT ??
    path.join(os.tmpdir(), 'layout-audit')
  fs.mkdirSync(out, { recursive: true })

  let vite
  let base = args['base-url']
  let targets
  const showcaseMode = !args.config && args.url.length === 0
  if (args.config) {
    targets = JSON.parse(fs.readFileSync(args.config, 'utf8'))
  } else if (args.url.length > 0) {
    targets = args.url.map((url, index) => ({
      name: args.name[index] ?? `page-${index + 1}`,
      url,
      waitFor: args.wait,
      firstRow: args['first-row'],
    }))
  } else {
    if (!base) {
      vite = await startVite()
      base = vite.base
    }
    targets = SHOWCASE_TARGETS.map((target) => ({
      ...target,
      url: `${base}${target.path}`,
      themeParam: true,
    }))
  }

  const jobs = targets.flatMap((target) =>
    widths.flatMap((width) =>
      themes.map((theme) => ({
        ...target,
        width,
        theme,
        letterSpacing: args['letter-spacing'],
      })),
    ),
  )
  const started = Date.now()
  const browser = await launchBrowser()
  const results = []
  try {
    if (showcaseMode) {
      await warmUp(browser, [...new Set(targets.map((target) => target.url))])
    }
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
        while (next < jobs.length) {
          const job = jobs[next]
          next += 1
          results.push(await runJob(browser, job, out, args.shots))
        }
      }),
    )
  } finally {
    await browser.close()
    vite?.stop()
  }

  results.sort((a, b) =>
    `${a.name}${a.width}${a.theme}`.localeCompare(
      `${b.name}${b.width}${b.theme}`,
    ),
  )
  const errors = results.flatMap((r) =>
    r.violations.filter((v) => v.level === 'error').map((v) => ({ ...v, r })),
  )
  const warns = results.flatMap((r) =>
    r.violations.filter((v) => v.level === 'warn').map((v) => ({ ...v, r })),
  )
  for (const item of [...errors, ...warns]) {
    const { r } = item
    console.log(
      `${item.level === 'error' ? 'FAIL' : 'WARN'} ${item.rule} ` +
        `[${r.name} ${r.width}px ${r.theme}${item.section ? ` / ${item.section}` : ''}] ` +
        `${item.message}\n  → ${item.targets.join('  ⇄  ')}` +
        (r.shot ? `\n  截圖：${r.shot}` : ''),
    )
  }
  fs.writeFileSync(
    path.join(out, 'report.json'),
    JSON.stringify(
      results.map(({ shot, violations, stats, name, width, theme }) => ({
        name,
        width,
        theme,
        shot,
        stats,
        violations,
      })),
      null,
      2,
    ),
  )
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  const perRule = Object.keys(RULES).map(
    (id) => `${id}:${errors.filter((e) => e.rule === id).length}`,
  )
  console.log(
    `\n版面量測：${results.length} 組（${targets.length} 頁 × ${widths.length} 寬 × ${themes.length} 色），` +
      `${seconds} 秒；違規 ${errors.length}、提醒 ${warns.length}（${perRule.join(' ')}）\n` +
      `報告：${path.join(out, 'report.json')}`,
  )
  process.exit(errors.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error.message ?? error)
  process.exit(2)
})
