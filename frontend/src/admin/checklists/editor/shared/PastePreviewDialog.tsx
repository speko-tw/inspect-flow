import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { PreviewCells } from './PreviewCells'

import {
  PASTE_COLUMN_LABELS,
  type PasteColumn,
  type PasteOptions,
} from '../../../templates/pasteColumns'

import { ConfirmBox } from '../../../../ui/ConfirmBox'
import { FieldError } from '../../../../ui/Form'
import { Notice } from '../../../../ui/Notice'
import { useModalInert } from '../../../../ui/useModalInert'
import {
  MAX_INSPECTION_POINTS,
  parseBatchRows,
  type BatchRowIssue,
  type ParsedBatch,
  type PointJudgment,
} from '../../../templates/batchRows'

/** 預覽最多逐列顯示的筆數；其餘只以計數呈現，避免 200 列全部渲染。 */
export const PASTE_PREVIEW_LIMIT = 50

const judgmentLabels: Record<PointJudgment, string> = {
  '': '（未選）',
  none: '無',
  text: '文字',
  numeric: '數值',
}

type RowIssues = { errors: BatchRowIssue[]; warnings: BatchRowIssue[] }

/** 依列分組問題，一次走完全部 issue，不對每列重掃整份清單。 */
function groupIssues(parsed: ParsedBatch): RowIssues[] {
  const grouped: RowIssues[] = parsed.rows.map(() => ({
    errors: [],
    warnings: [],
  }))
  for (const issue of parsed.issues) {
    const target = grouped[issue.row]
    if (!target) continue
    ;(issue.severity === 'error' ? target.errors : target.warnings).push(issue)
  }
  return grouped
}

/**
 * IP-R35：貼上表格資料的預覽對話框。以 ConfirmBox 提供初始焦點、Esc
 * 取消與還焦點，並以 portal 掛在 body、讓其餘畫面 inert 作為焦點陷阱
 * （UDS-R18、UDS-R26）。
 */
