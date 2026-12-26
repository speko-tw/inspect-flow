import {
  detectPasteColumns,
  PASTE_COLUMN_LABELS,
  type PasteOptions,
  type PasteColumn,
} from './pasteColumns'
import type { InspectionPoint } from './api'
import { blankPoint } from './templateEditorUtils'
import {
  formatInspectionStandard,
  type NumericCondition,
} from '../../ui/inspectionStandard'

/** IP-R35：專案查核項次建立上限，貼上預覽與送出驗證共用。 */
export const MAX_INSPECTION_POINTS = 200

/** 後端支援的明確判定值；空字串代表尚未選擇。 */
export type PointJudgment = '' | 'none' | 'text' | 'numeric'

/** 一列表格輸入；id 僅供前端穩定操作，不送入建立 API。 */
export type PointRow = {
  id: string
  title: string
  judgment: PointJudgment
  standard: string
  unit: string
  photos: string
  instruction: string
  measurement?: string
  optional?: string
}

/** 可編輯欄位名稱，用於錯誤定位與欄位焦點。 */
export type PointCell = keyof Omit<PointRow, 'id'>

/** 貼上解析後定位到資料列與欄位的疑慮。 */
export type BatchRowIssue = {
  row: number
  field: PointCell
  message: string
  severity: 'error' | 'warning'
}
/** 保留偵測格式、欄數基準及表頭略過資訊的解析結果。 */
export type ParsedBatch = {
  columns?: PasteColumn[]
  headers?: string[]
  headerUncertain?: boolean
  headerDetected?: boolean
  unconfirmedColumns?: number[]
  rows: PointRow[]
  issues: BatchRowIssue[]
  headerSkips: number
  baselineColumns: number
  format: 'tsv' | 'csv'
  parseError?: string
}

const empty = (id: string): PointRow => ({
  id,
  title: '',
  judgment: '',
  standard: '',
  unit: '',
  photos: '1',
  instruction: '',
})

