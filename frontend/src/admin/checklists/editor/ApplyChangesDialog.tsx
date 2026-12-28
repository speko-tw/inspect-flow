import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChecklistPreview } from '../../../sheets'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { Notice } from '../../../ui/Notice'
import { useModalInert } from '../../../ui/useModalInert'

const CHANGE_LABELS = {
  TEXT_ONLY: '文字更新，保留結果與照片',
  STANDARD: '標準值變動，可選是否重新查核',
  STRUCTURAL: '實測欄、單位或照片需求變動，一律重新查核',
  REMOVED: '移除項目，舊紀錄留作歷史',
  ADDED: '新增項目，尚未填寫',
}

/** 儲存前先列出影響張數，明確選擇是否更新未完成單（SHT-AC48）。 */
export function ApplyChangesDialog({
  preview,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  preview: ChecklistPreview
  busy: boolean
  error: string
  onCancel: () => void
  onConfirm: (apply: boolean, reinspect?: boolean) => void
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  useModalInert(true, root)
  const [apply, setApply] = useState<boolean | null>(null)
  const [reinspect, setReinspect] = useState<boolean | null>(null)
  const standard = preview.open_sheets.some((sheet) =>
    sheet.points.some(
      (point) => point.change === 'STANDARD' && point.has_result,
    ),
  )
  const changeSummary = (
    Object.keys(CHANGE_LABELS) as Array<keyof typeof CHANGE_LABELS>
  )
    .map(
      (change) =>
        [
          change,
          preview.open_sheets.filter((sheet) =>
            sheet.points.some((point) => point.change === change),
          ).length,
        ] as const,
    )
    .filter(([, sheets]) => sheets > 0)
  const missing = apply === null || (apply && standard && reinspect === null)
  return createPortal(
    <ConfirmBox
      modal
      role="dialog"
      rootRef={setRoot}
      title="未完成的查驗單要一起更新嗎？"
      confirmLabel="儲存檢查表"
      cancelLabel="繼續編輯"
      busy={busy}
      confirmDisabled={busy || missing}
      confirmDisabledReason={
        missing ? '請先選擇是否套用與重新查核。' : undefined
      }
      onCancel={onCancel}
      onConfirm={() => {
        if (!missing)
          onConfirm(
            apply!,
            apply && standard ? (reinspect ?? undefined) : undefined,
          )
      }}
    >
      <p>有 {preview.open_sheets.length} 張未完成的查驗單會受影響。</p>
      <p>已完成的 {preview.completed_sheet_count} 張查驗單一律不動。</p>
      {/* 先看會發生什麼：每一種變動各影響幾張單，再選要不要套用。 */}
      {!!preview.draft_count && (
        // 重新查核會把已暫存、還沒送出的草稿標成歷史，要重填：先講清楚。
        <p>
          其中有 {preview.draft_count} 項暫存草稿，重新查核時會標成歷史紀錄，
          要重新填。
        </p>
      )}
      <ul className="checklist-impact-summary" aria-label="這次修改的影響">
        {changeSummary.map(([change, sheets]) => (
          <li key={change}>
            {CHANGE_LABELS[change]}：{sheets} 張
          </li>
        ))}
      </ul>
      <fieldset className="checklist-choices">
        <legend>套用範圍（必填）</legend>
        <label>
          <input
            type="radio"
            name="apply"
            checked={apply === false}
            onChange={() => setApply(false)}
          />
          只改檢查表，現有查驗單不動
        </label>
        <label>
          <input
            type="radio"
            name="apply"
            checked={apply === true}
            onChange={() => setApply(true)}
          />
          一起更新未完成的查驗單
        </label>
      </fieldset>
      {apply && standard && (
        <fieldset className="checklist-choices">
          <legend>標準值有變且已填結果的項目，要重新查核嗎？</legend>
          <label>
            <input
              type="radio"
              name="reinspect"
              checked={reinspect === true}
              onChange={() => setReinspect(true)}
            />
            重新查核，舊結果、照片與草稿留作歷史
          </label>
          <label>
            <input
              type="radio"
              name="reinspect"
              checked={reinspect === false}
              onChange={() => setReinspect(false)}
            />
            保留結果，只更新標準值
          </label>
        </fieldset>
      )}
      <p>
        實測欄、單位或照片張數有變的項目一律重新查核，
        不受上面的標準值選擇影響。舊結果不會消失。
      </p>
      <details>
        <summary>查看受影響的查驗單</summary>
        <ul>
          {preview.open_sheets.map((sheet) => (
            <li key={sheet.id}>
              {sheet.name}
              <ul>
                {[...new Set(sheet.points.map((point) => point.change))].map(
                  (change) => (
                    <li key={change}>{CHANGE_LABELS[change]}</li>
                  ),
                )}
              </ul>
            </li>
          ))}
        </ul>
      </details>
      {error && <Notice variant="error">{error}</Notice>}
    </ConfirmBox>,
    document.body,
  )
}
