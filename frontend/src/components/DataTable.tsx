import { Fragment, type CSSProperties, type ReactNode } from 'react'
import './patterns.css'

/** 欄位標題同時用於表頭與手機列卡，避免兩種密度失去資料語意。 */
export interface DataColumn<T> {
  key: string
  label: string
  render: (row: T) => ReactNode
  /** 表頭與儲存格同為靠右（UDS-R33）。 */
  numeric?: boolean
  /** 欄寬等版面需要時，加在該欄的表頭與每個儲存格。 */
  className?: string
}

function cellClass<T>(column: DataColumn<T>): string | undefined {
  return (
    [column.numeric ? 'data-table-number' : '', column.className ?? '']
      .filter(Boolean)
      .join(' ') || undefined
  )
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
  renderDetail,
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
  /**
   * 回傳非空內容時，在該列正下方加一列跨全部欄的明細列；明細用整列
   * 寬度，不會被擠進某一欄（例如展開的改前改後對照）。
   */
  renderDetail?: (row: T) => ReactNode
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
              <th key={column.key} scope="col" className={cellClass(column)}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => {
            const detail = renderDetail?.(row)
            return (
              <Fragment key={rowKey(row)}>
                <tr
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
                      className={cellClass(column)}
                    >
                      <div className="data-table-value">
                        {column.render(row)}
                      </div>
                    </td>
                  ))}
                </tr>
                {detail ? (
                  <tr role="row" className="data-table-detail">
                    <td role="cell" colSpan={columns.length}>
                      {detail}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
