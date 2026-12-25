import { Notice } from '../../ui/Notice'
import type { FieldInspectionResult } from '../api'
import { resultLabel, severityLabel } from './resultCopy'
import type { Point } from './resultTypes'

/** 版本衝突時，列出伺服器上目前已儲存的內容供使用者比對。 */
export function ConflictNotice({
  conflictResult,
  current,
}: {
  conflictResult: FieldInspectionResult
  current: Point
}) {
  return (
    <Notice variant="info" autoReveal={false}>
      <strong>目前已儲存的內容</strong>
      <p>判定：{resultLabel(conflictResult.outcome)}</p>
      {conflictResult.severity && (
        <p>嚴重度：{severityLabel(conflictResult.severity)}</p>
      )}
      {conflictResult.comment && <p>註解：{conflictResult.comment}</p>}
      {conflictResult.na_reason && (
        <p>不適用原因：{conflictResult.na_reason}</p>
      )}
      {conflictResult.measurements.map((measurement) => {
        const field = current.fields.find(
          (row) => row.id === measurement.field_id,
        )
        return (
          <p key={measurement.field_id}>
            {field?.name ?? '實測值'}：{measurement.value}
            {measurement.unit ? ` ${measurement.unit}` : ''}
          </p>
        )
      })}
    </Notice>
  )
}
