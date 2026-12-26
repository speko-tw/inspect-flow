import { useRef, useState } from 'react'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { SheetEditBoundary } from './SheetEditBoundary'
import { Notice } from '../../ui/Notice'
import { PhotoReplacementEditor } from '../results/PhotoReplacementEditor'
import type { FieldPhotoReplacementDraft } from '../results/PhotoReplacementEditor'
import { replaceFieldPhoto } from '../results/photoCorrectionsApi'
import type { PreparedFieldPhotoReplacement } from '../results/photoCorrectionsApi'
import { newIdempotencyKey } from './imageEdit'
import type { FieldPhoto } from './types'

/** AC93.22：原因與位元組固定後才送出；失敗重試沿用同一冪等鍵。 */
export function SheetPhotoReplacement({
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
  const [draft, setDraft] = useState<FieldPhotoReplacementDraft | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [editStarted, setEditStarted] = useState(false)
  const dirty = editStarted || Boolean(draft) || reason !== ''
  const pending = useRef<PreparedFieldPhotoReplacement | null>(null)
  async function save() {
    if (busy || !draft || !reason.trim()) return
    if (!pending.current)
      pending.current = {
        ...draft,
        key: newIdempotencyKey(),
        reason: reason.trim(),
      }
    setBusy(true)
    setError('')
    try {
      await replaceFieldPhoto(sheetId, photo.id, pending.current)
      onSaved()
    } catch {
      setError('換照片失敗，請再試一次；不會重複建立這次更正。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SheetEditBoundary dirty={dirty}>
      <>
        <div
          className="sheet-photo-replacement-flow"
          hidden={discarding}
          inert={discarding || undefined}
        >
          <div
            onChangeCapture={(event) => {
              const target = event.target
              if (
                target instanceof HTMLInputElement &&
                target.type === 'file' &&
                target.files?.length
              )
                setEditStarted(true)
            }}
          >
            {/* 編修器自帶預覽與上一步，保持掛載才不會遺失影像。 */}
            <PhotoReplacementEditor
              taskId={sheetId}
              photo={photo}
              saving={busy}
              onCancel={() => {
                if (dirty) setDiscarding(true)
                else onCancel()
              }}
              onPrepared={(value) => {
                pending.current = null
                setDraft(value)
              }}
            />
          </div>
          {draft && (
            <ConfirmBox
              role="group"
              asForm
              title="確認替換現場版照片"
              confirmLabel="確認更正"
              confirmDisabled={!reason.trim()}
              busy={busy}
              onCancel={() => setDiscarding(true)}
              onConfirm={save}
            >
              <p>更正會留下紀錄，已核發報告不變。</p>
              {error && <Notice variant="error">{error}</Notice>}
              <label>
                更正原因（必填）
                <textarea
                  disabled={busy}
                  required
                  maxLength={200}
                  value={reason}
                  onChange={(e) => {
                    pending.current = null
                    setReason(e.target.value)
                  }}
                />
              </label>
            </ConfirmBox>
          )}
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
      </>
    </SheetEditBoundary>
  )
}
