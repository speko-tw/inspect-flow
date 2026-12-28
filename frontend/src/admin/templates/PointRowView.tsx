import {
  memo,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react'

import { RequiredMark } from '../../ui/Form'
import {
  filledPointRows,
  formatPointRowStandard,
  type PointCell,
  type PointRow,
} from './batchRows'

/** 表格欄位順序與欄名；表頭、卡片標籤與錯誤摘要共用。 */
export const POINT_COLUMNS: Array<{ key: PointCell; label: string }> = [
  { key: 'title', label: '檢查項目名稱' },
  { key: 'judgment', label: '判定' },
  { key: 'standard', label: '標準內容' },
  { key: 'unit', label: '單位' },
  { key: 'photos', label: '至少照片數' },
  { key: 'instruction', label: '說明' },
]

/** 該列目前顯示的欄位錯誤。 */
export type RowErrors = Partial<Record<PointCell, string>>

type FieldKeyEvent = KeyboardEvent<
  HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
>

/** 列元件呼叫的操作；由表格以穩定參照提供，列才能被 memo 略過重繪。 */
export type RowActions = {
  update: (id: string, field: PointCell, value: string) => void
  enter: (event: FieldKeyEvent, id: string, field: PointCell) => void
  compositionStart: () => void
  compositionEnd: () => void
  copy: (id: string) => void
  remove: (id: string) => void
}

type PointRowViewProps = {
  row: PointRow
  sheetFormat?: boolean
  /** 在目前可見列清單中的位置，用於「第 N 項」。 */
  index: number
  /** 表格模式的空白尾列。 */
  tail: boolean
  card: boolean
  /** 已達上限時，尚未填寫的列不能再開始輸入。 */
  blocked: boolean
  /** 已達上限：複製會超過 200 檢查項目，因此停用並以說明關聯。 */
  atLimit: boolean
  limitHintId: string
  rowErrors: RowErrors
  actions: RowActions
  onBlurValidate: (row: PointRow) => void
}

/** 穩定列 ID 與欄位組成的控制項 ID，供標籤與錯誤聚焦共用。 */
export const controlId = (rowId: string, field: PointCell) =>
  `point-${rowId}-${field}`
const errorId = (rowId: string, field: PointCell) =>
  `point-error-${rowId}-${field}`

const REQUIRED_FIELDS: PointCell[] = ['title', 'judgment']

function sameRowErrors(left: RowErrors, right: RowErrors): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every(
    (key) => left[key as PointCell] === right[key as PointCell],
  )
}

