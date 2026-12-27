// @vitest-environment node
// 防呆：lazy 路由要預先載入，渲染整個 App／AdminPage 的測試檔要呼叫它（#1296）。
//
// `preloadLazyRoutes` 把 lazy 拆包頁面的一次性載入成本移到 beforeAll；
// 漏掉某一頁，或某個檔案沒呼叫，「第一個」走到該頁的測試在高負載時就會
// 因為 findBy 預設 1 秒而偶發失敗，後面的測試卻都通過，很難看出原因。
//
// 1. 清單要涵蓋 App.tsx 與 admin/AdminPage.tsx 裡每一個
//    `lazy(() => import('…'))`。
// 2. 直接匯入 App 或 AdminPage 的測試檔，要在 beforeAll 實際執行
//    `preloadLazyRoutes`：`beforeAll(preloadLazyRoutes)`，或 beforeAll 的
//    callback 裡呼叫它（別名也算）。只有 import、只寫在註解裡、或在 it
//    裡才呼叫，都不算。檔案不會走到 lazy 路由（只看 /login、
//    或已用 vi.mock 換掉那些頁面）時，在檔案任一處加
//    `// preload-exempt: <原因>`。

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROUTE_HOSTS = [join(SRC, 'App.tsx'), join(SRC, 'admin', 'AdminPage.tsx')]

function testFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) testFiles(path, out)
    else if (/\.test\.tsx?$/.test(entry.name)) out.push(path)
  }
  return out
}

/** 檔案裡 `import('…')` 的目標，換算成相對 src 的路徑（不含副檔名）。 */
function dynamicImports(file: string, pattern: RegExp): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(pattern)].map((match) =>
    relative(SRC, resolve(dirname(file), match[1])),
  )
}

const LAZY = /lazy\(\s*\(\)\s*=>\s*import\(\s*'([^']+)'\s*,?\s*\)\s*,?\s*\)/g
const IMPORT = /import\(\s*'([^']+)'\s*\)/g

/**
 * 檔案是否在 beforeAll 實際執行從 testing/preloadRoutes 匯入的
 * `preloadLazyRoutes`。以語法樹判斷，註解與單純的 import 不算。
 */
function preloadsInBeforeAll(fileName: string, text: string): boolean {
  if (!/preloadRoutes/.test(text)) return false
  const kind = fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  )
  // 匯入的本地名稱（含 `as` 別名）。
  const names = new Set<string>()
  for (const statement of sf.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !/(^|\/)testing\/preloadRoutes$|^\.\/preloadRoutes$/.test(
        statement.moduleSpecifier.text,
      )
    ) {
      continue
    }
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements) {
      if (
        (element.propertyName ?? element.name).text === 'preloadLazyRoutes'
      ) {
        names.add(element.name.text)
      }
    }
  }
  if (names.size === 0) return false

  let found = false
  const callsHelper = (node: ts.Node) => {
    if (found) return
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      names.has(node.expression.text)
    ) {
      found = true
      return
    }
    ts.forEachChild(node, callsHelper)
  }
  const visit = (node: ts.Node) => {
    if (found) return
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'beforeAll'
    ) {
      const hook = node.arguments[0]
      if (hook && ts.isIdentifier(hook) && names.has(hook.text)) found = true
      else if (hook) callsHelper(hook)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

describe('lazy 路由預載（#1296）', () => {
  it('偵測得到沒有真正執行預載的寫法，並放過合法寫法', () => {
    const head = `import { beforeAll, it } from 'vitest'\n`
    const imp = `import { preloadLazyRoutes } from '../testing/preloadRoutes'\n`
    const bad = [
      // 只剩 import：helper 沒被執行。
      head + imp + `it('x', () => {})`,
      // 呼叫被註解掉。
      head + imp + `// beforeAll(preloadLazyRoutes)\nit('x', () => {})`,
      head +
        imp +
        `/* beforeAll(async () => { await preloadLazyRoutes() }) */`,
      // 沒放在 beforeAll：在 it 裡才載入，已經算進測試時間。
      head + imp + `it('x', async () => { await preloadLazyRoutes() })`,
      // 只在頂層呼叫，沒有交給 beforeAll。
      head + imp + `void preloadLazyRoutes()`,
      // 只傳了函式參考以外的東西。
      head + imp + `beforeAll(() => {})`,
      // 同名函式來自別處，不是這個 helper。
      head +
        `import { preloadLazyRoutes } from './other'\n` +
        `beforeAll(preloadLazyRoutes)`,
      // 只在字串裡出現。
      head + imp + `beforeAll(() => { log('preloadLazyRoutes()') })`,
    ]
    for (const code of bad) {
      expect(preloadsInBeforeAll('a.test.tsx', code), code).toBe(false)
    }
    const good = [
      head + imp + `beforeAll(preloadLazyRoutes)`,
      head + imp + `beforeAll(() => preloadLazyRoutes())`,
      head + imp + `beforeAll(async () => { await preloadLazyRoutes() })`,
      head +
        `import { preloadLazyRoutes as preload } from '../../testing/preloadRoutes'\n` +
        `beforeAll(preload)`,
      head +
        `import { preloadLazyRoutes as preload } from './testing/preloadRoutes'\n` +
        `beforeAll(async () => { await preload() })`,
    ]
    for (const code of good) {
      expect(preloadsInBeforeAll('a.test.tsx', code), code).toBe(true)
    }
  })

  it('preloadLazyRoutes 涵蓋 App 與 AdminPage 的每個 lazy 路由', () => {
    const lazy = ROUTE_HOSTS.flatMap((file) => dynamicImports(file, LAZY))
    expect(lazy.length).toBeGreaterThan(10) // 解析失敗時不要默默通過
    const preloaded = new Set(
      dynamicImports(join(SRC, 'testing', 'preloadRoutes.ts'), IMPORT),
    )
    expect(
      lazy.filter((path) => !preloaded.has(path)),
      '把漏掉的頁面加進 testing/preloadRoutes.ts',
    ).toEqual([])
  })

  it('渲染整個 App／AdminPage 的測試檔都要預載，或註明不需要', () => {
    const offenders: string[] = []
    const hosts = ROUTE_HOSTS.map((file) => file.replace(/\.tsx$/, ''))
    for (const file of testFiles(SRC)) {
      const text = readFileSync(file, 'utf8')
      const importsHost = [
        ...text.matchAll(/^import\s+\w+\s+from\s+'(\.[^']*)'/gm),
      ].some((match) => hosts.includes(resolve(dirname(file), match[1])))
      if (!importsHost) continue
      if (/preload-exempt\s*:/.test(text)) continue
      if (preloadsInBeforeAll(file, text)) continue
      offenders.push(relative(SRC, file))
    }
    expect(
      offenders,
      '在 beforeAll 實際執行 preloadLazyRoutes（testing/preloadRoutes.ts）；' +
        '不會走到 lazy 路由時，加 `// preload-exempt: <原因>`',
    ).toEqual([])
  })
})
