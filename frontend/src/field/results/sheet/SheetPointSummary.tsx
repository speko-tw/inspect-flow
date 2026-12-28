import { Badge } from '../../../components/Badge'
import type { SheetPoint } from '../../../sheets'
import { keepTogether } from '../../../components/NoBreak'
import { resultBadgeText, severityLabel } from '../resultCopy'

/** 清單與完成前檢視共用已填內容，避免只剩狀態而看不到實測與說明。 */
export function SheetPointSummary({ point }: { point: SheetPoint }) {
  const value = point.draft ?? point.result
  const outcome = value?.outcome ? resultBadgeText(value.outcome) : '尚未判定'
  const draftNeeds =
    point.draft && value?.outcome === 'FAIL'
      ? [!value.severity && '嚴重度', !value.comment?.trim() && '不符合說明']
          .filter(Boolean)
          .join('、')
      : ''
  const measurements = value?.measurements
    .map((measurement) => {
      const field = point.measurement_fields.find(
        (item) => item.field_id === measurement.field_id,
      )
      return (
        `${field?.name ?? '實測值'}：${measurement.value}` +
        `${field?.unit ? ` ${field.unit}` : ''}`
      )
    })
    .join('、')
  return (
    <div className="sheet-point-summary meta-data">
      <p>
        <span className="sheet-outcome" data-outcome={value?.outcome}>
          <Badge
            variant={
              value?.outcome === 'PASS'
                ? 'success'
                : value?.outcome === 'FAIL'
                  ? 'danger'
                  : 'neutral'
            }
          >
            {outcome}
          </Badge>
          {value?.severity ? ` · ${severityLabel(value.severity)}` : ''}
          {value?.outcome === 'NA' && value.na_kind
            ? `（${value.na_kind === 'NONE' ? '無此項目' : '應查但無法量測'}）`
            : ''}
        </span>
        {point.draft && (
          <span className="sheet-draft-state">
            草稿已暫存，{draftNeeds ? `還要補：${draftNeeds}` : '還沒確認'}
          </span>
        )}
        {value?.outcome &&
          value.outcome !== 'NA' &&
          point.photo_count < Math.max(1, point.min_photos) && (
            <span className="sheet-photo-count">
              照片 {point.photo_count}／{Math.max(1, point.min_photos)} 張
            </span>
          )}
      </p>
      {measurements && <p>{keepTogether(measurements)}</p>}
      {value?.comment && (
        <p>
          {value.outcome === 'FAIL' ? '不符合說明' : '備註'}：{value.comment}
        </p>
      )}
      {value?.na_reason && <p>不適用原因：{value.na_reason}</p>}
    </div>
  )
}
