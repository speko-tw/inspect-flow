import type { PointCell, PointJudgment } from './batchRows'

/** 不匯入的欄位保留在對應畫面，讓使用者明確選擇。 */
export type PasteColumn = PointCell | 'skip' | 'unconfirmed'
/** 貼上時可覆寫欄位及缺少判定欄時的預設；不推斷數值標準。 */
export type PasteOptions = {
  sheetFormat?: boolean
  firstRowIsHeader?: boolean
  columns?: PasteColumn[]
  defaultJudgment?: Exclude<PointJudgment, ''> | 'auto'
}

/** 畫面與解析器共用的目的欄位名稱。 */
export const PASTE_COLUMN_LABELS: Record<PasteColumn, string> = {
  title: '檢查項目名稱',
  judgment: '判定',
  standard: '標準內容',
  unit: '單位',
  photos: '照片至少',
  instruction: '說明',
  measurement: '實測欄',
  optional: '選填',
  skip: '不匯入',
  unconfirmed: '請確認',
}

const aliases: Record<PasteColumn, string[]> = {
  title: [
    '項次名稱', // old-terms-ok: 保留舊貼上表頭相容，非介面用語。
    '檢查項目名稱',
    '名稱',
    'name',
    'title',
    '檢查項目',
    '查核項次', // old-terms-ok: 保留舊貼上表頭相容，非介面用語。
    '檢驗項目',
    '項目名稱',
    '查核項目', // old-terms-ok: 保留舊貼上表頭相容，非介面用語。
    '檢查內容',
    '項目',
  ],
  judgment: ['判定', 'judgment', 'type', '判定類型'],
  standard: [
    '標準內容',
    '標準',
    'standard',
    '檢查標準',
    '查核標準',
    '檢驗標準',
    '合格標準',
    '允收標準',
    '檢查基準',
  ],
  unit: ['單位', 'unit'],
  photos: ['照片至少', '至少照片數', '照片', 'photos', 'photo'],
  instruction: ['說明', 'instruction', 'note', '備註', '注意事項', '檢查方法'],
  measurement: ['實測欄', '記錄方式'],
  optional: ['選填'],
  unconfirmed: [],
  skip: [
    '項次', // old-terms-ok: 保留舊貼上表頭相容，非介面用語。
    'no.',
    'no',
    '序號',
    '編號',
    '檢查結果',
    '查核結果',
    '結果',
  ],
}

/**
 * 太籠統、容易與其他欄撞用途的別名：只在沒有其他欄對到同一用途時
 * 才自動對應，有衝突就改請使用者確認（整欄空白則直接不匯入）。
 */
const weakAliases = new Set(['項目', '檢查內容', '檢查方法'])

type HeaderMatch = { key: PasteColumn; weak: boolean }

/** 正規化全半形及補充括號，不把標題中的說明當成不同欄位。 */
function headerMatches(
  row: string[],
  sheetFormat = false,
): Array<HeaderMatch | undefined> {
  if (
    row.some((value) =>
      ['無', '文字', '數值', 'none', 'text', 'numeric'].includes(
        value.trim().toLowerCase(),
      ),
    )
  )
    return row.map(() => undefined)
  return row.map((value) => {
    const normalized = value
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .replace(/\s/g, '')
    const key = (Object.keys(aliases) as PasteColumn[]).find(
      (candidate) =>
        (sheetFormat || !['measurement', 'optional'].includes(candidate)) &&
        aliases[candidate].includes(normalized),
    )
    return key && { key, weak: weakAliases.has(normalized) }
  })
}

/** 套用弱別名規則：有衝突的弱別名欄改為待確認，整欄空白則不匯入。 */
function resolveMatches(
  matches: Array<HeaderMatch | undefined>,
  dataRows: string[][],
): Array<PasteColumn | undefined> {
  return matches.map((match, index) => {
    if (!match) return undefined
    const sameUse = matches.filter((other) => other?.key === match.key)
    if (!match.weak || sameUse.length === 1) return match.key
    return dataRows.every((row) => !row[index]?.trim())
      ? 'skip'
      : 'unconfirmed'
  })
}

/** 先略過表名，再判斷表頭；單欄相符保留確認提示，未知欄不默默捨棄。 */
export function detectPasteColumns(
  records: string[][],
  sheetFormat = false,
): {
  headers: string[]
  columns: PasteColumn[]
  headerSkips: number
  leadingSkips: number
  headerDetected: boolean
  headerUncertain: boolean
} {
  const count = Math.max(0, ...records.map((row) => row.length))
  let leadingSkips = 0
  while (
    leadingSkips + 1 < records.length &&
    records[leadingSkips].filter((value) => value.trim()).length === 1 &&
    !headerMatches(records[leadingSkips], sheetFormat).some(Boolean) &&
    headerMatches(records[leadingSkips + 1], sheetFormat).some(Boolean)
  ) {
    leadingSkips++
  }
  const first = records[leadingSkips] ?? []
  const rawMatches = headerMatches(first, sheetFormat)
  const matched = rawMatches.filter(Boolean).length
  const matches = resolveMatches(rawMatches, records.slice(leadingSkips + 1))
  if (matched > 0) {
    return {
      headers: Array.from(
        { length: count },
        (_, i) => first[i] || `第 ${i + 1} 欄`,
      ),
      columns: Array.from(
        { length: count },
        (_, i) => matches[i] ?? 'unconfirmed',
      ),
      headerSkips: leadingSkips + (matched >= 2 ? 1 : 0),
      leadingSkips,
      headerDetected: matched >= 2,
      headerUncertain: matched === 1,
    }
  }
  // 兩欄的舊「名稱、判定」仍沿用；其餘兩欄視為名稱、標準。
  const hasJudgment = records.some((row) =>
    [
      '無',
      '文字',
      '數值',
      'none',
      'text',
      'textual',
      'numeric',
      'number',
    ].includes(row[1]?.trim().toLowerCase()),
  )
  const defaults: PasteColumn[] =
    count === 2 && !hasJudgment
      ? ['title', 'standard']
      : [
          'title',
          'judgment',
          'standard',
          'unit',
          'photos',
          'instruction',
          ...(sheetFormat ? (['measurement', 'optional'] as const) : []),
        ]
  return {
    headers: Array.from({ length: count }, (_, index) => `第 ${index + 1} 欄`),
    columns: Array.from(
      { length: count },
      (_, index) => defaults[index] ?? 'unconfirmed',
    ),
    headerSkips: 0,
    leadingSkips: 0,
    headerDetected: false,
    headerUncertain: false,
  }
}
