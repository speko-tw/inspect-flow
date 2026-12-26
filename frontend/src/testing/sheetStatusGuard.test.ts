import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import allowlist from './sheetStatusAllowlist.json'
import { findViolations } from './sheetStatusScan'

/**
 * #1305 查驗單狀態的文字與顏色只有一份：`ui/statusBadge.ts` 的
 * `SHEET_STATUS_BADGES`（頁面用 `SheetStatusBadge`、`OverdueBadge`）。
 * 管理端查驗單頁（`src/admin/sheets`）與現場頁（`src/field`）不得自己寫
 * 狀態碼對文字或顏色的對照、也不得依狀態碼回傳文字或顏色。用 TypeScript
 * 編譯器 API 解析（見 `sheetStatusScan.ts`），所以多行物件、分開的文字表
 * 與顏色表、if／switch／三元都抓得到。既有處列入
 * `sheetStatusAllowlist.json`（只減不增）；兩個頁面分支合併改用共用元件時清掉。
 */
const ROOTS = ['src/admin/sheets', 'src/field']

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
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

function offenders(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const file of ROOTS.flatMap(files)) {
    const count = findViolations(readFileSync(file, 'utf8'), file).length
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
})

describe('#1305 查驗單狀態守門的反例', () => {
  const scan = (code: string) => findViolations(code, 'sample.tsx')

  it('多行物件對照表', () => {
    expect(
      scan(`const MAP = {
        IN_PROGRESS: {
          text: 'x',
          label: '進行中',
          variant: 'info',
        },
      }`),
    ).toHaveLength(1)
  })

  it('分開的顏色表與文字表（字串值）', () => {
    expect(
      scan(`const COLORS: Record<string, string> = {
        PENDING: 'outline',
        DEFICIENCY_OPEN: 'warning',
      }`),
    ).toHaveLength(2)
    expect(
      scan(
        `const TEXT = { 'IN_PROGRESS': '進行中', VOIDED: "已作廢" } as const`,
      ),
    ).toHaveLength(2)
  })

  it('依狀態碼回傳顏色或文字的 if、switch、三元', () => {
    expect(
      scan(`function tone(status: string) {
        if (status === 'IN_PROGRESS') return 'warning'
        return 'neutral'
      }`),
    ).toHaveLength(1)
    expect(
      scan(`function text(status: string) {
        switch (status) {
          case 'PENDING':
            return '待填'
          default:
            return ''
        }
      }`),
    ).toHaveLength(1)
    expect(
      scan(`const v = status === 'COMPLETED' ? 'success' : 'info'`),
    ).toHaveLength(1)
    expect(
      scan(`function f(status: string) {
        if (status !== 'DRAFT') {
          return { label: '進行中', variant: 'info' }
        }
      }`),
    ).toHaveLength(1)
  })

  it('同一個物件裡的狀態碼加狀態文字', () => {
    expect(
      scan(`const options = [{ value: 'IN_PROGRESS', label: '進行中' }]`),
    ).toHaveLength(1)
  })

  it('合法用法不誤抓：共用元件、非顯示邏輯、一般訊息', () => {
    expect(
      scan(`const a = <SheetStatusBadge status="IN_PROGRESS" />`),
    ).toEqual([])
    expect(scan(`const b = <SheetStatusBadge status={'PENDING'} />`)).toEqual(
      [],
    )
    // 狀態比較後做非顯示邏輯（能不能按、要不要送出）
    expect(
      scan(`function canStart(status: string) {
        if (status === 'PENDING') return true
        if (status === 'IN_PROGRESS') {
          return false
        }
        return status !== 'COMPLETED' ? 1 : 2
      }`),
    ).toEqual([])
    expect(
      scan(`switch (task.status) {
        case 'PENDING':
          start()
          break
        case 'COMPLETED':
          done = true
      }`),
    ).toEqual([])
    // 鍵是別的名字、值是狀態碼；一般長訊息不算狀態詞
    expect(
      scan(`const c = { status: 'PENDING', next: 'IN_PROGRESS' }
        const d = status === 'IN_PROGRESS' ? '任務已進入進行中。' : ''`),
    ).toEqual([])
    expect(scan(`const e = { primary: 'warning', label: '儲存' }`)).toEqual([])
  })
})
