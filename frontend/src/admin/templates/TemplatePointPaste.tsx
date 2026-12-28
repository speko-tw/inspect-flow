import { newIdempotencyKey } from '../../field/uploadQueue/idempotencyKey'
import { useState } from 'react'

import type { InspectionPoint } from './api'
import { MAX_INSPECTION_POINTS, rowToPoint } from './batchRows'
import { PastePreviewDialog } from './PastePreviewDialog'
import './PointGrid.css'

/** 舊式檢查項目編輯器沿用共用貼上預覽；不覆蓋既有檢查項目或其穩定身分。 */
export function TemplatePointPaste({
  count,
  disabled,
  onAppend,
}: {
  count: number
  disabled: boolean
  onAppend: (points: InspectionPoint[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  return (
    <>
      <button
        type="button"
        disabled={disabled || count >= MAX_INSPECTION_POINTS}
        onClick={() => setOpen(true)}
      >
        貼上表格資料
      </button>
      {count >= MAX_INSPECTION_POINTS && (
        <p>最多 200 個檢查項目，無法再加入。</p>
      )}
      {open && !disabled && (
        <PastePreviewDialog
          text={text}
          currentCount={count}
          strip
          requireValid
          onTextChange={setText}
          onCancel={() => {
            setText('')
            setOpen(false)
          }}
          onConfirm={(parsed) => {
            onAppend(
              parsed.rows.map((row, index) =>
                rowToPoint(
                  {
                    ...row,
                    id: newIdempotencyKey(),
                  },
                  count + index + 1,
                ),
              ),
            )
            setText('')
            setOpen(false)
          }}
        />
      )}
    </>
  )
}