const normalize = (value: string) =>
  value
    .replace(/[０-９]/g, (char) =>
      String.fromCharCode(char.charCodeAt(0) - 0xfee0),
    )
    .replace(/[．。]/g, '.')
    .replace(/[＋]/g, '+')
    .replace(/[－−]/g, '-')
    .replace(/／/g, '/')
    .replace(/＞＝|≧|>=/g, '≥')
    .replace(/＜＝|≦|<=/g, '≤')
    .replace(/＞/g, '>')
    .replace(/＜/g, '<')
    .replace(/＝/g, '=')
    .replace(/～|〜|~/g, '～')
    .replace(/\+\/-|\+\//g, '±')
    .replace(/\s+/g, ' ')
    .trim()

type ParsedStandard = NonNullable<InspectionPoint['numeric_standard']>

/** 取出已正規化、並去掉結尾單位的標準文字。 */
function standardBody(raw: string, unit: string): string {
  const normalized = normalize(raw)
  const suffix = unit.trim()
  if (!suffix || !normalized.endsWith(suffix)) return normalized
  return normalized.slice(0, -suffix.length).trim()
}

/** 比較符號與解析出的條件；`>`、`<` 是不含等於的嚴格比較（TPL-R06）。 */
const COMPARISONS: Record<string, NumericCondition> = {
  '≥': '>=',
  '≤': '<=',
  '>': '>',
  '<': '<',
  '=': '=',
}

/** 將表格標準文法轉成項次結構；不把連字號猜成區間。 */
export function parseInspectionStandard(
  raw: string,
  unit = '',
): ParsedStandard | null {
  const suffix = unit.trim()
  const value = standardBody(raw, unit)
  let match = value.match(
    /^(≥|≤|=)\s*(-?\d+(?:\.\d+)?)(?:\s*±\s*(\d+(?:\.\d+)?))?$/,
  )
  if (match) {
    return {
      value: match[2],
      condition: COMPARISONS[match[1]],
      unit: suffix,
      tolerance: match[3] ?? null,
    }
  }
  // 嚴格比較帶誤差的意思不明確（> 1 ± 0.5 該從哪裡算起），所以不接受；
  // 要容許誤差請用 ≥、≤、= 或「標準值 ± 誤差」。
  match = value.match(/^(>|<)\s*(-?\d+(?:\.\d+)?)$/)
  if (match) {
    return {
      value: match[2],
      condition: COMPARISONS[match[1]],
      unit: suffix,
      tolerance: null,
    }
  }
  // TPL-R13：沒有比較符號的「標準值 ± 誤差」是 range／tolerance，
  // 與範本編輯器一致；要表示「等於」且帶誤差須明寫 `= 標準值 ± 誤差`。
  match = value.match(/^(-?\d+(?:\.\d+)?)\s*±\s*(\d+(?:\.\d+)?)$/)
  if (match) {
    return {
      value: match[1],
      condition: 'range',
      unit: suffix,
      tolerance: match[2],
      range_form: 'tolerance',
      lower_bound: null,
      upper_bound: null,
    }
  }
  match = value.match(/^(-?\d+(?:\.\d+)?)\s*～\s*(-?\d+(?:\.\d+)?)$/)
  if (match) {
    return {
      value: null,
      condition: 'range',
      unit: suffix,
      tolerance: null,
      range_form: 'interval',
      lower_bound: match[1],
      upper_bound: match[2],
    }
  }
  return null
}

/** 無法解析時列出全部可用寫法，讓使用者知道該怎麼改。 */
const STANDARD_USAGE = '可用：≥ 1、≤ 1、> 1、< 1、= 1、5～10、10 ± 0.5'

/**
 * 數值標準無法解析時的錯誤訊息。只有輸入連字號區間（如 `5-10`）
 * 才提示改用 ～；其他輸入一律列出全部可用寫法，不猜使用者的意思。
 */
export function numericStandardError(raw: string, unit = ''): string {
  const value = standardBody(raw, unit)
  if (/^-?\d+(?:\.\d+)?\s*-\s*-?\d+(?:\.\d+)?$/.test(value)) {
    return `數值格式不正確；區間請使用 ～，不能使用連字號。${STANDARD_USAGE}`
  }
  return `數值格式不正確；${STANDARD_USAGE}`
}

/**
 * 以共用的 `inspectionStandard` 格式器輸出標準文字，供往返比對解析結果。
 * 這只是顯示用格式，不是送進建立 API 的內容。
 */
export function formatPointStandard(point: InspectionPoint): string {
  return formatInspectionStandard(point)
}

/** 以白話預覽數值判定；未通過文法時提示需修正。 */
export function formatPointRowStandard(row: PointRow): string {
  const standard = parseInspectionStandard(row.standard, row.unit)
  if (!standard) return '數值格式需修正'
  const unit = standard.unit ? ` ${standard.unit}` : ''
  if (standard.condition === 'range' && standard.range_form === 'interval') {
    return `→ ${standard.lower_bound} 到 ${standard.upper_bound}${unit}`
  }
  // 與標準格式器一致：≥／≤ 帶誤差時也要顯示，不得在預覽默默丟掉。
  const extra = standard.tolerance ? `（± ${standard.tolerance}）` : ''
  if (standard.condition === '>=') {
    return `→ ${standard.value} 以上${unit}${extra}`
  }
  if (standard.condition === '<=') {
    return `→ ${standard.value} 以下${unit}${extra}`
  }
  // 「大於／小於」不含標準值本身，與「以上／以下」刻意分開用詞。
  if (standard.condition === '>') {
    return `→ 大於 ${standard.value}${unit}`
  }
  if (standard.condition === '<') {
    return `→ 小於 ${standard.value}${unit}`
  }
  if (standard.tolerance) {
    return `→ ${standard.value} ± ${standard.tolerance}${unit}`
  }
  return `→ ${standard.value}${unit}`
}

/** 把一列轉為後端既有 InspectionPoint wire shape。 */
export function rowToPoint(row: PointRow, sequence: number): InspectionPoint {
  const point = blankPoint(sequence)
  point.clientKey = row.id
  point.title = row.title.trim()
  point.instruction = row.instruction
  point.evidence_requirements = [{ min_count: Number(row.photos || '1') }]
  if (row.judgment === 'text') {
    point.text_standard = { text: row.standard.trim() }
  } else if (row.judgment === 'numeric') {
    const standard = parseInspectionStandard(row.standard, row.unit)
    if (standard) {
      const fieldKey = row.id
      point.measurement_fields = [
        {
          client_id: fieldKey,
          clientKey: fieldKey,
          name: point.title,
          nameLinked: true,
          field_type: 'number',
          unit: null,
        },
      ]
      point.numeric_standard = {
        ...standard,
        measurement_field_client_key: fieldKey,
      }
    }
  }
  return point
}

function parseDelimited(input: string, delimiter: '\t' | ','): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let cell = ''
  let quoted = false
  let closedQuote = false
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
        closedQuote = true
      } else {
        cell += char
      }
    } else if (
      closedQuote &&
      char !== delimiter &&
      char !== '\r' &&
      char !== '\n'
    ) {
      throw new Error('引號後只能接欄位分隔符或換行')
    } else if (char === '"' && cell === '' && !closedQuote) {
      quoted = true
    } else if (char === '"') {
      // 只有儲存格開頭才開啟引用；1/2" 管等吋記號保留原文。
      cell += char
    } else if (char === delimiter) {
      record.push(cell)
      cell = ''
      closedQuote = false
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1
      record.push(cell)
      records.push(record)
      record = []
      cell = ''
      closedQuote = false
    } else {
      cell += char
    }
  }
  if (quoted) throw new Error('引號未成對')
  record.push(cell)
  if (record.some((entry) => entry !== '') || records.length === 0) {
    records.push(record)
  }
  return records.filter((row) => row.some((value) => value.trim() !== ''))
}

