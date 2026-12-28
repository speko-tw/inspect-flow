import { Button } from '../../../components'
import type { SheetPoint } from '../../../sheets'
import { Notice } from '../../../ui/Notice'
import { formatSheetDate } from './sheetDate'
import type { CorrectionRow, SheetHistory } from './resultHistory'

const OUTCOME_LABELS = { PASS: '符合', FAIL: '不符合', NA: '不適用' } as const
const SEVERITY_LABELS = {
  SEVERE: '嚴重',
  MODERATE: '一般',
  MINOR: '輕微',
} as const

function shown(value: unknown): string {
  return value == null || value === '' ? '未填' : String(value)
}

/**
 * 一筆更正實際有變的欄位。自動缺失說明（SHT-R74）會隨備註同步，內容和備註
 * 那一行完全相同，不另外列，免得同一次更正看起來改了兩處。
 */
function changedKeys(row: CorrectionRow): string[] {
  const same = (key: string) =>
    JSON.stringify(row.before[key] ?? null) ===
    JSON.stringify(row.after[key] ?? null)
  return Object.keys(row.after).filter((key) => {
    if (same(key)) return false
    if (key.startsWith('deficiency:') && key.endsWith(':description'))
      return !(
        'comment' in row.after &&
        row.after[key] === row.after.comment &&
        row.before[key] === row.before.comment
      )
    return true
  })
}

/** 更正紀錄的欄位鍵轉成白話；實測值用該項目的欄位名稱。 */
function fieldLabel(key: string, point: SheetPoint): string {
  if (key === 'comment') return '備註'
  if (key === 'na_reason') return '不適用原因'
  // SHT-R74：更正不符合說明時，沒被人改過的自動缺失說明同步更新並一併記錄。
  if (key.startsWith('deficiency:') && key.endsWith(':description'))
    return '缺失說明（隨備註同步）'
  const id = key.replace(/^measurement:/, '')
  return (
    point.measurement_fields.find((field) => field.field_id === id)?.name ??
    '實測值'
  )
}

/** 這個檢查項目的更正歷程：改了什麼、原因、更正者與時間，最新在前。 */
export function PointCorrections({
  point,
  history,
}: {
  point: SheetPoint
  history: SheetHistory | null
}) {
  const rows: CorrectionRow[] = (history?.corrections ?? [])
    .filter((row) => row.target_id === point.point_id)
    .sort((a, b) => b.corrected_at.localeCompare(a.corrected_at))
  if (!history) return null
  if (!rows.length) return null
  return (
    <details className="sheet-corrections">
      <summary>更正紀錄（{rows.length}）</summary>
      <ol>
        {rows.map((row) => (
          <li key={row.id}>
            <time dateTime={row.corrected_at}>
              {formatSheetDate(row.corrected_at)}
            </time>{' '}
            {row.corrected_by.name_zh ?? '未提供姓名'}
            {row.is_original_inspector ? '（原檢查人）' : '（非原檢查人）'}
            {changedKeys(row).map((key) => (
              <span className="sheet-correction-change" key={key}>
                {fieldLabel(key, point)}：{shown(row.before[key])} →{' '}
                {shown(row.after[key])}
              </span>
            ))}
            <span className="sheet-correction-reason">
              原因：{row.reason?.trim() || '（舊紀錄，未記錄原因）'}
            </span>
          </li>
        ))}
      </ol>
    </details>
  )
}

/**
 * 作廢的舊結果（也負責顯示整份歷程讀取失敗，只出現一次）：重新查核或標準變更後被取代的結果，保留原因與當時的內容，
 * 不混進目前有效的結果表。
 */
export function VoidedResults({
  points,
  history,
  failed,
  onRetry,
}: {
  points: SheetPoint[]
  history: SheetHistory | null
  failed: boolean
  onRetry: () => void
}) {
  if (failed)
    return (
      <Notice variant="error" autoReveal={false}>
        目前無法讀取更正紀錄與作廢的舊結果。
        <Button variant="secondary" onClick={onRetry}>
          重新載入
        </Button>
      </Notice>
    )
  const rows = history?.voided ?? []
  if (!rows.length) return null
  const byPoint = new Map(points.map((p) => [p.point_id, p]))
  return (
    <details className="sheet-voided">
      <summary>作廢的舊結果（{rows.length}）</summary>
      <ol>
        {rows.map((row) => {
          const point = byPoint.get(row.point_id)
          return (
            <li key={`${row.point_id}:${row.revision}:${row.voided_at}`}>
              <strong>
                {point ? `${point.sequence}. ${point.title}` : '檢查項目'}
              </strong>
              ：{OUTCOME_LABELS[row.outcome]}
              {row.outcome === 'FAIL' && row.severity
                ? `・${SEVERITY_LABELS[row.severity]}`
                : ''}
              {row.measurements.map((m) => (
                <span className="sheet-correction-change" key={m.field_id}>
                  {point?.measurement_fields.find(
                    (f) => f.field_id === m.field_id,
                  )?.name ?? '實測值'}
                  ：{m.value}
                  {m.unit ?? ''}
                </span>
              ))}
              {row.comment && (
                <span className="sheet-correction-change">
                  備註：{row.comment}
                </span>
              )}
              <span className="sheet-correction-reason">
                作廢於 {formatSheetDate(row.voided_at)}；原因：
                {row.void_reason?.trim() || '未記錄'}
              </span>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
