// @vitest-environment node
// 防呆：lazy 路由要預先載入，渲染整個 App／AdminPage 的測試檔要呼叫它（#1296）。
//
// `preloadLazyRoutes` 把 lazy 拆包頁面的一次性載入成本移到 beforeAll；
// 漏掉某一頁，或某個檔案沒呼叫，「第一個」走到該頁的測試在高負載時就會
// 因為 findBy 預設 1 秒而偶發失敗，後面的測試卻都通過，很難看出原因。
//
// 1. 清單要涵蓋 App.tsx 與 admin/AdminPage.tsx 裡每一個
//    `lazy(() => import('…'))`。
// 2. 直接匯入 App 或 AdminPage 的測試檔，要在 beforeAll 呼叫
//    `preloadLazyRoutes`。檔案不會走到 lazy 路由（只看 /login、
//    或已用 vi.mock 換掉那些頁面）時，在檔案任一處加
//    `// preload-exempt: <原因>`。

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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

describe('lazy 路由預載（#1296）', () => {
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
      if (/preloadLazyRoutes|preload-exempt\s*:/.test(text)) continue
      offenders.push(relative(SRC, file))
    }
    expect(
      offenders,
      '在 beforeAll 呼叫 preloadLazyRoutes（testing/preloadRoutes.ts）；' +
        '不會走到 lazy 路由時，加 `// preload-exempt: <原因>`',
    ).toEqual([])
  })
})
