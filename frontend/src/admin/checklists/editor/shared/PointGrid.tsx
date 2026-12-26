import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ComponentProps,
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
} from '../../../templates/batchRows'
import { PastePreviewDialog } from './PastePreviewDialog'
import { Notice } from '../../../../ui/Notice'
import {
  assignFreshPointRowIds,
  createBlankPointRow,
} from '../../../templates/pointRowIdentity'
import {
  POINT_COLUMNS,
  PointRowView,
  type RowActions,
  type RowErrors,
} from '../../../templates/PointRowView'
import '../../../templates/PointGrid.css'

type PointGridProps = {
  rows: PointRow[]
  /** 檢查表可在同列下方編輯多實測欄；範本庫維持原介面。 */
  renderDetails?: (row: PointRow, index: number) => ReactNode
  renderRow?: (props: ComponentProps<typeof PointRowView>) => ReactNode
  extraActions?: ReactNode
  sheetFormat?: boolean
  errors: Record<string, string>
  onRowsChange: (rows: PointRow[]) => void
  onBlurValidate: (row: PointRow) => void
  onFocusError: (rowId: string, field: PointCell) => void
}

/** 自訂列以元件邊界渲染，事件回呼不在表格 render 階段呼叫。 */
function GridRow({
  renderRow,
  rowProps,
}: {
  renderRow: PointGridProps['renderRow']
  rowProps: ComponentProps<typeof PointRowView>
}) {
  return renderRow ? renderRow(rowProps) : <PointRowView {...rowProps} />
}

type GridMode = 'table' | 'strip'

const GRID_MODE_KEY = 'inspect-flow:project-item-grid-mode'
const GRID_MODE_QUERY = '(min-width: 900px) and (pointer: fine)'
const COMPACT_GRID_QUERY = '(width < 40rem)'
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