function PointRowViewBase({
  row,
  sheetFormat = false,
  index,
  tail,
  card,
  blocked,
  atLimit,
  limitHintId,
  rowErrors,
  actions,
  onBlurValidate,
}: PointRowViewProps) {
  const accessibleRow = tail
    ? sheetFormat
      ? '新檢查項目'
      : '新檢查項目'
    : `第 ${index + 1} 項`
  const fields = POINT_COLUMNS.map((column) => {
    const label =
      sheetFormat && column.key === 'title' ? '檢查項目' : column.label
    const key = column.key
    const error = rowErrors[key]
    const common = {
      id: controlId(row.id, key),
      'aria-label': `${label} ${accessibleRow}`,
      'aria-invalid': Boolean(error),
      'aria-required': REQUIRED_FIELDS.includes(key) || undefined,
      'aria-describedby':
        [
          error ? errorId(row.id, key) : '',
          blocked ? limitHintId : '',
          card && key === 'standard' && row.judgment === 'numeric'
            ? `${controlId(row.id, key)}-example`
            : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
      'data-point-row': row.id,
      'data-point-field': key,
      disabled: blocked,
      onCompositionEnd: actions.compositionEnd,
      onCompositionStart: actions.compositionStart,
      onKeyDown: (event: FieldKeyEvent) => actions.enter(event, row.id, key),
    }
    const control =
      key === 'judgment' ? (
        <select
          {...common}
          onChange={(event) => actions.update(row.id, key, event.target.value)}
          value={sheetFormat ? row.judgment || 'none' : row.judgment}
        >
          <option value="">請選擇</option>
          <option value="none">無</option>
          <option value="text">文字</option>
          <option value="numeric">數值</option>
        </select>
      ) : key === 'instruction' ? (
        <textarea
          {...common}
          onChange={(event) => actions.update(row.id, key, event.target.value)}
          rows={1}
          value={row.instruction}
        />
      ) : (
        <input
          {...common}
          inputMode={key === 'photos' ? 'numeric' : undefined}
          max={key === 'photos' ? 20 : undefined}
          min={key === 'photos' ? 1 : undefined}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            actions.update(row.id, key, event.target.value)
          }
          placeholder={
            key === 'standard'
              ? row.judgment === 'numeric'
                ? '≥ 0.5、5～10、10 ± 0.5'
                : row.judgment === 'text'
                  ? '輸入文字條件'
                  : '—'
              : key === 'title' && tail && !blocked
                ? sheetFormat
                  ? '輸入檢查項目，自動新增下一列'
                  : '輸入檢查項目名稱，自動新增下一列'
                : undefined
          }
          type={key === 'photos' ? 'number' : 'text'}
          value={row[key]}
        />
      )
    const formattedStandard = formatPointRowStandard(row)
    const preview =
      key === 'standard' &&
      row.judgment === 'numeric' &&
      row.standard &&
      formattedStandard !== '數值格式需修正' ? (
        <small className="point-grid__standard-preview">
          {formattedStandard}
        </small>
      ) : null
    return {
      column,
      content: (
        <>
          {control}
          {card && key === 'standard' && row.judgment === 'numeric' && (
            <small id={`${controlId(row.id, key)}-example`}>
              例：≥ 0.5、5～10、10 ± 0.5
            </small>
          )}
          {preview}
          {error && (
            <small
              className="point-grid__cell-error"
              id={errorId(row.id, key)}
            >
              {error}
            </small>
          )}
        </>
      ),
    }
  })
  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    if (tail && filledPointRows([row]).length === 0) return
    const next = event.relatedTarget
    if (!next || !event.currentTarget.contains(next as Node)) {
      onBlurValidate(row)
    }
  }
  const actionButtons = !tail && (
    <div className="point-grid__row-buttons">
      <button
        type="button"
        aria-describedby={atLimit ? limitHintId : undefined}
        aria-label={`複製第 ${index + 1} ${card ? '項' : '列'}`}
        disabled={atLimit}
        onClick={() => actions.copy(row.id)}
      >
        複製
      </button>
      <button
        type="button"
        aria-label={`移除第 ${index + 1} ${card ? '項' : '列'}`}
        onClick={() => actions.remove(row.id)}
      >
        移除
      </button>
    </div>
  )

  if (card) {
    return (
      <article
        className={`point-grid__card${tail ? ' is-tail' : ''}`}
        onBlur={handleBlur}
      >
        <header>{tail ? '＋ 新檢查項目' : `第 ${index + 1} 項`}</header>
        <div className="point-grid__card-fields">
          {fields
            .filter(({ column }) => {
              if (
                column.key === 'standard' &&
                row.judgment === 'none' &&
                !row.standard &&
                !rowErrors.standard
              ) {
                return false
              }
              if (
                column.key === 'unit' &&
                row.judgment !== 'numeric' &&
                !row.unit &&
                !rowErrors.unit
              ) {
                return false
              }
              return true
            })
            .map(({ column, content }) => (
              <div
                className={`point-grid__field field-${column.key}`}
                key={column.key}
              >
                <label htmlFor={controlId(row.id, column.key)}>
                  {sheetFormat && column.key === 'title'
                    ? '檢查項目'
                    : column.label}
                  {REQUIRED_FIELDS.includes(column.key) && (
                    <>
                      {' '}
                      <RequiredMark />
                    </>
                  )}
                </label>
                {content}
              </div>
            ))}
        </div>
        {actionButtons && (
          <div className="point-grid__row-actions">{actionButtons}</div>
        )}
      </article>
    )
  }
  return (
    <tr className={tail ? 'is-tail' : undefined} onBlur={handleBlur}>
      <th scope="row">{tail ? '+' : index + 1}</th>
      {fields.map(({ column, content }) => (
        <td data-label={column.label} key={column.key}>
          {content}
        </td>
      ))}
      <td className="point-grid__row-actions">{actionButtons}</td>
    </tr>
  )
}

/**
 * 單列表格或卡片。只在該列資料、錯誤或模式改變時重繪，避免 200 列
 * 每個按鍵都整表重繪。
 */
export const PointRowView = memo(
  PointRowViewBase,
  (previous, next) =>
    previous.row === next.row &&
    previous.sheetFormat === next.sheetFormat &&
    previous.index === next.index &&
    previous.tail === next.tail &&
    previous.card === next.card &&
    previous.blocked === next.blocked &&
    previous.atLimit === next.atLimit &&
    previous.limitHintId === next.limitHintId &&
    previous.actions === next.actions &&
    previous.onBlurValidate === next.onBlurValidate &&
    sameRowErrors(previous.rowErrors, next.rowErrors),
)
