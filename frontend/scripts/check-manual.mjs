#!/usr/bin/env node
// @ts-check
// 手冊建置檢查（SUP-R25、SUP-AC22）。
//
// 讀取 `src/support/content/` 底下的 Markdown，用與執行期載入相同的
// `buildContent`（`src/support/manual/validate.ts`）檢查：
//
// - 錯誤（結束碼 1，擋 CI）：檔頭欄位缺漏或型別不對、slug 與 Q&A id
//   重複或格式不符、站內連結找不到目標、不支援的語法與非白名單連結、
//   route 不是系統的路由樣板。
// - 警告（不擋）：需要登入的產品路由還沒有頁面說明。預設只印數量，
//   加 `--verbose` 才列出清單。
// - `draft: true` 的檔案仍會檢查檔頭與語法，但不算上線內容，也不會
//   被別的頁面連結。
//
// 用法：`node scripts/check-manual.mjs [--dir <內容資料夾>] [--verbose]`
// 載入 TypeScript 模組的方式是啟動一個不開埠的 Vite 開發伺服器，用它的
// `ssrLoadModule`，所以不需要另外編譯，也不需要新增相依。

import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const frontendRoot = path.resolve(scriptDir, '..')

/**
 * @param {string[]} argv
 * @returns {{ dir: string, verbose: boolean }}
 */
function parseArgs(argv) {
  let dir = path.join(frontendRoot, 'src', 'support', 'content')
  let verbose = false
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--verbose') {
      verbose = true
    } else if (argv[index] === '--dir' && argv[index + 1]) {
      dir = path.resolve(argv[index + 1])
      index += 1
    } else {
      console.error(`未知的參數：${argv[index]}`)
      process.exit(2)
    }
  }
  return { dir, verbose }
}

/**
 * @param {string} root
 * @param {string} current
 * @returns {Promise<{ path: string, text: string }[]>}
 */
async function readMarkdown(root, current = root) {
  /** @type {{ path: string, text: string }[]} */
  const files = []
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await readMarkdown(root, full)))
    } else if (entry.name.endsWith('.md')) {
      files.push({
        path: path.relative(root, full).split(path.sep).join('/'),
        text: await readFile(full, 'utf8'),
      })
    }
  }
  return files
}

async function main() {
  const { dir, verbose } = parseArgs(process.argv.slice(2))
  /** @type {{ path: string, text: string }[]} */
  let files
  try {
    files = await readMarkdown(dir)
  } catch {
    console.error(`找不到手冊內容資料夾：${dir}`)
    process.exit(1)
    return
  }

  const server = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'silent',
    root: frontendRoot,
    server: { hmr: false, middlewareMode: true, watch: null },
  })
  try {
    const validate = await server.ssrLoadModule(
      '/src/support/manual/validate.ts',
    )
    const routes = await server.ssrLoadModule('/src/routes.ts')
    /** @type {{ path: string, permission: string }[]} */
    const all = Object.values(routes.ROUTES)
    const knownRoutes = all.map((route) => route.path)
    // 外殼萬用路由（含 *）與公開頁不要求有頁面說明。
    const productRoutes = all
      .filter(
        (route) => route.permission !== 'public' && !route.path.includes('*'),
      )
      .map((route) => route.path)

    const options = { knownRoutes, productRoutes }
    const published = validate.buildContent(files, {
      ...options,
      includeDrafts: false,
    })
    const withDrafts = validate.buildContent(files, {
      ...options,
      includeDrafts: true,
    })

    for (const problem of published.errors) {
      console.error(`錯誤  ${problem.file}：${problem.message}`)
    }
    if (published.warnings.length > 0) {
      console.log(
        `警告  ${published.warnings.length} 條需要登入的產品路由還沒有頁面` +
          `說明（不擋 CI）${verbose ? '：' : '；加 --verbose 列出'}`,
      )
      if (verbose) {
        for (const warning of published.warnings) {
          console.log(`      ${warning.file}`)
        }
      }
    }
    if (published.errors.length > 0) {
      console.error(`手冊檢查失敗：${published.errors.length} 個錯誤。`)
      process.exit(1)
      return
    }
    const drafts =
      withDrafts.content.manual.length +
      withDrafts.content.faq.length -
      published.content.manual.length -
      published.content.faq.length
    console.log(
      `手冊檢查通過：${published.content.manual.length} 頁手冊、` +
        `${published.content.faq.length} 則 Q&A，` +
        `${drafts} 個草稿不收進正式建置。`,
    )
  } finally {
    await server.close()
  }
}

await main()
