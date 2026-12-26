import { useState } from 'react'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { correctPhotoCaption } from '../results/photoCorrectionsApi'
import { SheetCorrectionHelp } from './SheetCorrectionHelp'
import { SheetEditBoundary } from './SheetEditBoundary'
import type { FieldPhoto } from './types'

/** SHT-R47：單張照片說明獨立更正，避免與結果寫入組成部分成功。 */
export function SheetPhotoCaptionCorrection({
  sheetId,
  photo,
  onCancel,
  onSaved,
}: {
  sheetId: string
  photo: FieldPhoto
  onCancel: () => void
  onSaved: () => void
}) {
  const [caption, setCaption] = useState(photo.caption ?? '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [error, setError] = useState('')
  const changed = (caption.trim() || null) !== photo.caption
  const dirty = changed || reason !== ''
  async function save() {
    if (busy || !changed) return
    if (!reason.trim()) {
      setError('請填寫更正原因。')
      return
    }
    setBusy(true)
    setError('')
    try {
      await correctPhotoCaption(sheetId, photo.id, {
        expected_caption: photo.caption,
        caption: caption.trim() || null,
        reason: reason.trim(),
      })
      onSaved()
    } catch {
      setError('無法更正照片說明，請檢查內容或重新載入後再試。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SheetEditBoundary dirty={dirty}>
      <div hidden={discarding} inert={discarding || undefined}>
        <ConfirmBox
          modal
          role="dialog"
          asForm
          title="更正照片說明"
          confirmLabel="確認更正"
          confirmDisabled={!changed}
          busy={busy}
          onCancel={() => {
            if (dirty) setDiscarding(true)
            else onCancel()
          }}
          onConfirm={save}
        >
          <SheetCorrectionHelp />
          {error && <Notice variant="error">{error}</Notice>}
          <label>
            照片說明（選填）
            <textarea
              value={caption}
              placeholder="例：示範倉庫西側"
              maxLength={500}
              disabled={busy}
              onChange={(event) => setCaption(event.target.value)}
            />
          </label>
          <label>
            更正原因（必填）
            <textarea
              value={reason}
              maxLength={200}
              required
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </ConfirmBox>
      </div>
      {discarding && (
        <ConfirmBox
          modal
          role="dialog"
          title="修改尚未儲存"
          cancelLabel="繼續編輯"
          confirmLabel="捨棄變更"
          variant="danger"
          onCancel={() => setDiscarding(false)}
          onConfirm={onCancel}
        >
          <p>這次的修改尚未儲存，要捨棄嗎？</p>
        </ConfirmBox>
      )}
    </SheetEditBoundary>
  )
}
