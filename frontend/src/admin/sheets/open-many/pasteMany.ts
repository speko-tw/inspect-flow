import { parseDelimited } from '../../../shared/tablePaste'
import { blankRow, type ManyRow, NO_ZONE } from './manyForm'

/** 貼上資料的一格；預覽表逐格顯示問題、逐格修改。 */
export type PasteCell =
  | 'name'
  | 'zones'
  | 'tag'
  | 'due_date'
  | 'received_qty'
  | 'received_qty_unit'
  | 'location_text'

export type PasteIssue = {
  /** 第幾列（1 起算，不含表頭）。 */
  row: number
  cell: PasteCell
  message: string
  /** note＝只是說明（例如已補年份），不擋帶入。 */
  level?: 'error' | 'note'
}

/** 預覽中的一列：全是可編輯的文字，問題由 checkPaste 即時算出。 */
export type PastedRow = {
  name: string
  /** 名稱欄空白、其餘欄有值：沿用上一列的名稱。 */
  inherited: boolean
  /** 貼上的位置文字（原樣），對應 zoneIds。 */
  zoneTexts: string[]
  /** 比對到的位置 id；空字串＝對不上，要在預覽選。 */
  zoneIds: string[]
  /** 第 3 欄原文：進料是送貨單號，施工與測試是批次名稱。 */
  tag: string
  due_date: string
  received_qty: string
  received_qty_unit: string
  location_text: string
}

export type PasteContext = {
  type: 'INTAKE' | 'BUILD' | 'TEST'
  zones: { id: string; name: string; is_active?: boolean }[]
  batches: { id: string; name: string }[]
  /** 共用位置：施工的列沒寫位置時由這裡補；數量也要對到有效位置。 */
  sharedZoneIds: string[]
  /** 目前表格已有的張數（算 50 張上限用）。 */
  existingSheets: number
}

export type ParsedPaste = {
  rows: PastedRow[]
  headerSkipped: boolean
  parseError?: string
}

export const MAX_PASTE_SHEETS = 50

const fold = (value: string) =>
  value.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

const HEADER_NAMES = ['分項名稱', '名稱', '材料', '設備']

/** 位置分隔：、，;/；全形「／」是名稱的一部分（跨區／整棟）。 */
export function splitZoneText(value: string): string[] {
  return value
    .split(/[、，,;；/]/)
    .map((part) => part.trim())
    .filter(Boolean)
}

/** YYYY-MM-DD，也接受 YYYY/M/D；不是合法日期回 null。 */
/** 沒寫年份的「12/31」「12-31」：能確定就補今年（台北時間），並標示已補。 */
export function normalizeDateLoose(
  value: string,
  today = new Date(),
): { date: string; filledYear: boolean } | null {
  const full = normalizeDate(value)
  if (full) return { date: full, filledYear: false }
  const match = /^(\d{1,2})[-/](\d{1,2})$/.exec(value.normalize('NFKC').trim())
  if (!match) return null
  const year = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
  }).format(today)
  const date = normalizeDate(`${year}-${match[1]}-${match[2]}`)
  return date ? { date, filledYear: true } : null
}

export function normalizeDate(value: string): string | null {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(
    value.normalize('NFKC').trim(),
  )
  if (!match) return null
  const [, y, m, d] = match
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(m) - 1 ||
    date.getUTCDate() !== Number(d)
  )
    return null
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
}

/** 貼上格式見規格「一次開多張的貼上欄位」；只在前端解析，TSV 優先、其次 CSV。 */
export function parseManyPaste(
  text: string,
  ctx: Pick<PasteContext, 'zones'>,
): ParsedPaste {
  let records: string[][]
  try {
    records = parseDelimited(
      text.startsWith('\uFEFF') ? text.slice(1) : text,
      text.includes('\t') ? '\t' : ',',
    )
  } catch (error) {
    return {
      rows: [],
      headerSkipped: false,
      parseError: error instanceof Error ? error.message : '貼上資料格式無效',
    }
  }
  let headerSkipped = false
  if (
    records[0] &&
    HEADER_NAMES.some((name) => fold(records[0][0] ?? '') === fold(name))
  ) {
    records = records.slice(1)
    headerSkipped = true
  }
  const zones = ctx.zones.filter((zone) => zone.is_active !== false)
  const rows: PastedRow[] = []
  let previousName = ''
  for (const cells of records) {
    const cell = (n: number) => (cells[n] ?? '').trim()
    let name = cell(0)
    let inherited = false
    const rest = cells.slice(1).some((value) => value.trim() !== '')
    if (!name && rest && previousName) {
      name = previousName
      inherited = true
    }
    previousName = name || previousName
    const zoneTexts = splitZoneText(cell(1))
    rows.push({
      name,
      inherited,
      zoneTexts,
      zoneIds: zoneTexts.map(
        (label) =>
          zones.find((zone) => fold(zone.name) === fold(label))?.id ?? '',
      ),
      tag: cell(2),
      due_date: cell(3),
      received_qty: cell(4),
      received_qty_unit: cell(5),
      location_text: cell(6),
    })
  }
  return { rows, headerSkipped }
}