export function PastePreviewDialog({
  text,
  currentCount,
  strip,
  onTextChange,
  onCancel,
  onConfirm,
  requireValid = false,
  sheetFormat = false,
}: {
  text: string
  sheetFormat?: boolean
  /** 表格目前已有的項次數，用來判斷加入後是否超過上限。 */
  currentCount: number
  requireValid?: boolean
  strip: boolean
  onTextChange: (text: string) => void
  onCancel: () => void
  onConfirm: (parsed: ParsedBatch) => void
}) {
  const copy = (value: string) =>
    sheetFormat
      ? value.replaceAll('項次', '檢查項目') // old-terms-ok: 轉換未換詞的來源
      : value
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useModalInert(true, root)
  useEffect(() => {
    area.current?.focus({ preventScroll: true })
  }, [])

  const [options, setOptions] = useState<PasteOptions>({ sheetFormat })
  const [mappingNotice, setMappingNotice] = useState('')
  const parsed = useMemo(
    () => (text.trim() ? parseBatchRows(text, options) : null),
    [text, options],
  )
  /**
   * 標題認不出時無法靠名稱判斷標題列是否還在：若在略過標題的狀態下，
   * 新文字第一列已經等於原本的第一筆資料，代表標題列被刪掉了。
   */
  function firstRowIsOldData(value: string): boolean {
    const old = parsed?.rows[0]
    if (!old) return false
    const first = parseBatchRows(value, {
      ...options,
      columns: options.columns ?? parsed?.columns,
      firstRowIsHeader: false,
    }).rows[0]
    const same = (key: keyof typeof old) => first?.[key] === old[key]
    return (
      same('title') &&
      same('judgment') &&
      same('standard') &&
      same('unit') &&
      same('photos') &&
      same('instruction')
    )
  }
  function changeText(value: string, replaced = false) {
    const next = parseBatchRows(value, { sheetFormat })
    const hasHeader = (batch: ParsedBatch | null) =>
      Boolean(batch?.headerDetected || batch?.headerUncertain)
    if (
      parsed?.columns?.length &&
      (replaced || next.columns?.length !== parsed.columns.length)
    ) {
      setOptions({ sheetFormat })
      setMappingNotice('欄位對應已重新判斷，請再確認。')
    } else if (parsed?.columns?.length) {
      // 只固定使用者可能手動改過的欄位對應；標題列是否略過由
      // 使用者親自勾選的值決定，自動偵測的結果每次重新判斷。
      const headerGone =
        options.firstRowIsHeader !== undefined &&
        ((hasHeader(parsed) && !hasHeader(next)) ||
          (options.firstRowIsHeader && firstRowIsOldData(value)))
      setOptions((current) => ({
        ...current,
        columns: current.columns ?? parsed.columns,
        firstRowIsHeader: headerGone ? undefined : current.firstRowIsHeader,
      }))
      if (headerGone) {
        setMappingNotice(
          '標題列已不在，已取消「第一列是標題，不加入」，請確認第一列是資料。',
        )
      }
    }
    onTextChange(value)
  }
  const issues = useMemo(() => (parsed ? groupIssues(parsed) : []), [parsed])
  const overLimit = Boolean(
    parsed && currentCount + parsed.rows.length > MAX_INSPECTION_POINTS,
  )
  const errorRows = issues.filter((entry) => entry.errors.length).length
  const warningRows = issues.filter(
    (entry) => !entry.errors.length && entry.warnings.length,
  ).length
  const [showAll, setShowAll] = useState(false)
  const shown =
    parsed?.rows.slice(0, showAll ? undefined : PASTE_PREVIEW_LIMIT) ?? []
  const hiddenCount = (parsed?.rows.length ?? 0) - shown.length
  const hiddenErrors = issues
    .slice(PASTE_PREVIEW_LIMIT)
    .filter((entry) => entry.errors.length).length

  let disabledReason: string | undefined
  if (!parsed) disabledReason = '請先貼上或輸入表格資料。'
  else if (parsed.parseError && !parsed.columns) {
    disabledReason = '資料格式無法解析，請修正後再加入。'
  } else if (parsed.parseError) {
    // 欄位對應尚未確認不是格式錯誤，直接指出還要處理哪幾欄。
    disabledReason = `請先確認欄位對應：${parsed.parseError}`
  } else if (!parsed.rows.length) disabledReason = '沒有可加入的列。'
  else if (requireValid && errorRows) {
    disabledReason = '請先修正預覽標出的列，再加入項次。'
  } else if (overLimit) {
    disabledReason = `加入後超過 ${MAX_INSPECTION_POINTS} 個項次，請減少列數後再貼上。`
  }

  function handleTextareaPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData('text/plain')
    if (!pasted) return
    event.preventDefault()
    changeText(pasted, true)
  }

  return createPortal(
    <ConfirmBox
      confirmDisabled={Boolean(disabledReason)}
      confirmDisabledReason={disabledReason && copy(disabledReason)}
      confirmLabel={
        sheetFormat
          ? `帶入 ${parsed?.rows.length ?? 0} 列`
          : strip
            ? '加入項次'
            : '加入表格'
      }
      headingLevel={3}
      initialFocus="none"
      modal
      onCancel={onCancel}
      onConfirm={() => {
        if (parsed && !disabledReason) onConfirm(parsed)
      }}
      role="dialog"
      rootRef={setRoot}
      title="預覽貼上的表格資料"
    >
      <div className="point-grid__paste-body">
        <p>
          從試算表複製後貼在下方，有標題會自動對應；請確認每一欄要放在哪裡。
          沒有標題時，兩欄預設為名稱、標準；原有六欄順序也可直接使用。
          {sheetFormat && '第七欄是實測欄，第八欄是選填。'}
        </p>
        <textarea
          ref={area}
          aria-label="貼上表格資料內容"
          value={text}
          onChange={(event) => changeText(event.target.value)}
          onPaste={handleTextareaPaste}
        />
        {parsed && (
          <>
            {mappingNotice && (
              <Notice variant="info" preserveInputFocus>
                {mappingNotice}
              </Notice>
            )}
            {parsed.headerUncertain && (
              <p className="is-warning">
                請確認第一列是不是標題，再選擇是否略過。
              </p>
            )}
            <label>
              <input
                type="checkbox"
                checked={
                  options.firstRowIsHeader ?? parsed.headerDetected ?? false
                }
                onChange={(event) =>
                  setOptions({
                    ...options,
                    firstRowIsHeader: event.target.checked,
                  })
                }
              />
              第一列是標題，不加入
            </label>
            <fieldset className="point-grid__column-mapping">
              <legend>這一欄是什麼</legend>
              {parsed.columns?.map((column, index) => (
                <label key={index}>
                  第 {index + 1} 欄：{parsed.headers?.[index]}
                  <select
                    aria-label={`第 ${index + 1} 欄對應`}
                    value={column}
                    onChange={(event) => {
                      const columns = [...(parsed.columns ?? [])]
                      columns[index] = event.target.value as PasteColumn
                      setOptions({ ...options, columns })
                    }}
                  >
                    {Object.entries(PASTE_COLUMN_LABELS)
                      .filter(
                        ([key]) =>
                          sheetFormat ||
                          !['measurement', 'optional'].includes(key),
                      )
                      .map(([key, label]) => (
                        <option key={key} value={key}>
                          {copy(label)}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
            </fieldset>
            {!parsed.columns?.includes('judgment') && (
              <label className="point-grid__default-judgment">
                沒有判定欄時
                <select
                  aria-label="沒有判定欄時"
                  value={options.defaultJudgment ?? 'auto'}
                  onChange={(event) =>
                    setOptions({
                      ...options,
                      defaultJudgment: event.target
                        .value as PasteOptions['defaultJudgment'],
                    })
                  }
                >
                  <option value="auto">有標準用文字，空白用無</option>
                  <option value="text">全部用文字</option>
                  <option value="none">全部用無</option>
                  <option value="numeric">全部用數值（需標準與單位）</option>
                </select>
                <small>不會自動猜成數值；加入後也可逐項修改判定。</small>
              </label>
            )}
            <FieldError>
              {parsed.parseError && copy(parsed.parseError)}
            </FieldError>
            <div className="point-grid__paste-summary">
              <strong>將加入 {parsed.rows.length} 列</strong>
              <span>
                偵測格式：
                {parsed.format === 'tsv'
                  ? '試算表複製的表格'
                  : '以逗號分欄的表格'}
              </span>
              {parsed.headerSkips > 0 && <span>已略過第一列表頭</span>}
              <span>欄數基準：{parsed.baselineColumns} 欄</span>
              {errorRows > 0 && (
                <span className="is-error">{errorRows} 列需修正</span>
              )}
              {warningRows > 0 && (
                <span className="is-warning">{warningRows} 列請確認</span>
              )}
            </div>
            {overLimit && (
              <FieldError>
                加入後超過 {MAX_INSPECTION_POINTS} 個
                {sheetFormat ? '檢查項目' : '項次'}，請減少列數後再貼上。
              </FieldError>
            )}
            <ol aria-label="資料列預覽" className="point-grid__preview-rows">
              {shown.map((row, index) => {
                const entry = issues[index]
                const severity = entry?.errors.length
                  ? 'error'
                  : entry?.warnings.length
                    ? 'warning'
                    : ''
                const messages = [
                  ...(entry?.errors ?? []),
                  ...(entry?.warnings ?? []),
                ].map((issue) => copy(issue.message))
                return (
                  <li className={severity} key={row.id}>
                    {sheetFormat && (
                      <PreviewCells
                        rows={parsed!.rows}
                        index={index}
                        onChange={(text) => {
                          setOptions({ sheetFormat, firstRowIsHeader: false })
                          onTextChange(text)
                        }}
                      />
                    )}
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
            {hiddenErrors > 0 && (
              <ul aria-label="其餘列的問題">
                {issues.slice(PASTE_PREVIEW_LIMIT).flatMap((entry, index) =>
                  entry.errors.length
                    ? [
                        <li key={index}>
                          第 {index + PASTE_PREVIEW_LIMIT + 1} 列：
                          {entry.errors
                            .map((issue) => copy(issue.message))
                            .join('；')}
                        </li>,
                      ]
                    : [],
                )}
              </ul>
            )}
            {hiddenCount > 0 && sheetFormat && (
              <button type="button" onClick={() => setShowAll(true)}>
                顯示其餘 {hiddenCount} 列以修改
              </button>
            )}
            {hiddenCount > 0 && (
              <p className="point-grid__preview-more">
                其餘 {hiddenCount} 列未逐列顯示
                {hiddenErrors > 0 ? `（其中 ${hiddenErrors} 列需修正）` : ''}
                ，加入後可在表格中檢查。
              </p>
            )}
          </>
        )}
      </div>
    </ConfirmBox>,
    document.body,
  )
}
