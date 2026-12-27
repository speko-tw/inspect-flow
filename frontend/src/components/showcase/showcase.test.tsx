import { render, screen } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { Showcase } from './Showcase'
import { DATA_SETS, sheetRows } from './data'

const frontend = path.resolve(__dirname, '..', '..', '..')
const src = path.join(frontend, 'src')

/** 模組語句裡的相對路徑（靜態、動態 import 與 import.meta.glob）。 */
function relativeSpecifiers(text: string): string[] {
  const found = new Set<string>()
  const patterns = [
    /\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g,
    /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
    /\bimport\s+['"](\.{1,2}\/[^'"]+)['"]/g,
    /import\.meta\.glob\(\s*\[?\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.add(match[1]!)
  }
  return [...found]
}

function resolveModule(from: string, specifier: string): string[] {
  const base = path.resolve(path.dirname(from), specifier.replace(/\?.*$/, ''))
  if (specifier.includes('*')) {
    // glob：以目錄為單位，保守地視為整個目錄都會被打包。
    const dir = path.dirname(base)
    return fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => path.join(entry.parentPath, entry.name))
      : []
  }
  const candidates = [
    base,
    ...['.ts', '.tsx', '.js', '.mjs', '.css', '.json'].map((e) => base + e),
    ...['index.ts', 'index.tsx'].map((name) => path.join(base, name)),
  ]
  return candidates.filter(
    (file) => fs.existsSync(file) && fs.statSync(file).isFile(),
  )
}

/** 從正式入口 `src/main.tsx` 出發，走過所有 import 能到的檔案。 */
function reachableFromProductionEntry(): Set<string> {
  const seen = new Set<string>()
  const queue = [path.join(src, 'main.tsx')]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(tsx?|mjs|js)$/.test(file)) continue
    for (const specifier of relativeSpecifiers(
      fs.readFileSync(file, 'utf8'),
    )) {
      queue.push(...resolveModule(file, specifier))
    }
  }
  return seen
}

describe('元件展示頁不進正式打包', () => {
  it('正式入口 main.tsx 能到的檔案裡沒有任何展示頁的檔案', () => {
    const reachable = [...reachableFromProductionEntry()]
    expect(reachable.length).toBeGreaterThan(50) // 確認走訪真的有走
    expect(
      reachable.filter((file) =>
        file.includes(`${path.sep}showcase${path.sep}`),
      ),
    ).toEqual([])
  })

  it('正式入口 index.html 只引用 main.tsx；建置設定沒有額外入口', () => {
    const html = fs.readFileSync(path.join(frontend, 'index.html'), 'utf8')
    expect(html).not.toContain('showcase')
    const config = fs.readFileSync(
      path.join(frontend, 'vite.config.ts'),
      'utf8',
    )
    // 沒有 rollupOptions.input 就只有 index.html 是入口；展示頁只在 dev server 可開。
    expect(config).not.toContain('showcase')
    expect(config).not.toMatch(/rollupOptions[^}]*input/s)
  })

  it('展示頁自己的入口放在 showcase 資料夾內，不被 components 的索引匯出', () => {
    const index = fs.readFileSync(
      path.join(src, 'components', 'index.ts'),
      'utf8',
    )
    expect(index).not.toContain('showcase')
    expect(
      fs.existsSync(path.join(src, 'components', 'showcase', 'index.html')),
    ).toBe(true)
  })
})

describe('元件展示頁', () => {
  it.each(DATA_SETS)('資料集 %s 可以完整渲染，每個元件區塊都在', (data) => {
    render(
      <MemoryRouter>
        <Showcase data={data} />
      </MemoryRouter>,
    )
    const ids = [...document.querySelectorAll('[data-showcase]')].map((el) =>
      el.getAttribute('data-showcase'),
    )
    expect(ids).toEqual([
      'info-row',
      'status-line',
      'notice',
      'badges',
      'count-cards',
      'progress-matrix',
      'chips',
      'paired-list',
      'judge',
      'danger-zone',
      'wizard',
      'form-states',
      'principles',
      'bottom-bar',
    ])
    expect(
      screen.getByRole('heading', { name: /元件展示/ }),
    ).toBeInTheDocument()
  })

  it('原則範例頁（?c=principles）只放十二條原則的範例', () => {
    render(
      <MemoryRouter>
        <Showcase data="normal" only="principles" />
      </MemoryRouter>,
    )
    const ids = [...document.querySelectorAll('[data-showcase]')].map((el) =>
      el.getAttribute('data-showcase'),
    )
    expect(ids).toEqual(['principles'])
    // 範例涵蓋：分段選中、群組標題、卡片名稱、返回連結、確認框、提示框。
    expect(document.querySelector('.group-heading')).not.toBeNull()
    expect(document.querySelector('.card-name')).not.toBeNull()
    expect(document.querySelector('.back-link')).not.toBeNull()
    expect(document.querySelector('.confirm-box')).not.toBeNull()
    expect(
      document.querySelector('.segmented-filter [aria-pressed="true"]'),
    ).not.toBeNull()
  })

  it('資料集符合 UDS-R42：長名稱 ≥ 40 字、零筆、大量資料 ≥ 200 筆', () => {
    expect(sheetRows('zero')).toHaveLength(0)
    expect(sheetRows('many').length).toBeGreaterThanOrEqual(200)
    expect(
      Math.max(...sheetRows('long').map((row) => row.name.length)),
    ).toBeGreaterThanOrEqual(40)
  })

  it('sticky 頁只放底部列相關的區塊', () => {
    render(
      <MemoryRouter>
        <Showcase data="normal" only="sticky" />
      </MemoryRouter>,
    )
    const ids = [...document.querySelectorAll('[data-showcase]')].map((el) =>
      el.getAttribute('data-showcase'),
    )
    expect(ids).toEqual(['sticky-form', 'wizard'])
  })
})