function judgment(value: string): PointJudgment {
  const normalized = value.trim().toLowerCase()
  if (['無', 'none'].includes(normalized)) return 'none'
  if (['文字', 'text', 'textual'].includes(normalized)) return 'text'
  if (['數值', 'numeric', 'number'].includes(normalized)) return 'numeric'
  return ''
}

/**
 * 判斷貼上的文字是否像表格資料（IP-R35）：含 Tab，或去掉尾端換行後
 * 至少兩行。單格文字、只含逗號的一行字不攔截，交還給輸入欄原生貼上。
 */
export function looksLikeTablePaste(text: string): boolean {
  if (text.includes('\t')) return true
  return text.replace(/[\r\n]+$/, '').split(/\r\n|\n|\r/).length >= 2
}

/** 解析貼上的 TSV 或 RFC 4180 CSV；空格分隔不會被當成資料表。 */
export function parseBatchRows(
  input: string,
  options: PasteOptions = {},
): ParsedBatch {
  const format = input.includes('\t') ? 'tsv' : 'csv'
  let records: string[][]
  try {
    records = parseDelimited(
      input.replace(/^\uFEFF/, ''),
      format === 'tsv' ? '\t' : ',',
    )
  } catch (error) {
    return {
      rows: [],
      issues: [],
      headerSkips: 0,
      baselineColumns: 0,
      format,
      parseError: error instanceof Error ? error.message : '貼上資料格式無效',
    }
  }
  const detected = detectPasteColumns(records, options.sheetFormat)
  const columns = options.columns ?? detected.columns
  const headerSkips =
    options.firstRowIsHeader === undefined
      ? detected.headerSkips
      : detected.leadingSkips + Number(options.firstRowIsHeader)
  const unconfirmedColumns = columns.flatMap((key, index) =>
    key === 'unconfirmed' &&
    records.slice(headerSkips).some((row) => row[index]?.trim())
      ? [index + 1]
      : [],
  )
  const keys: PasteColumn[] = [
    'title',
    'judgment',
    'standard',
    'unit',
    'photos',
    'instruction',
    'measurement',
    'optional',
  ]
  const mapping = keys.map((key) => columns.indexOf(key))
  const imported = columns.filter(
    (key) => key !== 'skip' && key !== 'unconfirmed',
  )
  const mappingError = unconfirmedColumns.length
    ? `請確認第 ${unconfirmedColumns.join('、')} 欄要放在哪裡，或明確選擇不匯入。`
    : new Set(imported).size !== imported.length
      ? duplicateMessage(columns)
      : !columns.includes('title')
        ? '請選擇哪一欄是項次名稱。'
        : undefined
  const data = records
    .slice(headerSkips)
    .filter((cells) =>
      cells.some(
        (value, index) =>
          columns[index] !== 'skip' &&
          columns[index] !== undefined &&
          value.trim() !== '',
      ),
    )
  const issues: BatchRowIssue[] = []
  const columnCounts = data.map((cells) => cells.length)
  const frequencies = new Map<number, number>()
  columnCounts.forEach((count) =>
    frequencies.set(count, (frequencies.get(count) ?? 0) + 1),
  )
  const baselineColumns =
    [...frequencies.entries()].sort(
      (left, right) => right[1] - left[1] || right[0] - left[0],
    )[0]?.[0] ?? 0
  const rows = data.map((cells, rowIndex) => {
    const value = (column: number) =>
      column < 0 ? '' : (cells[column] ?? '').trim()
    const rawValue = (column: number) =>
      column < 0 ? '' : (cells[column] ?? '')
    const row = empty(`parsed-${rowIndex}`)
    row.title = value(mapping[0])
    row.judgment = judgment(value(mapping[1]))
    row.standard = value(mapping[2])
    row.unit = value(mapping[3])
    row.photos = value(mapping[4]) || '1'
    row.instruction = rawValue(mapping[5])
    if (options.sheetFormat) {
      row.measurement = value(mapping[6]).normalize('NFKC')
      row.optional = value(mapping[7]).normalize('NFKC')
      const check = (field: PointCell, message: string) =>
        issues.push({ row: rowIndex, field, message, severity: 'error' })
      if (!['', '文字', '日期時間', '數值'].includes(row.measurement))
        check('measurement', '實測欄請選文字、日期時間或數值')
      if (
        row.judgment === 'numeric' &&
        !['', '數值'].includes(row.measurement)
      )
        check('measurement', '數值判定的實測欄只能是數值')
      if (
        row.optional === '是' &&
        !row.measurement &&
        row.judgment !== 'numeric'
      )
        check('optional', '請先選實測欄，才能設定選填')
      if (row.measurement === '數值' && !row.unit)
        check('unit', '數值實測欄請填單位')
      if (!['', '是', '否'].includes(row.optional))
        check('optional', '選填請填是或否')
      if (row.title.length > 256) check('title', '檢查項目名稱最多 256 字')
      if (row.instruction.length > 2000)
        check('instruction', '說明最多 2000 字')
    }
    if (mapping[1] < 0) {
      const fallback = options.defaultJudgment ?? 'auto'
      row.judgment =
        fallback === 'auto' ? (row.standard ? 'text' : 'none') : fallback
    }
    if (!row.title)
      issues.push({
        row: rowIndex,
        field: 'title',
        message: '請輸入項次名稱',
        severity: 'error',
      })
    if (!row.judgment)
      issues.push({
        row: rowIndex,
        field: 'judgment',
        message: value(mapping[1])
          ? `判定「${value(mapping[1])}」無法辨識，請改為無、文字或數值`
          : '請明確選擇無、文字或數值',
        severity: 'error',
      })
    if (
      row.judgment === 'numeric' &&
      !parseInspectionStandard(row.standard, row.unit)
    ) {
      issues.push({
        row: rowIndex,
        field: 'standard',
        message: numericStandardError(row.standard, row.unit),
        severity: 'error',
      })
    }
    if (row.judgment === 'numeric' && !row.unit) {
      issues.push({
        row: rowIndex,
        field: 'unit',
        message: '數值判定請輸入單位',
        severity: 'error',
      })
    }
    if (row.judgment === 'text' && !row.standard) {
      issues.push({
        row: rowIndex,
        field: 'standard',
        message: '文字判定請輸入標準內容',
        severity: 'error',
      })
    }
    if (
      !/^\d+$/.test(row.photos) ||
      Number(row.photos) < 1 ||
      Number(row.photos) > 20
    ) {
      issues.push({
        row: rowIndex,
        field: 'photos',
        message: '照片至少請輸入 1 到 20 的整數',
        severity: 'error',
      })
    }
    if (cells.length !== baselineColumns)
      issues.push({
        row: rowIndex,
        field: 'instruction',
        message: `這列有 ${cells.length} 欄，多數列有 ${baselineColumns} 欄`,
        severity: 'warning',
      })
    if (
      !detected.headerSkips &&
      !options.columns &&
      cells.length > (options.sheetFormat ? 8 : 6)
    )
      issues.push({
        row: rowIndex,
        field: 'instruction',
        message: '第 7 欄以後不會加入，請確認資料欄位',
        severity: 'warning',
      })
    if (format === 'csv' && row.standard.includes(','))
      issues.push({
        row: rowIndex,
        field: 'standard',
        message: '標準內容含逗號，請確認不是欄位分隔造成的',
        severity: 'warning',
      })
    return row
  })
  return {
    rows,
    issues,
    columns,
    headers: detected.headers,
    headerSkips,
    headerDetected: detected.headerDetected,
    headerUncertain: detected.headerUncertain,
    unconfirmedColumns,
    ...(mappingError ? { parseError: mappingError } : {}),
    baselineColumns,
    format,
  }
}