/** 逐格檢查；使用者修改任何一格後即時重算。 */
export function checkPaste(
  rows: PastedRow[],
  ctx: PasteContext,
): { issues: PasteIssue[]; sheets: number; newBatches: string[] } {
  const issues: PasteIssue[] = []
  const newBatches = new Set<string>()
  let sheets = 0
  rows.forEach((row, index) => {
    const at = index + 1
    const add = (cell: PasteCell, message: string) =>
      issues.push({ row: at, cell, message })
    if (!row.name.trim()) add('name', '請填分項名稱。')
    else if (row.name.length > 128) add('name', '分項名稱最多 128 字。')
    row.zoneTexts.forEach((label, at) => {
      if (!row.zoneIds[at]) add('zones', `找不到「${label}」，請選一個位置。`)
    })
    const picked = row.zoneIds.filter(Boolean)
    if (new Set(picked).size < picked.length)
      add('zones', '同一列的位置重複了。')
    if (
      ctx.type === 'BUILD' &&
      !row.zoneIds.length &&
      !ctx.sharedZoneIds.length
    )
      add('zones', '施工要選位置。')
    if (row.tag.length > 64)
      add(
        'tag',
        ctx.type === 'INTAKE'
          ? '送貨單號最多 64 字。'
          : '批次名稱最多 64 字。',
      )
    if (ctx.type !== 'INTAKE' && row.tag.trim()) {
      const hit = ctx.batches.find(
        (batch) => fold(batch.name) === fold(row.tag),
      )
      if (!hit) newBatches.add(row.tag.trim())
    }
    if (row.due_date.trim()) {
      const parsed = normalizeDateLoose(row.due_date)
      if (!parsed) add('due_date', '日期請寫成 2026-12-31。')
      else if (parsed.filledYear)
        issues.push({
          row: at,
          cell: 'due_date',
          message: `已補年份：${parsed.date}`,
          level: 'note',
        })
    }
    const qty = row.received_qty.trim()
    const unit = row.received_qty_unit.trim()
    if (ctx.type !== 'INTAKE') {
      if (qty || unit) add('received_qty', '只有進料可以填數量與單位。')
    } else {
      if (qty && !/^\d{1,9}(\.\d{1,3})?$/.test(qty.normalize('NFKC')))
        add('received_qty', '數量要大於 0，整數最多 9 位、小數最多 3 位。')
      else if (qty && Number(qty) <= 0) add('received_qty', '數量要大於 0。')
      if (qty && !unit) add('received_qty_unit', '有數量就要填單位。')
      if (unit.length > 16) add('received_qty_unit', '單位最多 16 字。')
      if (qty && row.zoneIds.length > 1)
        add('received_qty', '一列有多個位置時不能填數量，請拆成多列。')
      else if (qty && !row.zoneIds.length && ctx.sharedZoneIds.length > 1)
        add('received_qty', '共用位置有多個，數量要在這一列選一個位置。')
    }
    if (row.location_text.length > 256)
      add('location_text', '位置補充最多 256 字。')
    sheets += Math.max(1, row.zoneIds.length || ctx.sharedZoneIds.length)
  })
  if (!rows.length)
    issues.push({ row: 0, cell: 'name', message: '沒有讀到任何一列資料。' })
  if (ctx.existingSheets + sheets > MAX_PASTE_SHEETS)
    issues.push({
      row: 0,
      cell: 'name',
      message: `一次最多 ${MAX_PASTE_SHEETS} 張，帶入後會有 ${ctx.existingSheets + sheets} 張，請減少。`,
    })
  return { issues, sheets, newBatches: [...newBatches] }
}

/** 預覽確認後轉成表格列；批次名稱對得到就用 id，對不到留名稱待送出時建立。 */
export function toManyRows(rows: PastedRow[], ctx: PasteContext): ManyRow[] {
  return rows.map((row) => {
    const next = blankRow()
    next.name = row.name.trim()
    next.zone_ids = row.zoneIds.filter(Boolean)
    if (ctx.type === 'INTAKE') next.tag = row.tag.trim()
    else if (row.tag.trim()) {
      const hit = ctx.batches.find(
        (batch) => fold(batch.name) === fold(row.tag),
      )
      if (hit) next.tag = hit.id
      else next.new_batch = row.tag.trim()
    }
    next.due_date = normalizeDateLoose(row.due_date)?.date ?? ''
    if (ctx.type === 'INTAKE') {
      next.received_qty_unit = row.received_qty_unit.trim()
      if (row.received_qty.trim()) {
        next.qty = {
          // 數量對到有效位置：列內另選的第一個，否則唯一的共用位置。
          [next.zone_ids[0] ??
          (ctx.sharedZoneIds.length === 1 ? ctx.sharedZoneIds[0] : NO_ZONE)]:
            row.received_qty.trim(),
        }
      }
    }
    next.location_text = row.location_text.trim()
    next.collapsed = true
    return next
  })
}
