import { describe, expect, it } from 'vitest'
import {
  checkPaste,
  normalizeDate,
  parseManyPaste,
  splitZoneText,
  toManyRows,
  type PasteContext,
} from './pasteMany'

const zones = [
  { id: 'z1', name: '3F 東區' },
  { id: 'z2', name: '3F 西區' },
  { id: 'z3', name: 'B1 機房' },
  { id: 'z4', name: 'B2 機房' },
  { id: 'zw', name: '跨區／整棟' },
]
const ctx = (patch: Partial<PasteContext> = {}): PasteContext => ({
  type: 'INTAKE',
  zones,
  batches: [{ id: 'b1', name: '第一批' }],
  sharedZoneIds: [],
  existingSheets: 0,
  ...patch,
})

// 規格範例（虛構）：第三列名稱空白，沿用上一列。
const SAMPLE = [
  '分項名稱\t位置\t批次或送貨單號\t預定完成日\t進貨數量\t單位\t位置補充',
  '避震器\t3F 東區、3F 西區\tD-2301\t2026-12-31\t\t\t',
  '水管 200A\tB1 機房\tD-2302\t2026-12-31\t12.5\t支\t北側牆邊',
  '\tB2 機房\tD-2302\t\t8\t支\t',
].join('\n')

describe('一次開多張的貼上解析（SHT-R35、AC33）', () => {
  it('略過表頭；空白名稱沿用上一列並標示；位置自動比對', () => {
    const parsed = parseManyPaste(SAMPLE, ctx())
    expect(parsed.headerSkipped).toBe(true)
    expect(parsed.rows).toHaveLength(3)
    expect(parsed.rows[0].zoneIds).toEqual(['z1', 'z2'])
    expect(parsed.rows[2].name).toBe('水管 200A')
    expect(parsed.rows[2].inherited).toBe(true)
    expect(checkPaste(parsed.rows, ctx()).issues).toEqual([])
    expect(checkPaste(parsed.rows, ctx()).sheets).toBe(4)
  })

  it('位置對不上：標出哪一列，修正前不能帶入', () => {
    const parsed = parseManyPaste('避震器\t3F 東區、9F 不存在', ctx())
    expect(parsed.rows[0].zoneIds).toEqual(['z1', ''])
    const { issues } = checkPaste(parsed.rows, ctx())
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ row: 1, cell: 'zones' })
    expect(issues[0].message).toBe('找不到「9F 不存在」，請選一個位置。')
    // 使用者在預覽選了位置後就沒有問題。
    parsed.rows[0].zoneIds[1] = 'z3'
    expect(checkPaste(parsed.rows, ctx()).issues).toEqual([])
  })

  it('位置分隔符：、，;/ 都行，全形「／」是名稱的一部分', () => {
    expect(
      splitZoneText('3F 東區、3F 西區，B1 機房;B2 機房/跨區／整棟'),
    ).toEqual(['3F 東區', '3F 西區', 'B1 機房', 'B2 機房', '跨區／整棟'])
    const parsed = parseManyPaste('避震器\t跨區／整棟', ctx())
    expect(parsed.rows[0].zoneIds).toEqual(['zw'])
  })

  it('批次：找得到用 id，找不到標「將新增批次」，確認後才建立', () => {
    const context = ctx({ type: 'BUILD', sharedZoneIds: ['z1'] })
    const parsed = parseManyPaste(
      '防振吊架\t\t第一批\n送風管\t\t新批次',
      context,
    )
    const checked = checkPaste(parsed.rows, context)
    expect(checked.newBatches).toEqual(['新批次'])
    const rows = toManyRows(parsed.rows, context)
    expect(rows[0].tag).toBe('b1')
    expect(rows[1].tag).toBe('')
    expect(rows[1].new_batch).toBe('新批次')
  })

  it('日期接受 YYYY-MM-DD 與 YYYY/M/D，其他格式標錯', () => {
    expect(normalizeDate('2026/1/5')).toBe('2026-01-05')
    expect(normalizeDate('2026-02-30')).toBeNull()
    const bad = parseManyPaste('避震器\t\t\t下週五', ctx())
    expect(checkPaste(bad.rows, ctx()).issues[0]).toMatchObject({
      row: 1,
      cell: 'due_date',
      message: '日期請寫成 2026-12-31。',
    })
    // 沒寫年份：能確定就補今年並標「已補年份」，不算錯。
    const loose = parseManyPaste('避震器\t\t\t12/31', ctx())
    const issues = checkPaste(loose.rows, ctx()).issues
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ level: 'note' })
    expect(issues[0].message).toMatch(/^已補年份：\d{4}-12-31$/)
    expect(toManyRows(loose.rows, ctx())[0].due_date).toMatch(/^\d{4}-12-31$/)
  })

  it('數量規則：限進料、有數量要有單位、多位置不可填、非進料不可填', () => {
    const issues = (text: string, context = ctx()) =>
      checkPaste(parseManyPaste(text, context).rows, context).issues.map(
        (item) => item.cell,
      )
    expect(issues('甲\t3F 東區\t\t\t5\t')).toContain('received_qty_unit')
    expect(issues('甲\t3F 東區、3F 西區\t\t\t5\t組')).toContain('received_qty')
    expect(issues('甲\t3F 東區\t\t\t0\t組')).toContain('received_qty')
    expect(issues('甲\t3F 東區\t\t\t1234567890\t組')).toContain('received_qty')
    expect(issues('甲\t3F 東區\t\t\t5\t組', ctx({ type: 'TEST' }))).toContain(
      'received_qty',
    )
    expect(issues('甲\t3F 東區\t\t\t5\t組')).toEqual([])
  })

  it('施工的列沒寫位置：共用位置也沒有就標錯', () => {
    const context = ctx({ type: 'BUILD' })
    expect(
      checkPaste(parseManyPaste('防振吊架', context).rows, context).issues[0],
    ).toMatchObject({ cell: 'zones' })
    const shared = ctx({ type: 'BUILD', sharedZoneIds: ['z1', 'z2'] })
    expect(
      checkPaste(parseManyPaste('防振吊架', shared).rows, shared),
    ).toMatchObject({ issues: [], sheets: 2 })
  })

  it('超過 50 張整批不能帶入；CSV 的引號與換行也讀得懂', () => {
    const lines = Array.from({ length: 51 }, (_, i) => `項目 ${i}\t3F 東區`)
    const context = ctx({ type: 'TEST' })
    const checked = checkPaste(
      parseManyPaste(lines.join('\n'), context).rows,
      context,
    )
    expect(
      checked.issues.some((issue) => /最多 50 張/.test(issue.message)),
    ).toBe(true)
    const csv = parseManyPaste('"水管, 200A","3F 東區",D-1', ctx())
    expect(csv.rows[0].name).toBe('水管, 200A')
    expect(csv.rows[0].zoneIds).toEqual(['z1'])
  })

  it('引號未成對：回報讀不懂，不帶入任何一列', () => {
    expect(parseManyPaste('"未結束\t3F 東區', ctx()).parseError).toBeTruthy()
  })
})
