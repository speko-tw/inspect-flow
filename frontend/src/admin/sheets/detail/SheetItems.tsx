import type { ReactNode } from 'react'

import { DataTable, keepTogether, type DataColumn } from '../../../components'
import type { SheetPoint } from '../../../sheets'
import {
  formatInspectionStandard,
  NUMERIC_CONDITIONS,
  type NumericCondition,
} from '../../../ui/inspectionStandard'
import { formatSheetDate } from './sheetDate'

/** 標準沿用共用格式；本頁未設定時用破折號，避免佔滿表格。 */
function standard(point: SheetPoint): string {
  const text = formatInspectionStandard({
    text_standard: point.text_standard,
    numeric_standard:
      point.numeric_standard &&
      NUMERIC_CONDITIONS.includes(point.numeric_standard.condition)
        ? {
            ...point.numeric_standard,
            condition: point.numeric_standard.condition as NumericCondition,
            range_form:
              point.numeric_standard.range_form === 'interval'
                ? 'interval'
                : 'tolerance',
          }
        : null,
    measurement_fields: point.measurement_fields.map((field) => ({
      id: field.field_id,
      unit: field.unit,
    })),
  })
  return text === '標準未設定' ? '—' : text
}

/** `extras` 是每個項目結果欄下方的額外操作（更正、更正紀錄）。 */
function makeColumns(
  extras?: (point: SheetPoint) => ReactNode,
): DataColumn<SheetPoint>[] {
  return [
    {
      key: 'sequence',
      label: '#',
      fit: true,
      numeric: true,
      render: (p) => p.sequence,
    },
    {
      key: 'title',
      label: '檢查項目',
      render: (p) => (
        <>
          {/* 手機列卡沒有 # 欄，序號併進標題，與示範頁一致。 */}
          <span className="sheet-item-seq" aria-hidden="true">
            {p.sequence}.{' '}
          </span>
          <strong>{p.title}</strong>
          {p.instruction && (
            <span className="sheet-item-instruction text-note">
              {p.instruction}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'standard',
      label: '標準',
      render: (p) => {
        const text = standard(p)
        // 沒有標準時，手機列卡不顯示「標準 —」；電腦表格仍留一格破折號對齊。
        return text === '—' ? (
          <span className="sheet-empty-dash">—</span>
        ) : (
          keepTogether(text)
        )
      },
    },
    {
      key: 'result',
      label: '結果',
      render: (p) => (
        <>
          {p.result?.measurements.map((measurement) => {
            const field = p.measurement_fields.find(
              (candidate) => candidate.field_id === measurement.field_id,
            )
            const unit = measurement.unit ?? field?.unit
            const value =
              field?.field_type === 'datetime'
                ? formatSheetDate(measurement.value)
                : measurement.value
            return (
              <div className="sheet-measurement" key={measurement.field_id}>
                <span>實測・{field?.name ?? '實測值'}</span>{' '}
                <span>
                  {keepTogether(`${value}${unit ? ' ' + unit : ''}`)}
                </span>
              </div>
            )
          })}
          <div className="sheet-outcome-row">
            <strong
              className={
                !p.needs_refill && p.result?.outcome === 'PASS'
                  ? 'sheet-outcome-pass'
                  : !p.needs_refill && p.result?.outcome === 'FAIL'
                    ? 'sheet-outcome-fail'
                    : undefined
              }
            >
              {p.needs_refill
                ? '待重填'
                : p.result?.outcome === 'PASS'
                  ? '✓ 符合'
                  : p.result?.outcome === 'FAIL'
                    ? '✕ 不符合'
                    : p.result?.outcome === 'NA'
                      ? '不適用'
                      : '未填'}
            </strong>
            {p.result?.outcome === 'FAIL' && p.result.severity && (
              <span>
                ・
                {p.result.severity === 'SEVERE'
                  ? '嚴重'
                  : p.result.severity === 'MINOR'
                    ? '輕微'
                    : '一般'}
              </span>
            )}
          </div>
          {p.result?.outcome === 'NA' && (
            <p className="sheet-item-note">
              {p.result.na_kind === 'NONE' ? '無此項目' : '應查但無法量測'}
              {p.result.na_reason && `：${p.result.na_reason}`}
            </p>
          )}
          {p.draft && (
            <p className="sheet-item-note">有暫存內容，還沒填齊。</p>
          )}
          {extras?.(p)}
        </>
      ),
    },
    {
      key: 'photos',
      label: '照片張數',
      fit: true,
      render: (p) => (
        <>
          {keepTogether(`${p.photo_count} 張`)}
          <span className="text-note">
            {' '}
            ／至少 {keepTogether(`${p.min_photos} 張`)}
          </span>
        </>
      ),
    },
    {
      key: 'comment',
      label: '備註',
      render: (p) =>
        p.result?.comment || <span className="sheet-empty-dash">—</span>,
    },
  ]
}

/** 同份表格在桌機並列六欄，手機以共用 DataTable 轉成有欄名的列卡。 */
export default function SheetItems({
  points,
  pointExtras,
  pointDetail,
}: {
  points: SheetPoint[]
  pointExtras?: (point: SheetPoint) => ReactNode
  /** 項目下方整列寬的明細（例如更正紀錄）；回傳空內容就不加列。 */
  pointDetail?: (point: SheetPoint) => ReactNode
}) {
  const columns = makeColumns(pointExtras)
  return (
    <>
      <h2>檢查項目</h2>
      <DataTable
        label="檢查項目"
        className="sheet-items"
        columns={columns}
        rows={points}
        rowKey={(p) => p.point_id}
        renderDetail={pointDetail}
      />
    </>
  )
}
