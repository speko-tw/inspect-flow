import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import {
  filledPointRows,
  looksLikeTablePaste,
  MAX_INSPECTION_POINTS,
  type ParsedBatch,
  type PointCell,
  type PointRow,
} from './batchRows'
import { PastePreviewDialog } from './PastePreviewDialog'
import { Notice } from '../../ui/Notice'
import {
  assignFreshPointRowIds,
  createBlankPointRow,
} from './pointRowIdentity'
import {
  POINT_COLUMNS,
  PointRowView,
  type RowActions,
  type RowErrors,
} from './PointRowView'
import './PointGrid.css'

type PointGridProps = {
  rows: PointRow[]
  errors: Record<string, string>
  onRowsChange: (rows: PointRow[]) => void
  onBlurValidate: (row: PointRow) => void
  onFocusError: (rowId: string, field: PointCell) => void
}

type GridMode = 'table' | 'strip'

const GRID_MODE_KEY = 'inspect-flow:project-item-grid-mode'
const GRID_MODE_QUERY = '(min-width: 900px) and (pointer: fine)'
const LIMIT_HINT_ID = 'point-grid-limit-hint'

function readGridMode(): GridMode | null {
  try {
    const value = window.localStorage.getItem(GRID_MODE_KEY)
    return value === 'table' || value === 'strip' ? value : null
  } catch {
    return null
  }
}

function matchesTableMode(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia(GRID_MODE_QUERY).matches
    : window.innerWidth >= 900
}

/** 把「列 ID:欄位」錯誤鍵依列分組，供每列只拿到自己的錯誤。 */
function groupErrorsByRow(
  errors: Record<string, string>,
): Map<string, RowErrors> {
  const grouped = new Map<string, RowErrors>()
  for (const [key, message] of Object.entries(errors)) {
    const separator = key.indexOf(':')
    if (separator < 0) continue
    const rowId = key.slice(0, separator)
    const entry = grouped.get(rowId) ?? {}
    entry[key.slice(separator + 1) as PointCell] = message
    grouped.set(rowId, entry)
  }
  return grouped
}

const NO_ERRORS: RowErrors = {}

