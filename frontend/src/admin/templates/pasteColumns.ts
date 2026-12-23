import type { PointCell, PointJudgment } from './batchRows'

/** 不匯入的欄位保留在對應畫面，讓使用者明確選擇。 */
export type PasteColumn = PointCell | 'skip'
/** 貼上時可覆寫欄位及缺少判定欄時的預設；不推斷數值標準。 */
export type PasteOptions = {
  columns?: PasteColumn[]
  defaultJudgment?: Exclude<PointJudgment, ''> | 'auto'
}

/** 畫面與解析器共用的目的欄位名稱。 */
export const PASTE_COLUMN_LABELS: Record<PasteColumn, string> = {
  title: '項次名稱',
  judgment: '判定',
  standard: '標準內容',
  unit: '單位',
  photos: '照片至少',
  instruction: '說明',
  skip: '不匯入',
}

const aliases: Record<PasteColumn, string[]> = {
  title: [
    '項次名稱',
    '名稱',
    'name',
    'title',
    '檢查項目',
    '查核項次',
    '檢驗項目',
    '項目名稱',
    '查核項目',
    '檢查內容',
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
  ],
  unit: ['單位', 'unit'],
  photos: ['照片至少', '至少照片數', '照片', 'photos', 'photo'],
  instruction: ['說明', 'instruction', 'note', '備註', '注意事項'],
  skip: ['項次', '序號', '編號', '檢查結果', '查核結果', '結果'],
}

/** 辨識常見標題，至少兩欄相符才略過第一列，避免吞掉一般資料。 */
export function detectPasteColumns(records: string[][]): {
  headers: string[]
  columns: PasteColumn[]
  headerSkips: number
} {
  const first = records[0] ?? []
  const matches = first.map((value) => {
    const normalized = value.trim().toLowerCase().replace(/\s/g, '')
    return (Object.keys(aliases) as PasteColumn[]).find((key) =>
      aliases[key].includes(normalized),
    )
  })
  const containsJudgmentValue = first.some((value) =>
    ['無', '文字', '數值', 'none', 'text', 'numeric'].includes(
      value.trim().toLowerCase(),
    ),
  )
  if (
    !containsJudgmentValue &&
    matches.filter((key) => key !== undefined).length >= 2
  ) {
    return {
      headers: first,
      columns: matches.map((key) => key ?? 'skip'),
      headerSkips: 1,
    }
  }
  const count = Math.max(0, ...records.map((row) => row.length))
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
      : ['title', 'judgment', 'standard', 'unit', 'photos', 'instruction']
  return {
    headers: Array.from({ length: count }, (_, index) => `第 ${index + 1} 欄`),
    columns: Array.from(
      { length: count },
      (_, index) => defaults[index] ?? 'skip',
    ),
    headerSkips: 0,
  }
}
