import { newIdempotencyKey } from '../../field/uploadQueue/idempotencyKey'
import { blankPointRow, type PointRow } from './batchRows'

/** 在表格UI建立列時配置穩定身分；解析核心不產生隨機識別。 */
export function createBlankPointRow(): PointRow {
  return blankPointRow(newIdempotencyKey())
}

/** 將解析結果加入既有表格前重新配置列身分，避免重複貼上造成 key 衝突。 */
export function assignFreshPointRowIds(rows: PointRow[]): PointRow[] {
  return rows.map((row) => ({ ...row, id: newIdempotencyKey() }))
}