function matchesCompactMode(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia(COMPACT_GRID_QUERY).matches
    : window.innerWidth < 640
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
  sheetFormat,
  hideInstruction,
  onPaste,
}: {
  children: ReactNode
  sheetFormat: boolean
  hideInstruction: boolean
  onPaste: (event: ClipboardEvent<HTMLElement>) => void
}) {
  return (
    <div className="point-grid__table-scroll" onPaste={onPaste}>
      <table>
        <thead>
          <tr>
            <th>#</th>
            {POINT_COLUMNS.filter(
              (column) => !hideInstruction || column.key !== 'instruction',
            ).map((column) => (
              <th key={column.key}>
                {sheetFormat && column.key === 'title'
                  ? '檢查項目'
                  : sheetFormat && column.key === 'judgment'
                    ? '怎麼記錄'
                    : column.label}
                {['title', 'judgment'].includes(column.key) && (
                  <span aria-hidden="true"> *</span>
                )}
                {column.key === 'standard' && (
                  <small>例：≥ 0.5、5～10、10 ± 0.5</small>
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
  renderDetails,
  renderRow,
  extraActions,
  sheetFormat = false,
  errors,
  onRowsChange,
  onBlurValidate,
  onFocusError,
}: PointGridProps) {
  const itemTerm = sheetFormat ? '檢查項目' : '項次'
  const pointTerm = sheetFormat ? '檢查項目' : '查核項次'
  const [savedMode] = useState<GridMode | null>(() => readGridMode())
  const [preferredMode, setPreferredMode] = useState<GridMode>(
    savedMode ?? (matchesTableMode() ? 'table' : 'strip'),
  )
  const [compact, setCompact] = useState(matchesCompactMode)
  const mode = compact ? 'strip' : preferredMode
  const gridRef = useRef<HTMLElement>(null)
  const [pasteNotice, setPasteNotice] = useState('')
  const [pasteNoticeKey, setPasteNoticeKey] = useState(0)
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

  function rowsVisibleInStrip(source: PointRow[], showDefault = true) {
    const visible = source.filter(
      (row) =>
        filledPointRows([row]).length > 0 ||
        visibleStripRowIds.has(row.id) ||
        rowErrors.has(row.id),
    )
    // IP-R35：零項次沿用既有空白列作為輸入入口，不另建列或改變計數。
    return visible.length || !showDefault ? visible : source.slice(0, 1)
  }

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(COMPACT_GRID_QUERY)
    const update = (event: MediaQueryListEvent) => setCompact(event.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    if (hasManualMode || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(GRID_MODE_QUERY)
    const update = (event: MediaQueryListEvent) =>
      setPreferredMode(event.matches ? 'table' : 'strip')
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [hasManualMode])

  // IP-R35：卡片不自動續卡；回到表格（含離開手機寬度）才補唯一尾列。
  useEffect(() => {
    const tail = rows.at(-1)
    if (
      !tail ||
      (mode === 'table' &&
        count < MAX_INSPECTION_POINTS &&
        filledPointRows([tail]).length > 0)
    ) {
      onRowsChange([...rows, createBlankPointRow()])
    }
  }, [rows, mode, count, onRowsChange])

  const focusCell = useCallback((rowId: string, field: PointCell) => {
    const element = gridRef.current?.querySelector<HTMLElement>(
      `[data-point-row="${rowId}"][data-point-field="${field}"]`,
    )
    element?.focus()
    element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    return Boolean(element)
  }, [])

  // 新增、複製、移除、貼上後把焦點交給指定欄位；等列渲染完才找得到元素。
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    focusCell(target.rowId, target.field)
  }, [rows, mode, visibleStripRowIds, focusCell])

  function chooseMode(next: GridMode) {
    setPreferredMode(next)
    setHasManualMode(true)
    try {
      window.localStorage.setItem(GRID_MODE_KEY, next)
    } catch {
      // 儲存空間受限時仍可在目前頁面切換。
    }
  }

  function revealLimit() {
    document.getElementById(LIMIT_HINT_ID)?.scrollIntoView?.({
      block: 'nearest',
    })
  }

  function addRow() {
    if (atLimit) {
      revealLimit()
      return
    }
    const tail = rows.at(-1)
    // IP-R35：重用尚未填寫的尾列／尾卡，不因連按而累積空白項次。
    const draftRow =
      tail && filledPointRows([tail]).length === 0
        ? tail
        : createBlankPointRow()
    pendingFocus.current = { rowId: draftRow.id, field: 'title' }
    if (mode === 'strip') {
      setVisibleStripRowIds((current) => new Set(current).add(draftRow.id))
    }
    if (draftRow !== tail) {
      onRowsChange([...rows, draftRow])
    } else if (focusCell(draftRow.id, 'title')) {
      // 已就地聚焦就消耗請求，避免下次編輯別欄時又被拉回名稱。
      pendingFocus.current = null
    }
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
      if (current === fields.length - 1) addRow()
      else fields[current + 1]?.focus()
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
    if (atLimit) {
      revealLimit()
      return
    }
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
    // IP-R35：保留未填完的資料，只取代完全空白的尾列／起始卡。
    const next = [...filledPointRows(rows), ...pastedRows]
    const tail = next.at(-1)
    if (
      mode === 'table' &&
      tail &&
      filledPointRows([tail]).length > 0 &&
      filledPointRows(next).length < MAX_INSPECTION_POINTS
    ) {
      next.push(createBlankPointRow())
    }
    onRowsChange(next)
    setPasteNotice(`已加入 ${pastedRows.length} 個${itemTerm}`)
    setPasteNoticeKey((key) => key + 1)
    setVisibleStripRowIds(
      (current) => new Set([...current, ...pastedRows.map((row) => row.id)]),
    )
    closePaste()
  }

  function copyRow(id: string) {
    const source = rows.find((row) => row.id === id)
    if (!source || atLimit) return
    // IP-R35：複製全空卡也重用輸入入口，不累積沒有內容的卡片。
    if (filledPointRows([source]).length === 0) {
      focusCell(id, 'title')
      return
    }
    const index = rows.findIndex((row) => row.id === id)
    const copy = { ...source, id: crypto.randomUUID() }
    pendingFocus.current = { rowId: copy.id, field: 'title' }
    setVisibleStripRowIds((current) => new Set([...current, id, copy.id]))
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
    if (
      !next.length ||
      (mode === 'table' &&
        filledPointRows(next).length < MAX_INSPECTION_POINTS &&
        filledPointRows([next[next.length - 1]]).length > 0)
    ) {
      next.push(createBlankPointRow())
    }
    // 焦點交給可見鄰列；卡片的隱藏表格尾列不是可聚焦的對象。
    const candidates = mode === 'strip' ? rowsVisibleInStrip(next) : next
    const neighbour = candidates[Math.min(index, candidates.length - 1)]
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
    return source.map((row, visibleIndex) => {
      const index = indexById.get(row.id) ?? 0
      const blank = filledPointRows([row]).length === 0
      const details = !blank && renderDetails?.(row, index)
      return (
        <Fragment key={row.id}>
          <GridRow
            renderRow={renderRow}
            rowProps={{
              sheetFormat,
              actions,
              atLimit,
              blocked: blank && atLimit,
              card,
              index: card ? visibleIndex : index,
              limitHintId: LIMIT_HINT_ID,
              onBlurValidate,
              row,
              rowErrors: rowErrors.get(row.id) ?? NO_ERRORS,
              tail: mode === 'table' && index === lastIndex && blank,
            }}
          />
          {details &&
            (card ? (
              details
            ) : (
              <tr className="checklist-detail-row">
                <td colSpan={8}>{details}</td>
              </tr>
            ))}
        </Fragment>
      )
    })
  }

  return (
    <section
      ref={gridRef}
      className="point-grid"
      aria-label={sheetFormat ? '檢查項目表格' : '查核項次表格'}
      data-point-mode={mode}
    >
      <div className="point-grid__heading">
        <div className="point-grid__title">
          <h2>{sheetFormat ? '檢查項目' : pointTerm}</h2>
          <span className="point-grid__count" aria-live="polite">
            已填 {count}／{MAX_INSPECTION_POINTS}
          </span>
        </div>
        {!compact && (
          <div className="point-grid__view">
            <span>檢視</span>
            <div
              className="point-grid__mode-switch"
              role="group"
              aria-label="檢視"
            >
              {(
                [
                  ['table', '表格'],
                  ['strip', '卡片'],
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
          </div>
        )}
      </div>
      <p className="point-grid__intro">
        {sheetFormat
          ? '表上的每一列，現場逐項判定。可逐項填寫，或從 Excel 複製後貼上。'
          : '逐項填寫，或從 Excel 複製後直接貼上。'}
      </p>
      {mode === 'table' ? (
        <PointGridTable
          onPaste={onPaste}
          sheetFormat={sheetFormat}
          hideInstruction={sheetFormat && Boolean(renderRow)}
        >
          {renderRows(rows, false)}
        </PointGridTable>
      ) : (
        <div className="point-grid__strip" onPaste={onPaste}>
          {renderRows(rowsVisibleInStrip(rows), true)}
        </div>
      )}
      <div className="point-grid__actions">
        <button
          type="button"
          aria-describedby={atLimit ? LIMIT_HINT_ID : undefined}
          data-point-add-row
          onClick={addRow}
          disabled={atLimit}
        >
          {sheetFormat ? '＋ 加一個項目' : '再填一個項次'}
        </button>
        <button
          className="point-grid__paste-action"
          type="button"
          aria-describedby={atLimit ? LIMIT_HINT_ID : undefined}
          disabled={atLimit}
          onClick={() => {
            setPasteText('')
            setPasteOpen(true)
          }}
        >
          {sheetFormat ? '貼上' : '貼上表格資料'}
        </button>
        {extraActions}
        {atLimit && (
          <p className="point-grid__limit-hint" id={LIMIT_HINT_ID}>
            {sheetFormat ? (
              <>
                已達{' '}
                <span className="checklist-limit-count">
                  {MAX_INSPECTION_POINTS} 個{itemTerm}
                </span>
                上限，無法再新增、貼上或複製；請移除不需要的{itemTerm}。
              </>
            ) : (
              <>
                已達 {MAX_INSPECTION_POINTS} 個{itemTerm}
                上限，無法再新增、貼上或複製； 請移除不需要的{itemTerm}。
              </>
            )}
          </p>
        )}
      </div>
      {pasteNotice && (
        <Notice
          key={pasteNoticeKey}
          autoReveal={false}
          className="point-grid__paste-result"
        >
          {pasteNotice}
        </Notice>
      )}
      {errorCount > 0 && (
        <Notice
          autoReveal={false}
          className="point-grid__errors"
          variant="error"
        >
          <strong>
            {errors['item:rows']
              ? sheetFormat
                ? '還不能儲存'
                : '還不能建立'
              : `有 ${errorCount} 個欄位需要修正`}
          </strong>
          <ul>
            {Object.entries(errors).map(([key, message]) => {
              const globalRowsError = key === 'item:rows'
              const [rowId, field] = key.split(':') as [string, PointCell]
              const rowIndex =
                mode === 'strip'
                  ? rowsVisibleInStrip(rows).findIndex(
                      (row) => row.id === rowId,
                    )
                  : (indexById.get(rowId) ?? -1)
              const fieldLabel = POINT_COLUMNS.find(
                (column) => column.key === field,
              )?.label
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      if (globalRowsError) {
                        gridRef.current
                          ?.querySelector<HTMLElement>(
                            '[data-point-field="title"]',
                          )
                          ?.focus()
                      } else {
                        onFocusError(rowId, field)
                      }
                    }}
                  >
                    {globalRowsError
                      ? pointTerm
                      : rowIndex >= 0
                        ? `第 ${rowIndex + 1} 項・${fieldLabel}`
                        : pointTerm}
                    ：{message}
                  </button>
                </li>
              )
            })}
          </ul>
        </Notice>
      )}
      {pasteOpen && (
        <PastePreviewDialog
          sheetFormat={sheetFormat}
          requireValid={sheetFormat}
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