function PointGridTable({
  children,
  onPaste,
}: {
  children: ReactNode
  onPaste: (event: ClipboardEvent<HTMLElement>) => void
}) {
  return (
    <div className="point-grid__table-scroll" onPaste={onPaste}>
      <table>
        <thead>
          <tr>
            <th>#</th>
            {POINT_COLUMNS.map((column) => (
              <th key={column.key}>
                {column.label}
                {['title', 'judgment'].includes(column.key) && (
                  <span aria-hidden="true"> *</span>
                )}
              </th>
            ))}
            <th>
              <span className="visually-hidden">列操作</span>
            </th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/** IP-R35：以穩定列 ID 編輯、驗證並預覽貼上的專案項次。 */
export function PointGrid({
  rows,
  errors,
  onRowsChange,
  onBlurValidate,
  onFocusError,
}: PointGridProps) {
  const [savedMode] = useState<GridMode | null>(() => readGridMode())
  const [mode, setMode] = useState<GridMode>(
    savedMode ?? (matchesTableMode() ? 'table' : 'strip'),
  )
  const [hasManualMode, setHasManualMode] = useState(savedMode !== null)
  const [visibleStripRowIds, setVisibleStripRowIds] = useState<Set<string>>(
    () => new Set(),
  )
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const composing = useRef(false)
  const pendingFocus = useRef<{ rowId: string; field: PointCell } | null>(null)
  const count = filledPointRows(rows).length
  const atLimit = count >= MAX_INSPECTION_POINTS
  const rowErrors = useMemo(() => groupErrorsByRow(errors), [errors])
  const errorCount = Object.keys(errors).length
  const indexById = useMemo(
    () => new Map(rows.map((row, index) => [row.id, index])),
    [rows],
  )

  function rowsVisibleInStrip(source: PointRow[]) {
    return source.filter(
      (row) =>
        filledPointRows([row]).length > 0 ||
        visibleStripRowIds.has(row.id) ||
        rowErrors.has(row.id),
    )
  }

  const setAutomaticMode = useCallback(
    (next: GridMode) => {
      if (next === mode) return
      if (next === 'table' && filledPointRows(rows).length === rows.length) {
        onRowsChange([...rows, createBlankPointRow()])
      }
      setMode(next)
    },
    [mode, onRowsChange, rows],
  )

  useEffect(() => {
    if (hasManualMode || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(GRID_MODE_QUERY)
    const update = (event: MediaQueryListEvent) =>
      setAutomaticMode(event.matches ? 'table' : 'strip')
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [hasManualMode, setAutomaticMode])

  // 新增、複製、移除、貼上後把焦點交給指定欄位；等列渲染完才找得到元素。
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    const element = document.querySelector<HTMLElement>(
      `[data-point-row="${target.rowId}"][data-point-field="${target.field}"]`,
    )
    if (element) element.focus()
    else {
      document.querySelector<HTMLElement>('[data-point-add-row]')?.focus()
    }
  }, [rows])

  function chooseMode(next: GridMode) {
    setAutomaticMode(next)
    setHasManualMode(true)
    try {
      window.localStorage.setItem(GRID_MODE_KEY, next)
    } catch {
      // 儲存空間受限時仍可在目前頁面切換。
    }
  }

  function addRow() {
    if (atLimit) return
    const draftRow = createBlankPointRow()
    pendingFocus.current = { rowId: draftRow.id, field: 'title' }
    if (mode === 'strip') {
      onRowsChange([...rowsVisibleInStrip(rows), draftRow])
      setVisibleStripRowIds((current) => new Set(current).add(draftRow.id))
      return
    }
    onRowsChange([
      ...rows.slice(0, -1),
      draftRow,
      rows.at(-1) ?? createBlankPointRow(),
    ])
  }

  function update(id: string, field: PointCell, value: string) {
    const target = rows.find((row) => row.id === id)
    if (!target) return
    const wasEmptyTail =
      rows.at(-1)?.id === id && filledPointRows([target]).length === 0
    const nextRows = rows.map((row) =>
      row.id === id ? { ...row, [field]: value } : row,
    )
    const updatedRow = nextRows.find((row) => row.id === id)
    if (mode === 'strip' && filledPointRows([target]).length > 0) {
      setVisibleStripRowIds((current) => new Set(current).add(id))
    }
    if (
      mode === 'table' &&
      wasEmptyTail &&
      updatedRow !== undefined &&
      filledPointRows([updatedRow]).length > 0 &&
      filledPointRows(nextRows).length < MAX_INSPECTION_POINTS
    ) {
      onRowsChange([...nextRows, createBlankPointRow()])
    } else {
      onRowsChange(nextRows)
    }
  }

  function moveNext(id: string, field: PointCell) {
    if (composing.current) return
    if (mode === 'strip') {
      const fields = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.point-grid__strip [data-point-field]:not(:disabled)',
        ),
      )
      const current = fields.findIndex(
        (element) =>
          element.dataset.pointRow === id &&
          element.dataset.pointField === field,
      )
      fields[current + 1]?.focus()
      return
    }
    const index = rows.findIndex((row) => row.id === id)
    if (index < 0 || index === rows.length - 1) return
    const next = document.querySelector<HTMLElement>(
      `[data-point-row="${rows[index + 1].id}"][data-point-field="${field}"]`,
    )
    next?.focus()
  }

  function handleEnter(
    event: KeyboardEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
    id: string,
    field: PointCell,
  ) {
    if (event.key !== 'Enter') return
    if (
      composing.current ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    ) {
      return
    }
    if (event.shiftKey && field === 'instruction') return
    event.preventDefault()
    moveNext(id, field)
  }

  function closePaste() {
    setPasteOpen(false)
    setPasteText('')
  }

  function onPaste(event: ClipboardEvent<HTMLElement>) {
    const text = event.clipboardData.getData('text/plain')
    // 單格文字與沒有換行的一行字交還給輸入欄原生貼上（IP-R35）；
    // 說明欄是多行輸入，沒有 Tab 的多行文字也是原生貼上。
    const multiline = event.target instanceof HTMLTextAreaElement
    if (multiline && !text.includes('\t')) return
    if (!looksLikeTablePaste(text)) return
    event.preventDefault()
    setPasteText(text)
    setPasteOpen(true)
  }

  function addPastedRows(parsed: ParsedBatch) {
    if (
      !parsed.rows.length ||
      count + parsed.rows.length > MAX_INSPECTION_POINTS
    ) {
      return
    }
    const pastedRows = assignFreshPointRowIds(parsed.rows)
    pendingFocus.current = { rowId: pastedRows[0].id, field: 'title' }
    if (mode === 'strip') {
      onRowsChange([...rowsVisibleInStrip(rows), ...pastedRows])
    } else {
      const tail = rows.at(-1)
      onRowsChange([
        ...rows.slice(0, -1),
        ...pastedRows,
        tail ?? createBlankPointRow(),
      ])
    }
    setVisibleStripRowIds(
      (current) => new Set([...current, ...pastedRows.map((row) => row.id)]),
    )
    closePaste()
  }

  function copyRow(id: string) {
    const source = rows.find((row) => row.id === id)
    if (!source || atLimit) return
    const index = rows.findIndex((row) => row.id === id)
    const copy = { ...source, id: crypto.randomUUID() }
    pendingFocus.current = { rowId: copy.id, field: 'title' }
    onRowsChange([...rows.slice(0, index + 1), copy, ...rows.slice(index + 1)])
  }

  function removeRow(id: string) {
    const index = rows.findIndex((row) => row.id === id)
    const next = rows.filter((row) => row.id !== id)
    setVisibleStripRowIds((current) => {
      const updated = new Set(current)
      updated.delete(id)
      return updated
    })
    if (!next.length || filledPointRows(next).length === next.length) {
      next.push(createBlankPointRow())
    }
    // 焦點交給原位置的下一列（沒有就上一列），避免移除後掉到 body。
    const neighbour = next[Math.min(index, next.length - 1)]
    if (neighbour) {
      pendingFocus.current = { rowId: neighbour.id, field: 'title' }
    }
    onRowsChange(next)
  }

  // 列元件靠穩定的 actions 才能被 memo；實作隨最新狀態更新。
  const latest = useRef({ update, handleEnter, copyRow, removeRow })
  useLayoutEffect(() => {
    latest.current = { update, handleEnter, copyRow, removeRow }
  })
  const actions = useMemo<RowActions>(
    () => ({
      update: (id, field, value) => latest.current.update(id, field, value),
      enter: (event, id, field) =>
        latest.current.handleEnter(event, id, field),
      compositionStart: () => {
        composing.current = true
      },
      compositionEnd: () => {
        composing.current = false
      },
      copy: (id) => latest.current.copyRow(id),
      remove: (id) => latest.current.removeRow(id),
    }),
    [],
  )

  const lastIndex = rows.length - 1
  function renderRows(source: PointRow[], card: boolean) {
    return source.map((row) => {
      const index = indexById.get(row.id) ?? 0
      const blank = filledPointRows([row]).length === 0
      return (
        <PointRowView
          actions={actions}
          atLimit={atLimit}
          blocked={blank && atLimit}
          card={card}
          index={index}
          key={row.id}
          limitHintId={LIMIT_HINT_ID}
          onBlurValidate={onBlurValidate}
          row={row}
          rowErrors={rowErrors.get(row.id) ?? NO_ERRORS}
          tail={mode === 'table' && index === lastIndex && blank}
        />
      )
    })
  }

  return (
    <section
      className="point-grid"
      aria-label="查核項次表格"
      data-point-mode={mode}
    >
      <div className="point-grid__heading">
        <div>
          <h2>查核項次</h2>
          <p>
            {mode === 'table'
              ? '輸入一列後會接續新增空白列；按 Enter 前往下一列同欄。'
              : '每個項次以長條呈現；按「新增一列」加入項次。'}
          </p>
        </div>
        <div className="point-grid__actions">
          <button
            type="button"
            onClick={() => {
              setPasteText('')
              setPasteOpen(true)
            }}
          >
            貼上表格資料
          </button>
          <button
            type="button"
            aria-describedby={atLimit ? LIMIT_HINT_ID : undefined}
            data-point-add-row
            onClick={addRow}
            disabled={atLimit}
          >
            新增一列
          </button>
        </div>
      </div>
      <p className="point-grid__paste-hint">
        可從 Excel、Google 試算表、Numbers 直接複製貼上，或貼上逗號分隔的 CSV
        文字
      </p>
      {atLimit && (
        <p className="point-grid__limit-hint" id={LIMIT_HINT_ID}>
          已達 {MAX_INSPECTION_POINTS}{' '}
          個項次上限，無法再新增或複製；請移除不需要的列。
        </p>
      )}
      {errorCount > 0 && (
        <Notice
          autoReveal={false}
          className="point-grid__errors"
          variant="error"
        >
          <strong>有 {errorCount} 個欄位需要修正</strong>
          <ul>
            {Object.entries(errors).map(([key, message]) => {
              const globalRowsError = key === 'item:rows'
              const [rowId, field] = key.split(':') as [string, PointCell]
              const rowIndex = indexById.get(rowId) ?? -1
              const fieldLabel = POINT_COLUMNS.find(
                (column) => column.key === field,
              )?.label
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      if (globalRowsError) {
                        document
                          .querySelector<HTMLElement>('[data-point-add-row]')
                          ?.focus()
                      } else {
                        onFocusError(rowId, field)
                      }
                    }}
                  >
                    {globalRowsError
                      ? '查核項次'
                      : rowIndex >= 0
                        ? `第 ${rowIndex + 1} 項・${fieldLabel}`
                        : '查核項次'}
                    ：{message}
                  </button>
                </li>
              )
            })}
          </ul>
        </Notice>
      )}
      <div
        className="point-grid__mode-switch"
        role="group"
        aria-label="項次輸入模式"
      >
        {(
          [
            ['table', '表格'],
            ['strip', '長條'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => chooseMode(value)}
          >
            <span aria-hidden="true" className="point-grid__mode-mark">
              ✓
            </span>
            {label}
          </button>
        ))}
      </div>
      {mode === 'table' ? (
        <PointGridTable onPaste={onPaste}>
          {renderRows(rows, false)}
        </PointGridTable>
      ) : (
        <div className="point-grid__strip" onPaste={onPaste}>
          {renderRows(rowsVisibleInStrip(rows), true)}
        </div>
      )}
      <div className="point-grid__footer">
        <span>
          目前 {count} / {MAX_INSPECTION_POINTS} 個項次
        </span>
        <span>數值例：≥ 0.5、5～10、10 ± 0.5</span>
      </div>
      {pasteOpen && (
        <PastePreviewDialog
          currentCount={count}
          onCancel={closePaste}
          onConfirm={addPastedRows}
          onTextChange={setPasteText}
          strip={mode === 'strip'}
          text={pasteText}
        />
      )}
    </section>
  )
}
