import { casefold as nameKey } from './casefold'
import type { ZoneCreate } from '../../sheets'

/** SHT-AC103：保留每列錯誤，整批正確才允許送出。 */
export interface PasteRow extends ZoneCreate {
  line: number
  errors: string[]
}

/** 專案內名稱與後端採同一個 Unicode casefold 規則。 */
export { casefold as nameKey } from './casefold'

/** 位置兩欄 TSV；不猜測名稱裡的樓層（SHT-R100）。 */
export function previewZones(text: string, existing: string[]): PasteRow[] {
  const lines = text.replaceAll('\r', '').split('\n')
  while (lines.at(-1)?.trim() === '') lines.pop()
  if (['位置名稱', '位置', '名稱'].includes(lines[0]?.split('\t')[0].trim()))
    lines.shift()
  const rows = lines.map((line, index) => {
    const cells = line.split('\t')
    const name = cells[0].trim()
    const floor = cells[1]?.trim() || null
    const errors: string[] = []
    if (!name || [...name].length > 128) errors.push('位置名稱須為 1～128 字')
    if (floor && [...floor].length > 32) errors.push('樓層最多 32 字')
    if (cells.length > 2) errors.push('只能貼上位置名稱、樓層兩欄')
    if (lines.length > 100) errors.push('一次最多 100 列')
    return { name, floor, line: index + 1, errors }
  })
  const taken = new Set([...existing, '跨區／整棟'].map(nameKey))
  for (const row of rows) {
    const key = nameKey(row.name)
    if (taken.has(key)) row.errors.push('與既有位置重名')
    if (rows.filter((other) => nameKey(other.name) === key).length > 1)
      row.errors.push('貼上內容重名')
  }
  return rows
}
