import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import allowlist from './sheetStatusAllowlist.json'

/**
 * #1305 查驗單狀態的文字與顏色只有一份：`ui/statusBadge.ts` 的
 * `SHEET_STATUS_BADGES`（頁面用 `SheetStatusBadge`、`OverdueBadge`）。
 * 管理端查驗單頁（`src/admin/sheets`）與現場頁（`src/field`）不得自己寫
 * 狀態碼對文字或顏色的對照，也不得自己寫查驗單專用的狀態詞。
 * 既有處列入 `sheetStatusAllowlist.json`（只減不增）；兩個頁面分支合併
 * 改用共用元件時清掉。
 */
const ROOTS = ['src/admin/sheets', 'src/field']
const STATUS_CODE =
  /\b(?:DRAFT|PENDING|IN_PROGRESS|COMPLETED|VOIDED|DEFICIENCY_OPEN|OVERDUE)\b/
// 狀態碼出現在同一行的 `label:` 或 `variant` 對照裡
const CODE_MAP = new RegExp(
  `${STATUS_CODE.source}[^\\n]*(?:label\\s*:|(?<![.?])\\bvariant\\s*[:=])|(?:label\\s*:|(?<![.?])\\bvariant\\s*[:=])[^\\n]*${STATUS_CODE.source}`,
)
// 查驗單專用的狀態詞：不得在頁面自己寫
const SHEET_WORDS = /待填|已作廢|已查完，缺失待處理|已完成 · 缺失待處理/

function files(dir: string): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  return entries.flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)
      ? [path]
      : []
  })
}

function offenders(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const file of ROOTS.flatMap(files)) {
    let count = 0
    for (const raw of readFileSync(file, 'utf8').split('\n')) {
      const line = raw.trim()
      if (/^(\/\/|\/\*|\*|\{\/\*)/.test(line)) continue
      if (CODE_MAP.test(line) || SHEET_WORDS.test(line)) count += 1
    }
    if (count > 0) found[file.replace(/^src\//, '')] = count
  }
  return found
}

describe('#1305 查驗單狀態只用共用定義', () => {
  it('頁面不得自己對照查驗單狀態的文字或顏色（既有處只減不增）', () => {
    const found = offenders()
    const allowed = allowlist as Record<string, { count: number }>
    for (const [file, count] of Object.entries(found)) {
      expect(
        count,
        `${file} 自己寫了查驗單狀態的文字或顏色，請改用 SheetStatusBadge／OverdueBadge`,
      ).toBeLessThanOrEqual(allowed[file]?.count ?? 0)
    }
    for (const [file, entry] of Object.entries(allowed)) {
      expect(
        found[file] ?? 0,
        `${file} 已清乾淨，請從白名單移除（${entry.count}→${found[file] ?? 0}）`,
      ).toBe(entry.count)
    }
  })

  it('反例：自己寫的對照會被抓到', () => {
    expect(CODE_MAP.test("{ value: 'IN_PROGRESS', label: '進行中' }")).toBe(
      true,
    )
    expect(
      CODE_MAP.test("PENDING: { label: '待填', variant: 'warning' }"),
    ).toBe(true)
    expect(SHEET_WORDS.test('<Badge>已作廢</Badge>')).toBe(true)
    expect(CODE_MAP.test('<SheetStatusBadge status="PENDING" />')).toBe(false)
    expect(CODE_MAP.test("status === 'COMPLETED'")).toBe(false)
    expect(
      CODE_MAP.test("status !== 'IN_PROGRESS' && message?.variant === 'x'"),
    ).toBe(false)
  })
})
