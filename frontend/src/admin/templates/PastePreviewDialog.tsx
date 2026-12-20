import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from 'react'
import { createPortal } from 'react-dom'

import { ConfirmBox } from '../../ui/ConfirmBox'
import { FieldError } from '../../ui/Form'
import { useModalInert } from '../../ui/useModalInert'
import {
  MAX_INSPECTION_POINTS,
  parseBatchRows,
  type BatchRowIssue,
  type ParsedBatch,
  type PointJudgment,
} from './batchRows'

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
}: {
  text: string
  /** 表格目前已有的項次數，用來判斷加入後是否超過上限。 */
  currentCount: number
  strip: boolean
  onTextChange: (text: string) => void
  onCancel: () => void
  onConfirm: (parsed: ParsedBatch) => void
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useModalInert(true, root)
  useEffect(() => {
    area.current?.focus({ preventScroll: true })
  }, [])

  const parsed = useMemo(
    () => (text.trim() ? parseBatchRows(text) : null),
    [text],
  )
  const issues = useMemo(() => (parsed ? groupIssues(parsed) : []), [parsed])
  const overLimit = Boolean(
    parsed && currentCount + parsed.rows.length > MAX_INSPECTION_POINTS,
  )
  const errorRows = issues.filter((entry) => entry.errors.length).length
  const warningRows = issues.filter(
    (entry) => !entry.errors.length && entry.warnings.length,
  ).length
  const shown = parsed?.rows.slice(0, PASTE_PREVIEW_LIMIT) ?? []
  const hiddenCount = (parsed?.rows.length ?? 0) - shown.length
  const hiddenErrors = issues
    .slice(PASTE_PREVIEW_LIMIT)
    .filter((entry) => entry.errors.length).length

  let disabledReason: string | undefined
  if (!parsed) disabledReason = '請先貼上或輸入表格資料。'
  else if (parsed.parseError) {
    disabledReason = '資料格式無法解析，請修正後再加入。'
  } else if (!parsed.rows.length) disabledReason = '沒有可加入的列。'
  else if (overLimit) {
    disabledReason = `加入後超過 ${MAX_INSPECTION_POINTS} 個項次，請減少列數後再貼上。`
  }

  function handleTextareaPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData('text/plain')
    if (!pasted) return
    event.preventDefault()
    onTextChange(pasted)
  }

  return createPortal(
    <ConfirmBox
      confirmDisabled={Boolean(disabledReason)}
      confirmDisabledReason={disabledReason}
      confirmLabel={strip ? '加入項次' : '加入表格'}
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
          欄位順序：項次名稱、判定（無／文字／數值）、標準內容、單位、照片至少、說明。Tab
          優先解析為 TSV；沒有 Tab 時解析 CSV。
        </p>
        <textarea
          ref={area}
          aria-label="貼上表格資料內容"
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          onPaste={handleTextareaPaste}
        />
        {parsed && (
          <>
            <FieldError>{parsed.parseError}</FieldError>
            <div className="point-grid__paste-summary">
              <strong>將加入 {parsed.rows.length} 列</strong>
              <span>
                偵測格式：
                {parsed.format === 'tsv' ? 'Tab 分隔' : '逗號分隔 CSV'}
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
                加入後超過 {MAX_INSPECTION_POINTS} 個項次，請減少列數後再貼上。
              </FieldError>
            )}
            <ol className="point-grid__preview-rows">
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
