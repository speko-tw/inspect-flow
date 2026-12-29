import type { OpenRow } from '../../../sheets'
import { openRow, validate, type OpenForm } from '../open/openForm'

/** 一次最多開的張數（SHT-R21、AC20）。 */
export const MAX_SHEETS = 50

/** 表格的一列。派給與檢查表為 null 時「沿用」共用設定。 */
export type ManyRow = {
  /** 只給畫面當 key，不送出。 */
  id: string
  name: string
  zone_ids: string[]
  /** 進料：送貨單號；施工、測試：批次（空字串＝不指定）。 */
  tag: string
  /** 另一類型的送貨單號／批次，只留在表單，切回時恢復。 */
  inactive_type_values?: { tag: string; new_batch: string }
  assignee_id: string | null
  checklist_id: string | null
  /** 進貨數量，依位置分開（鍵：位置 id；沒有位置時用 NO_ZONE）。 */
  qty: Record<string, string>
  received_qty_unit: string
  /** 位置選單是否在該列下方展開。 */
  open: boolean
  /** 預定完成日（貼上的第 4 欄）；空字串沿用共用設定。 */
  due_date: string
  /** 位置補充（貼上的第 7 欄）。 */
  location_text: string
  /** 貼上的批次名稱在專案內找不到：送出前先建立，再換成 id 放進 tag。 */
  new_batch: string
  /** 手機：填好並離開後收成一行；點一下展開。電腦不收合。 */
  collapsed: boolean
  /** 手機：「其他設定」（派給、檢查表、批次）是否展開。 */
  more: boolean
}

let counter = 0
export function blankRow(): ManyRow {
  counter += 1
  return {
    id: `row-${Date.now().toString(36)}-${counter}`,
    name: '',
    zone_ids: [],
    tag: '',
    assignee_id: null,
    checklist_id: null,
    qty: {},
    received_qty_unit: '',
    open: false,
    due_date: '',
    location_text: '',
    new_batch: '',
    collapsed: false,
    more: false,
  }
}

/** 有填任何東西的列才算數；最下面永遠留一列空白。 */
export function isFilled(row: ManyRow): boolean {
  return Boolean(
    row.name.trim() ||
    row.zone_ids.length ||
    row.tag.trim() ||
    row.new_batch.trim() ||
    row.inactive_type_values?.tag.trim() ||
    row.inactive_type_values?.new_batch.trim() ||
    row.due_date ||
    row.location_text.trim() ||
    row.assignee_id ||
    row.checklist_id ||
    Object.values(row.qty).some((value) => value.trim()) ||
    row.received_qty_unit.trim(),
  )
}

/** 確保最後一列是空白列。 */
export function withTrailingBlank(rows: ManyRow[]): ManyRow[] {
  const last = rows.at(-1)
  return last && !isFilled(last) ? rows : [...rows, blankRow()]
}

/** 共用位置：列內沒另選時沿用。 */
export function sharedZoneIds(shared: OpenForm): string[] {
  return shared.locations
    .map((location) => location.zone_id)
    .filter((id): id is string => Boolean(id))
}

/** 沒有位置時的數量鍵。 */
export const NO_ZONE = '_'

/** 實際要開的位置清單；沒有位置時是 [null]（開一張沒有位置的單）。 */
export function zoneList(shared: OpenForm, row: ManyRow): (string | null)[] {
  const zones = effectiveZones(shared, row)
  return zones.length ? zones : [null]
}

/** 這一列實際要開的位置：列內另選以列為準，否則沿用共用位置。 */
export function effectiveZones(shared: OpenForm, row: ManyRow): string[] {
  return row.zone_ids.length ? row.zone_ids : sharedZoneIds(shared)
}

/** 每列張數：沒有位置算 1 張（施工另行驗證必選）。 */
export function sheetsOf(shared: OpenForm, row: ManyRow): number {
  return Math.max(1, effectiveZones(shared, row).length)
}

/** 把共用設定與一列合成單張表單，沿用單張開單的轉換與驗證。 */
export function rowForm(shared: OpenForm, row: ManyRow): OpenForm {
  const intake = shared.inspection_type === 'INTAKE'
  return {
    ...shared,
    name: row.name,
    checklist_id: row.checklist_id ?? shared.checklist_id,
    assignee_id: row.assignee_id ?? shared.assignee_id,
    due_date: row.due_date || shared.due_date,
    location_text: row.location_text.trim() || undefined,
    batch_id: (intake ? row.inactive_type_values?.tag : row.tag) || null,
    delivery_no:
      (intake ? row.tag : row.inactive_type_values?.tag)?.trim() || null,
    received_qty_unit: intake ? row.received_qty_unit : null,
    locations: zoneList(shared, row).map((zone_id) => ({
      zone_id,
      // 一列只有一個位置時，數量跟著那個位置。
      received_qty: intake ? (row.qty[zone_id ?? NO_ZONE] ?? '') : undefined,
    })),
  }
}

