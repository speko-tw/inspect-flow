import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { EmptyState } from './EmptyState'
import './patterns.css'

/**
 * 手機列卡裡這一格放哪裡（成對清單，UDS-R33）：
 * - `title`：卡片標題；`meta`：標題下的副行；
 * - `tags`、`status`：同一排的標籤與狀態徽章（先標籤、後狀態，可多格並排）；
 * - `note`：一行說明（例：「下一步」）；`action`：卡片底部的動作；
 * - `hidden`：只在電腦表格出現。
 * 沒有任何欄位指定時，維持舊的「每格欄名加值」列卡。
 */
export type CardArea =
  'title' | 'meta' | 'tags' | 'status' | 'note' | 'action' | 'hidden'

/** 欄位標題同時用於表頭與手機列卡，避免兩種密度失去資料語意。 */
export interface DataColumn<T> {
  key: string
  label: string
  render: (row: T) => ReactNode
  /** 表頭與儲存格同為靠右（UDS-R33）。 */
  numeric?: boolean
  /** 欄寬等版面需要時，加在該欄的表頭與每個儲存格。 */
  className?: string
  /** 手機列卡的位置；見 `CardArea`。 */
  card?: CardArea
  /**
   * 短欄：依內容寬、不換行、不搶寬（徽章、標籤、一行的「下一步」這類）。
   * 剩下的寬度全給沒有 `fit` 的欄（通常是名稱欄，它可以換行與縮小）。
   */
  fit?: boolean
}

function cellClass<T>(column: DataColumn<T>): string | undefined {
  return (
    [
      column.numeric ? 'data-table-number' : '',
      column.fit ? 'data-table-fit' : '',
      column.className ?? '',
    ]
      .filter(Boolean)
      .join(' ') || undefined
  )
}

/**
 * 列內動作的容器：同一列的小鈕並排、間距 8，不在窄欄裡直排（UDS-R42 第 2 條）。
 * 手機列卡的動作區沿用同一個容器，每顆平分寬度。
 */
export function RowActions({ children }: { children: ReactNode }) {
  return <div className="data-table-actions">{children}</div>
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
  loading = false,
  emptyState,
  groupHeader,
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
  /** 載入中且還沒有資料時，以區塊內的「載入中…」取代表格（UDS-R37）。 */
  loading?: boolean
  /** 沒有資料時取代表格的空狀態（通常是 `EmptyState`）。 */
  emptyState?: ReactNode
  /**
   * 分組標題列：每列呼叫一次，回傳非空內容時就在這一列之前插入一列標題
   * （例：系統名稱加「15/25 完成」）。電腦是跨全部欄的標題列，手機是卡片
   * 之間的小標題。呼叫端依相鄰兩列比較決定何時換組。
   */
  groupHeader?: (row: T, index: number) => ReactNode
}) {
  if (rows.length === 0 && loading) {
    return <EmptyState kind="loading" subject={label} />
  }
  if (rows.length === 0 && emptyState) return <>{emptyState}</>
  const cardLayout = columns.some((column) => column.card)
  return (
    <div
      className={['data-table-container', className].filter(Boolean).join(' ')}
    >
      <table
        className="data-table"
        data-card-layout={cardLayout || undefined}
        aria-busy={loading || undefined}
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
                className={cellClass(column)}
                data-card-area={column.card}
                data-audit-single={column.fit || undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row, index) => {
            const detail = renderDetail?.(row)
            const heading = groupHeader?.(row, index)
            return (
              <Fragment key={rowKey(row)}>
                {heading ? (
                  <tr role="row" className="data-table-group">
                    <th scope="row" colSpan={columns.length}>
                      {heading}
                    </th>
                  </tr>
                ) : null}
                <tr
                  role="row"
                  className={rowClassName?.(row)}
                  style={rowStyle?.(row)}
                  ref={(element) => rowRef?.(row, element)}
                >
                  {columns.map((column) => {
                    const content = column.render(row)
                    return (
                      <td
                        key={column.key}
                        role="cell"
                        data-label={column.label}
                        data-card-area={column.card}
                        data-audit-single={column.fit || undefined}
                        data-empty={
                          content === null ||
                          content === undefined ||
                          content === false ||
                          content === ''
                            ? true
                            : undefined
                        }
                        className={cellClass(column)}
                      >
                        <div className="data-table-value">{content}</div>
                      </td>
                    )
                  })}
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

/**
 * 並排的徽章或標籤：間距 8、放不下就換行，不黏在一起（UDS-R42 第 2 條）。
 * 表格儲存格與列卡裡有兩個以上徽章時用它包起來。
 */
export function BadgeRow({ children }: { children: ReactNode }) {
  return <span className="badge-row">{children}</span>
}
