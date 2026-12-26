/// <reference types="node" />
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import allowlist from './pageCssAllowlist.json'

/**
 * #1305 守門（UDS-R06、R29、R30）：頁面 CSS 不得自訂顏色、字級、圓角，
 * 一律用共用 token 與元件。既有的違規列在 pageCssAllowlist.json，並註明由
 * 哪一頁清掉；白名單只減不增：數量變多會失敗，清掉之後也要同步降低
 * （否則會失敗），這樣不會有人悄悄放寬。
 *
 * 重新產生（清掉一些之後）：UPDATE_PAGE_CSS_ALLOWLIST=1 npx vitest run \
 *   src/testing/pageCssGuard.test.ts
 */
const root = path.resolve(__dirname, '..')
const sharedPrefixes = [
  'styles.css',
  'styles/',
  'components/',
  'ui/',
  'layout/',
]

function cssFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return cssFiles(file)
    return file.endsWith('.css') ? [file] : []
  })
}

function count(source: string) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '')
  return {
    color: (text.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? [])
      .length,
    fontSize: (
      text.match(/font-size:\s*(?!var\(|inherit|calc\(var)[^;]*\d/g) ?? []
    ).length,
    radius: (
      text.match(/border-radius:\s*(?!var\(|0\b|inherit)[^;]*\d/g) ?? []
    ).length,
  }
}

function clearedBy(file: string): string {
  if (file.startsWith('field/')) return '現場畫面（#1307 現場流程各頁）'
  if (file.startsWith('admin/templates/')) return '檢查表編輯器（T22）'
  if (file.startsWith('admin/evidence/')) return '內業照片編修（FEV 照片頁）'
  if (file.startsWith('admin/reports/')) return '報告頁（RPT 報告各頁）'
  if (file.startsWith('admin/')) return '該頁所屬的管理端畫面作者'
  if (file.startsWith('auth/')) return '登入與帳號頁作者'
  if (file.startsWith('support/')) return '支援頁作者（#964）'
  return '該頁作者'
}

const actual: Record<string, ReturnType<typeof count>> = {}
for (const file of cssFiles(root)) {
  const relative = path.relative(root, file).replaceAll('\\', '/')
  if (sharedPrefixes.some((prefix) => relative.startsWith(prefix))) continue
  const result = count(readFileSync(file, 'utf8'))
  if (result.color + result.fontSize + result.radius > 0) {
    actual[relative] = result
  }
}

if (process.env.UPDATE_PAGE_CSS_ALLOWLIST === '1') {
  const next = Object.fromEntries(
    Object.entries(actual).map(([file, result]) => [
      file,
      { ...result, clearedBy: clearedBy(file) },
    ]),
  )
  writeFileSync(
    path.join(__dirname, 'pageCssAllowlist.json'),
    JSON.stringify(next, null, 2) + '\n',
  )
}

type Entry = { color: number; fontSize: number; radius: number }
const allowed = allowlist as Record<string, Entry & { clearedBy: string }>

describe('#1305 頁面 CSS 不得自訂顏色、字級、圓角', () => {
  it('頁面 CSS 的自訂值只減不增', () => {
    for (const [file, result] of Object.entries(actual)) {
      const limit = allowed[file] ?? { color: 0, fontSize: 0, radius: 0 }
      for (const key of ['color', 'fontSize', 'radius'] as const) {
        expect(
          result[key],
          `${file} 的 ${key} 自訂值 ${result[key]} 個，超過白名單 ${limit[key]}；` +
            '請改用 token（顏色 var(--color-*)、字級 var(--font-size-*)、圓角 var(--radius-*)）',
        ).toBeLessThanOrEqual(limit[key])
      }
    }
  })

  it('清掉之後白名單要同步降低，每一項註明由哪一頁清掉', () => {
    for (const [file, limit] of Object.entries(allowed)) {
      expect(limit.clearedBy, `${file} 缺少 clearedBy`).toBeTruthy()
      const result = actual[file] ?? { color: 0, fontSize: 0, radius: 0 }
      for (const key of ['color', 'fontSize', 'radius'] as const) {
        expect(
          result[key],
          `${file} 的 ${key} 已降到 ${result[key]}，請把白名單從 ${limit[key]} 降下來` +
            '（UPDATE_PAGE_CSS_ALLOWLIST=1 重新產生）',
        ).toBe(limit[key])
      }
    }
  })
})

describe('#1305 選中狀態必須有填色、粗體與 ✓', () => {
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

  it('共用選項元件在選中時顯示 ✓', () => {
    for (const file of [
      'components/ChipFilter.tsx',
      'components/SegmentedFilter.tsx',
      'components/JudgeButtons.tsx',
    ]) {
      expect(read(file), file).toContain('✓')
    }
  })

  it('每個 aria-pressed 選中規則都有背景填色與 700 字重', () => {
    const offenders: string[] = []
    for (const file of cssFiles(root)) {
      const relative = path.relative(root, file).replaceAll('\\', '/')
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const match of text.matchAll(
        /([^{}]*\[aria-pressed='true'\][^{}]*)\{([^}]*)\}/g,
      )) {
        const selector = match[1]!.trim()
        const body = match[2]!
        // 載入中、懸停與子元素的細項規則不是選中外觀本身。
        if (
          /:hover|::|\.chipCount|\.button-content|:focus|-mark\b/.test(
            selector,
          )
        )
          continue
        if (!/background/.test(body) || !/font-weight:\s*700/.test(body)) {
          offenders.push(`${relative}: ${selector}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