export function toOpenRows(shared: OpenForm, rows: ManyRow[]): OpenRow[] {
  return rows.filter(isFilled).map((row) => openRow(rowForm(shared, row)))
}

/** 位置摘要：最多列兩個名稱，其餘寫「等 N 處」，不被截掉（張數一定看得到）。 */
export function zoneSummary(names: string[]): string {
  if (names.length <= 2) return names.join('、')
  return `${names.slice(0, 2).join('、')} 等 ${names.length} 處`
}

export type RowErrors = Record<string, string>

/** 逐列驗證；回傳 { 列 id: { 欄名: 訊息 } }，共用欄位的錯誤在 shared。 */
export function validateMany(
  shared: OpenForm,
  rows: ManyRow[],
  dispatch: boolean,
): { shared: RowErrors; rows: Record<string, RowErrors>; total: number } {
  const result: { shared: RowErrors; rows: Record<string, RowErrors> } = {
    shared: {},
    rows: {},
  }
  const filled = rows.filter(isFilled)
  if (!shared.checklist_id) result.shared.checklist_id = '請選檢查表。'
  if (!shared.system.name.trim()) result.shared.system = '請填系統。'
  for (const row of filled) {
    const form = rowForm(shared, row)
    const problems = validate(form, dispatch)
    // 共用欄位由上面統一處理，這裡只留該列自己的欄位。
    delete problems.system
    if (!row.checklist_id) delete problems.checklist_id
    if (!row.assignee_id && shared.assignee_id) delete problems.assignee_id
    if (Object.keys(problems).length) result.rows[row.id] = problems
  }
  const sheets = filled.reduce((sum, row) => sum + sheetsOf(shared, row), 0)
  if (sheets > MAX_SHEETS) {
    result.shared.rows = `一次最多 ${MAX_SHEETS} 張，目前 ${sheets} 張，請減少。`
  }
  if (!filled.length) result.shared.rows = '請至少填一列。'
  return {
    ...result,
    total:
      Object.keys(result.shared).length +
      Object.values(result.rows).reduce(
        (sum, item) => sum + Object.keys(item).length,
        0,
      ),
  }
}

/**
 * 把單張表單合回表格的一列（切回「一次多張」時用）：
 * 單張改過的內容以單張為準，沒動的欄位維持原本的「沿用」。
 */
export function rowFromForm(
  form: OpenForm,
  shared: OpenForm,
  base?: ManyRow,
): ManyRow {
  const intake = form.inspection_type === 'INTAKE'
  const row: ManyRow = { ...(base ?? blankRow()) }
  const zones = form.locations
    .map((item) => item.zone_id)
    .filter((id): id is string => Boolean(id))
  const sharedZones = sharedZoneIds(shared)
  row.name = form.name
  // 位置沒動就原樣保留（連順序）；和共用位置一樣才改回「沿用」，
  // 不一樣才算列內另選。
  const before = base ? effectiveZones(shared, base) : null
  row.zone_ids =
    before &&
    before.length === zones.length &&
    before.every((id, at) => id === zones[at])
      ? [...(base?.zone_ids ?? [])]
      : zones.length === sharedZones.length &&
          zones.every((id) => sharedZones.includes(id))
        ? []
        : zones
  row.tag = intake ? (form.delivery_no ?? '') : (form.batch_id ?? '')
  // 單張沒有「待新增批次」：批次欄沒被改（單張沒另選批次）就保留原本的名稱，
  // 只有明確選了批次才覆寫。
  row.new_batch =
    !intake && !form.batch_id && base?.new_batch ? base.new_batch : ''
  row.received_qty_unit = form.received_qty_unit ?? ''
  row.location_text = form.location_text ?? ''
  row.qty = {}
  for (const item of form.locations)
    if (item.received_qty) row.qty[item.zone_id ?? NO_ZONE] = item.received_qty
  row.assignee_id =
    form.assignee_id && form.assignee_id !== shared.assignee_id
      ? form.assignee_id
      : null
  row.checklist_id =
    form.checklist_id && form.checklist_id !== shared.checklist_id
      ? form.checklist_id
      : null
  row.due_date =
    form.due_date && form.due_date !== shared.due_date ? form.due_date : ''
  return row
}
