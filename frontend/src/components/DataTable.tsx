import type { CSSProperties, ReactNode } from 'react'
import './patterns.css'

/** 欄位標題同時用於表頭與手機列卡，避免兩種密度失去資料語意。 */
export interface DataColumn<T> {
  key: string
  label: string
  render: (row: T) => ReactNode
  /** 表頭與儲存格同為靠右（UDS-R33）。 */
  numeric?: boolean
}

/** UDS-R33：同一份資料保留表格語意，窄螢幕以 CSS 轉成有欄名的列卡。
 * @remarks 不接管搜尋、排序或 cursor；這些仍由呼叫端及後端契約決定。
 */
export function DataTable<T>({
  label,
  describedBy,
  rows,
  columns,
  rowKey,
  rowClassName,
  rowStyle,
  rowRef,
  className,
}: {
  label: string
  /** 表格進入時一併播報口徑說明，手機與桌機沿用同一描述。 */
  describedBy?: string
  className?: string
  rows: readonly T[]
  columns: readonly DataColumn<T>[]
  rowKey: (row: T) => string
  rowClassName?: (row: T) => string
  rowStyle?: (row: T) => CSSProperties | undefined
  rowRef?: (row: T, element: HTMLTableRowElement | null) => void
}) {
  return (
    <div
      className={['data-table-container', className].filter(Boolean).join(' ')}
    >
      <table
        className="data-table"
        aria-label={label}
        aria-describedby={describedBy}
        role="table"
      >
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.numeric ? 'data-table-number' : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              role="row"
              className={rowClassName?.(row)}
              style={rowStyle?.(row)}
              ref={(element) => rowRef?.(row, element)}
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  role="cell"
                  data-label={column.label}
                  className={column.numeric ? 'data-table-number' : undefined}
                >
                  <div className="data-table-value">{column.render(row)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