/** 重複對應的訊息要指出是哪幾欄、選了哪個用途，使用者才知道改哪裡。 */
function duplicateMessage(columns: PasteColumn[]): string {
  const duplicated = [
    ...new Set(
      columns.filter(
        (key, index) =>
          key !== 'skip' &&
          key !== 'unconfirmed' &&
          columns.indexOf(key) !== index,
      ),
    ),
  ]
  const detail = duplicated.map((key) => {
    const where = columns.flatMap((column, index) =>
      column === key ? [index + 1] : [],
    )
    return `第 ${where.join('、')} 欄都選了${PASTE_COLUMN_LABELS[key]}`
  })
  return `欄位對應重複：${detail.join('；')}，請讓每個用途只對應一欄，其餘改成不匯入。`
}

/** 驗證完整表格，錯誤鍵以穩定列 ID 與欄位組成。 */
export function validatePointRows(rows: PointRow[]): Record<string, string> {
  const result: Record<string, string> = {}
  const filled = filledPointRows(rows)
  if (!filled.length) result['item:rows'] = '請至少填寫一個項次（名稱與判定）'
  if (filled.length > MAX_INSPECTION_POINTS) {
    result['item:rows'] = '最多可建立 200 個項次'
  }
  for (const row of filled) {
    if (!row.title.trim()) result[`${row.id}:title`] = '請輸入項次名稱'
    if (!row.judgment)
      result[`${row.id}:judgment`] = '請明確選擇無、文字或數值'
    if (
      row.judgment === 'numeric' &&
      !parseInspectionStandard(row.standard, row.unit)
    ) {
      result[`${row.id}:standard`] = numericStandardError(
        row.standard,
        row.unit,
      )
    }
    if (row.judgment === 'numeric' && !row.unit.trim()) {
      result[`${row.id}:unit`] = '數值判定請輸入單位'
    }
    if (row.judgment === 'text' && !row.standard.trim()) {
      result[`${row.id}:standard`] = '文字判定請輸入標準內容'
    }
    if (
      !/^\d+$/.test(row.photos) ||
      Number(row.photos) < 1 ||
      Number(row.photos) > 20
    ) {
      result[`${row.id}:photos`] = '照片至少請輸入 1 到 20 的整數'
    }
  }
  return result
}

/** 回傳有輸入任一業務欄位的列，排除真正空白尾列。 */
export function filledPointRows(rows: PointRow[]): PointRow[] {
  return rows.filter(
    (row) =>
      [row.title, row.judgment, row.standard, row.unit, row.instruction].some(
        (value) => value.trim(),
      ) ||
      row.photos !== '1' ||
      !!row.measurement ||
      !!row.optional ||
      ('fields' in row && Array.isArray(row.fields) && row.fields.length > 0),
  )
}

/** 建立指定穩定 ID 的空白列；呼叫端負責配置身分。 */
export function blankPointRow(id: string): PointRow {
  return empty(id)
}
