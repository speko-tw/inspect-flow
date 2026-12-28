import type { CSSProperties } from 'react'
import { Link } from 'react-router'

import { EmptyState } from './EmptyState'
import { NoBreak } from './NoBreak'
import styles from './shell.module.css'

/** 一格：這個系統在這種類型的查驗單進度。 */
export interface MatrixCell {
  done: number
  total: number
  /** 有缺失的張數；0 或不給就不顯示紅字。 */
  defects?: number
  /** 尚未完成的草稿張數。 */
  draft?: number | null
}

export interface MatrixRow {
  key: string
  label: string
  cells: Readonly<Record<string, MatrixCell | undefined>>
}

function add(a: MatrixCell, b: MatrixCell | undefined): MatrixCell {
  if (!b) return a
  return {
    done: a.done + b.done,
    total: a.total + b.total,
    defects: (a.defects ?? 0) + (b.defects ?? 0),
    ...(a.draft != null || b.draft != null
      ? { draft: (a.draft ?? 0) + (b.draft ?? 0) }
      : {}),
  }
}

/** 把多格加總；沒有任何一格時回 undefined，畫面顯示「—」。 */
export function sumCells(
  cells: readonly (MatrixCell | undefined)[],
): MatrixCell | undefined {
  const present = cells.filter((cell): cell is MatrixCell => Boolean(cell))
  if (present.length === 0) return undefined
  return present.reduce(add, { done: 0, total: 0, defects: 0 })
}

function describe(cell: MatrixCell): string {
  const defects = cell.defects ? `，缺失 ${cell.defects} 張` : ''
  const done = cell.total > 0 ? `${cell.total} 張裡完成 ${cell.done} 張` : ''
  const draft = cell.draft ? `，草稿 ${cell.draft} 張` : ''
  return `${done}${defects}${draft}`.replace(/^，/, '')
}

/** 一格的內容：「n/m」與有缺失時的紅字。 */
function Fraction({ cell }: { cell: MatrixCell }) {
  return (
    <>
      {cell.total > 0 && (
        <span className={styles.matrixLine}>
          <span className={styles.matrixFraction}>
            <NoBreak>
              {cell.done}/{cell.total}
            </NoBreak>
          </span>
        </span>
      )}
      {cell.defects || cell.draft ? (
        <span
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 'var(--space-1)',
            flexWrap: 'nowrap',
          }}
        >
          {cell.defects ? (
            <span className={styles.matrixDefects}>
              <NoBreak>缺失 {cell.defects}</NoBreak>
            </span>
          ) : null}
          {cell.draft ? (
            <small
              style={{
                color: 'var(--color-text-secondary)',
                fontSize: 'var(--font-size-micro)',
                whiteSpace: 'nowrap',
              }}
            >
              草稿 {cell.draft}
            </small>
          ) : null}
        </span>
      ) : null}
    </>
  )
}

/**
 * 系統 × 類型進度表（SHT-R84）。
 *
 * 格子寫法「6/8」＝8 張裡完成 6 張，紅字是有缺失的張數；每格可點進清單。
 * 電腦是真正的表格；40rem 以下每個系統轉成一張列卡（列出各類型的格子），
 * 不橫向捲動（UDS-R33、UDS-R42 第 6 條）。合計列與合計欄由元件加總。
 */
export function ProgressMatrix({
  label,
  columns,
  rows,
  cellTo,
  totalLabel = '合計',
  systemLabel = '系統',
  emptyTitle,
  loading = false,
}: {
  /** 表格的可及名稱。 */
  label: string
  columns: readonly { key: string; label: string }[]
  rows: readonly MatrixRow[]
  /** 回傳格子要去的路由；不給就是不可點。 */
  cellTo?: (row: MatrixRow, column: { key: string; label: string }) => string
  totalLabel?: string
  systemLabel?: string
  emptyTitle?: string
  loading?: boolean
}) {
  if (loading) {
    return <EmptyState kind="loading" subject={label} />
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        kind="empty"
        subject={emptyTitle ?? '查驗單'}
        description="開了查驗單之後，這裡會依系統與類型列出進度。"
      />
    )
  }
  const columnTotals = columns.map((column) =>
    sumCells(rows.map((row) => row.cells[column.key])),
  )
  const grand = sumCells(
    rows.flatMap((row) => columns.map((column) => row.cells[column.key])),
  )

  return (
    <div className={styles.matrixWrap}>
      <table
        className={styles.matrix}
        aria-label={label}
        style={
          { '--matrix-cols': Math.max(columns.length, 2) } as CSSProperties
        }
      >
        <thead>
          <tr>
            <th scope="col" className={styles.matrixSystemHead}>
              {systemLabel}
            </th>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.label}
              </th>
            ))}
            <th scope="col" className={styles.matrixTotalHead}>
              {totalLabel}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const total = sumCells(columns.map((c) => row.cells[c.key]))
            return (
              <tr key={row.key}>
                <th scope="row" className={styles.matrixSystem}>
                  {row.label}
                </th>
                {columns.map((column) => {
                  const cell = row.cells[column.key]
                  const to = cell ? cellTo?.(row, column) : undefined
                  const complete =
                    cell !== undefined &&
                    cell.total > 0 &&
                    cell.done === cell.total &&
                    !cell.defects &&
                    !(cell.draft ?? 0)
                  const className = [
                    styles.matrixChip,
                    complete ? styles.matrixChipDone : '',
                  ]
                    .filter(Boolean)
                    .join(' ')
                  return (
                    <td key={column.key} data-label={column.label}>
                      {!cell ? (
                        <span
                          className={styles.matrixEmpty}
                          role="img"
                          aria-label={`${row.label}沒有${column.label}查驗單`}
                        >
                          —
                        </span>
                      ) : to ? (
                        <Link
                          to={to}
                          className={className}
                          aria-label={`${row.label} ${column.label}：${describe(cell)}`}
                        >
                          <Fraction cell={cell} />
                        </Link>
                      ) : (
                        <span className={className}>
                          <Fraction cell={cell} />
                        </span>
                      )}
                    </td>
                  )
                })}
                <td className={styles.matrixTotal} data-label={totalLabel}>
                  {total ? <Fraction cell={total} /> : '—'}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={styles.matrixSystem}>
              {totalLabel}
            </th>
            {columns.map((column, index) => (
              <td
                key={column.key}
                className={styles.matrixSub}
                data-label={column.label}
              >
                {columnTotals[index] ? (
                  <Fraction cell={columnTotals[index]} />
                ) : (
                  '—'
                )}
              </td>
            ))}
            <td className={styles.matrixTotal} data-label={totalLabel}>
              {grand ? <Fraction cell={grand} /> : '—'}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
