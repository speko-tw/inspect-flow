import {
  useCallback,
  useRef,
  useState,
  useEffect,
  type ReactNode,
  type ClipboardEvent,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react'

import {
  formatPointRowStandard,
  filledPointRows,
  MAX_INSPECTION_POINTS,
  parseBatchRows,
  type PointCell,
  type PointJudgment,
  type PointRow,
  type ParsedBatch,
} from './batchRows'
import {
  assignFreshPointRowIds,
  createBlankPointRow,
} from './pointRowIdentity'
import './PointGrid.css'

const columns: Array<{ key: PointCell; label: string }> = [
  { key: 'title', label: '項次名稱' },
  { key: 'judgment', label: '判定' },
  { key: 'standard', label: '標準內容' },
  { key: 'unit', label: '單位' },
  { key: 'photos', label: '照片至少' },
  { key: 'instruction', label: '說明' },
]

type PointGridProps = {
  rows: PointRow[]
  errors: Record<string, string>
  onRowsChange: (rows: PointRow[]) => void
  onBlurValidate: (row: PointRow) => void
  onFocusError: (rowId: string, field: PointCell) => void
}

type PasteState = { text: string; parsed: ParsedBatch }

type GridMode = 'table' | 'strip'

const GRID_MODE_KEY = 'inspect-flow:project-item-grid-mode'
const GRID_MODE_QUERY = '(min-width: 900px) and (pointer: fine)'
const judgmentLabels: Record<PointJudgment, string> = {
  '': '（未選）',
  none: '無',
  text: '文字',
  numeric: '數值',
}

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

function PointGridTable({
  rows,
  renderRow,
  onPaste,
}: {
  rows: PointRow[]
  renderRow: (row: PointRow, index: number) => ReactNode
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void
}) {
  return (
    <div className="point-grid__table-scroll" onPaste={onPaste}>
      <table>
        <thead>
          <tr>
            <th>#</th>
            {columns.map((column) => (
              <th key={column.key}>
                {column.label}
                {['title', 'judgment'].includes(column.key) && (
                  <span aria-hidden="true"> *</span>
                )}
              </th>
            ))}
            <th>
              <span className="sr-only">列操作</span>
            </th>
          </tr>
        </thead>
        <tbody>{rows.map(renderRow)}</tbody>
      </table>
    </div>
  )
}

function PointCardList({
  rows,
  renderRow,
  onPaste,
}: {
  rows: PointRow[]
  renderRow: (row: PointRow, index: number) => ReactNode
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void
}) {
  return (
    <div className="point-grid__strip" onPaste={onPaste}>
      {rows.map(renderRow)}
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
  const [pasteState, setPasteState] = useState<PasteState | null>(null)
  const composing = useRef(false)
  const pasteArea = useRef<HTMLTextAreaElement>(null)
  const count = filledPointRows(rows).length
  const atLimit = count >= MAX_INSPECTION_POINTS

  function rowsVisibleInStrip(source: PointRow[]) {
    return source.filter(
      (row) =>
        filledPointRows([row]).length > 0 ||
        visibleStripRowIds.has(row.id) ||
        Object.keys(errors).some((key) => key.startsWith(`${row.id}:`)),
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
    if (mode === 'strip') {
      const next = rowsVisibleInStrip(rows)
      const draftRow = createBlankPointRow()
      onRowsChange([...next, draftRow])
      setVisibleStripRowIds((current) => new Set(current).add(draftRow.id))
      return
    }
    onRowsChange([
      ...rows.slice(0, -1),
      createBlankPointRow(),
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

  function openPreview(text: string) {
    const parsed = parseBatchRows(text)
    setPasteText(text)
    setPasteState({ text, parsed })
    setPasteOpen(true)
  }

  function onPaste(event: ClipboardEvent<HTMLElement>) {
    const text = event.clipboardData.getData('text/plain')
    if (!/[\t\n,]/.test(text)) return
    event.preventDefault()
    openPreview(text)
  }

  function handleTextareaPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const text = event.clipboardData.getData('text/plain')
    if (text) {
      event.preventDefault()
      setPasteText(text)
      setPasteState({ text, parsed: parseBatchRows(text) })
    }
  }

  function refreshPreview(value: string) {
    setPasteText(value)
    setPasteState(
      value.trim() ? { text: value, parsed: parseBatchRows(value) } : null,
    )
  }

  function addPastedRows() {
    if (!pasteState) return
    const parsed = pasteState.parsed
    if (
      !parsed.rows.length ||
      count + parsed.rows.length > MAX_INSPECTION_POINTS
    )
      return
    const pastedRows = assignFreshPointRowIds(parsed.rows)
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
    setPasteOpen(false)
    setPasteText('')
    setPasteState(null)
  }

  function copyRow(id: string) {
    const source = rows.find((row) => row.id === id)
    if (!source || count >= MAX_INSPECTION_POINTS) return
    const index = rows.findIndex((row) => row.id === id)
    const copy = { ...source, id: crypto.randomUUID() }
    onRowsChange([...rows.slice(0, index + 1), copy, ...rows.slice(index + 1)])
  }

  function removeRow(id: string) {
    const next = rows.filter((row) => row.id !== id)
    setVisibleStripRowIds((current) => {
      const updated = new Set(current)
      updated.delete(id)
      return updated
    })
    if (!next.length || filledPointRows(next).length === next.length) {
      next.push(createBlankPointRow())
    }
    onRowsChange(next)
  }

  const rowIssueCounts =
    pasteState?.parsed.rows.map((_row, index) => {
      const issues = pasteState.parsed.issues.filter(
        (issue) => issue.row === index,
      )
      return {
        errors: issues.filter((issue) => issue.severity === 'error'),
        warnings: issues.filter((issue) => issue.severity === 'warning'),
      }
    }) ?? []
  const overLimit = Boolean(
    pasteState &&
    count + pasteState.parsed.rows.length > MAX_INSPECTION_POINTS,
  )
  const errorRows = rowIssueCounts.filter(
    (entry) => entry.errors.length,
  ).length
  const warningRows = rowIssueCounts.filter(
    (entry) => !entry.errors.length && entry.warnings.length,
  ).length

  function renderPointRow(row: PointRow, index: number, asCard: boolean) {
    const tail =
      mode === 'table' &&
      index === rows.length - 1 &&
      filledPointRows([row]).length === 0
    const accessibleRow = tail ? '新項次' : `第 ${index + 1} 項`
    const fields = columns.map((column) => {
      const error = errors[`${row.id}:${column.key}`]
      const common = {
        'aria-label': `${column.label} ${accessibleRow}`,
        'aria-invalid': Boolean(error),
        'data-point-row': row.id,
        'data-point-field': column.key,
        disabled: filledPointRows([row]).length === 0 && atLimit,
        onCompositionEnd: () => {
          composing.current = false
        },
        onCompositionStart: () => {
          composing.current = true
        },
        onKeyDown: (
          event: KeyboardEvent<
            HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
          >,
        ) => handleEnter(event, row.id, column.key),
      }
      const onCompositionEnd = () => {
        composing.current = false
      }
      const onCompositionStart = () => {
        composing.current = true
      }
      const onKeyDown = (
        event: KeyboardEvent<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >,
      ) => handleEnter(event, row.id, column.key)
      const control =
        column.key === 'judgment' ? (
          <select
            {...common}
            onCompositionEnd={onCompositionEnd}
            onCompositionStart={onCompositionStart}
            onChange={(event) =>
              update(row.id, column.key, event.target.value)
            }
            onKeyDown={onKeyDown}
            value={row.judgment}
          >
            <option value="">請選擇</option>
            <option value="none">無</option>
            <option value="text">文字</option>
            <option value="numeric">數值</option>
          </select>
        ) : column.key === 'instruction' ? (
          <textarea
            {...common}
            onCompositionEnd={onCompositionEnd}
            onCompositionStart={onCompositionStart}
            onChange={(event) =>
              update(row.id, column.key, event.target.value)
            }
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            value={row.instruction}
          />
        ) : (
          <input
            {...common}
            inputMode={column.key === 'photos' ? 'numeric' : undefined}
            max={column.key === 'photos' ? 20 : undefined}
            min={column.key === 'photos' ? 1 : undefined}
            onPaste={onPaste}
            onCompositionEnd={onCompositionEnd}
            onCompositionStart={onCompositionStart}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              update(row.id, column.key, event.target.value)
            }
            onKeyDown={onKeyDown}
            placeholder={
              column.key === 'standard'
                ? row.judgment === 'numeric'
                  ? '≥ 0.5、5～10'
                  : row.judgment === 'text'
                    ? '輸入文字條件'
                    : '—'
                : undefined
            }
            type={column.key === 'photos' ? 'number' : 'text'}
            value={row[column.key]}
          />
        )
      const preview =
        column.key === 'standard' &&
        row.judgment === 'numeric' &&
        row.standard ? (
          <small
            className={
              formatPointRowStandard(row) === '數值格式需修正'
                ? 'point-grid__standard-preview is-invalid'
                : 'point-grid__standard-preview'
            }
          >
            {formatPointRowStandard(row)}
          </small>
        ) : null
      return {
        column,
        content: (
          <>
            {control}
            {preview}
            {error && (
              <small className="point-grid__cell-error">{error}</small>
            )}
          </>
        ),
      }
    })
    const handleBlur = (
      event: FocusEvent<HTMLTableRowElement | HTMLElement>,
    ) => {
      if (tail && filledPointRows([row]).length === 0) return
      const next = event.relatedTarget
      if (!next || !event.currentTarget.contains(next as Node)) {
        onBlurValidate(row)
      }
    }
    const actions = !tail && (
      <>
        <button
          type="button"
          aria-label={`複製第 ${index + 1} 列`}
          onClick={() => copyRow(row.id)}
        >
          複製
        </button>
        <button
          type="button"
          aria-label={`移除第 ${index + 1} 列`}
          onClick={() => removeRow(row.id)}
        >
          移除
        </button>
      </>
    )

    return asCard ? (
      <article
        className={`point-grid__card${tail ? ' is-tail' : ''}`}
        key={row.id}
        onBlur={handleBlur}
      >
        <header>{tail ? '＋ 新項次' : `第 ${index + 1} 項`}</header>
        <div className="point-grid__card-fields">
          {fields
            .filter(({ column }) => {
              if (
                column.key === 'standard' &&
                row.judgment === 'none' &&
                !row.standard &&
                !errors[`${row.id}:standard`]
              ) {
                return false
              }
              if (
                column.key === 'unit' &&
                row.judgment !== 'numeric' &&
                !row.unit &&
                !errors[`${row.id}:unit`]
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
                <label>
                  {column.label}
                  {['title', 'judgment'].includes(column.key) && ' *'}
                </label>
                {content}
              </div>
            ))}
        </div>
        {!tail && <div className="point-grid__row-actions">{actions}</div>}
      </article>
    ) : (
      <tr
        className={tail ? 'is-tail' : undefined}
        key={row.id}
        onBlur={handleBlur}
      >
        <th scope="row">{tail ? '+' : index + 1}</th>
        {fields.map(({ column, content }) => (
          <td data-label={column.label} key={column.key}>
            {content}
          </td>
        ))}
        <td className="point-grid__row-actions">{actions}</td>
      </tr>
    )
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
          <button type="button" onClick={() => openPreview('')}>
            貼上表格資料
          </button>
          <button
            type="button"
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
      {Object.keys(errors).length > 0 && (
        <div className="point-grid__errors" role="alert" aria-live="assertive">
          <strong>有 {Object.keys(errors).length} 個欄位需要修正</strong>
          <ul>
            {Object.entries(errors).map(([key, message]) => {
              const globalRowsError = key === 'item:rows'
              const [rowId, field] = key.split(':') as [string, PointCell]
              const rowIndex = rows.findIndex((row) => row.id === rowId)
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
                        ? `第 ${rowIndex + 1} 項・${columns.find((column) => column.key === field)?.label}`
                        : '查核項次'}
                    ：{message}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div
        className="point-grid__mode-switch"
        role="group"
        aria-label="項次輸入模式"
      >
        <button
          type="button"
          aria-pressed={mode === 'table'}
          onClick={() => chooseMode('table')}
        >
          表格
        </button>
        <button
          type="button"
          aria-pressed={mode === 'strip'}
          onClick={() => chooseMode('strip')}
        >
          長條
        </button>
      </div>
      {mode === 'table' ? (
        <PointGridTable
          rows={rows}
          onPaste={onPaste}
          renderRow={(row, index) => renderPointRow(row, index, false)}
        />
      ) : (
        <PointCardList
          rows={rowsVisibleInStrip(rows)}
          onPaste={onPaste}
          renderRow={(row) =>
            renderPointRow(
              row,
              rows.findIndex((item) => item.id === row.id),
              true,
            )
          }
        />
      )}
      <div className="point-grid__footer">
        <span>目前 {count} / 200 個項次</span>
        <span>數值例：≥ 0.5、5～10、10 ± 0.5</span>
      </div>
      {pasteOpen && (
        <div
          className="point-grid__paste"
          role="dialog"
          aria-modal="true"
          aria-labelledby="point-grid-paste-title"
        >
          <h3 id="point-grid-paste-title">預覽貼上的表格資料</h3>
          <p>
            欄位順序：項次名稱、判定（無／文字／數值）、標準內容、單位、照片至少、說明。Tab
            優先解析為 TSV；沒有 Tab 時解析 CSV。
          </p>
          <textarea
            ref={pasteArea}
            aria-label="貼上表格資料內容"
            value={pasteText}
            onChange={(event) => refreshPreview(event.target.value)}
            onPaste={handleTextareaPaste}
          />
          {pasteState && (
            <>
              {pasteState.parsed.parseError && (
                <p role="alert">{pasteState.parsed.parseError}</p>
              )}
              <div className="point-grid__paste-summary">
                <strong>將加入 {pasteState.parsed.rows.length} 列</strong>
                <span>
                  偵測格式：
                  {pasteState.parsed.format === 'tsv'
                    ? 'Tab 分隔'
                    : '逗號分隔 CSV'}
                </span>
                {pasteState.parsed.headerSkips > 0 && (
                  <span>已略過第一列表頭</span>
                )}
                <span>欄數基準：{pasteState.parsed.baselineColumns} 欄</span>
                {errorRows > 0 && (
                  <span className="is-error">{errorRows} 列需修正</span>
                )}
                {warningRows > 0 && (
                  <span className="is-warning">{warningRows} 列請確認</span>
                )}
              </div>
              {overLimit && (
                <p role="alert">加入後超過 200 個項次，請減少列數後再貼上。</p>
              )}
              <ol className="point-grid__preview-rows">
                {pasteState.parsed.rows.map((row, index) => {
                  const severity = rowIssueCounts[index]?.errors.length
                    ? 'error'
                    : rowIssueCounts[index]?.warnings.length
                      ? 'warning'
                      : ''
                  const messages = [
                    ...(rowIssueCounts[index]?.errors ?? []),
                    ...(rowIssueCounts[index]?.warnings ?? []),
                  ].map((issue) => issue.message)
                  return (
                    <li className={severity} key={row.id}>
                      <b>{index + 1}</b>
                      <span>
                        {[
                          row.title || '（空白）',
                          judgmentLabels[row.judgment],
                          row.standard || '—',
                          row.unit || '—',
                          `照片 ${row.photos}`,
                          row.instruction || '—',
                        ].join(' ｜ ')}
                        {messages.length > 0 && (
                          <small>
                            {severity === 'error' ? '需修正' : '請確認'}：
                            {messages.join('；')}
                          </small>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ol>
            </>
          )}
          <div className="point-grid__paste-actions">
            <button type="button" onClick={() => setPasteOpen(false)}>
              取消
            </button>
            <button
              type="button"
              onClick={addPastedRows}
              disabled={
                !pasteState?.parsed.rows.length ||
                Boolean(pasteState.parsed.parseError) ||
                overLimit
              }
            >
              {mode === 'strip' ? '加入項次' : '加入表格'}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
