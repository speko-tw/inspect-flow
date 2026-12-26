import { useState } from 'react'
import type { SheetPoint } from '../../sheets'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { SheetEditBoundary } from './SheetEditBoundary'
import { Notice } from '../../ui/Notice'
import { correctFieldResult } from '../api'

/** SHT-R47：完成後只更正實測與說明，判定及嚴重度維持原值。 */
export function SheetPointCorrection({
  sheetId,
  point,
  onCancel,
  onSaved,
}: {
  sheetId: string
  point: SheetPoint
  onCancel: () => void
  onSaved: () => void
}) {
  const result = point.result!
  const isNa = result.outcome === 'NA'
  const [text, setText] = useState(
    (isNa ? result.na_reason : result.comment) ?? '',
  )
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(result.measurements.map((m) => [m.field_id, m.value])),
  )
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const dirty =
    text !== ((isNa ? result.na_reason : result.comment) ?? '') ||
    reason !== '' ||
    result.measurements.some((m) => values[m.field_id] !== m.value)
  async function save() {
    if (busy) return
    if (!reason.trim()) {
      setError('請填寫更正原因。')
      return
    }
    const changed =
      text !== ((isNa ? result.na_reason : result.comment) ?? '') ||
      result.measurements.some((m) => values[m.field_id] !== m.value)
    if (!changed) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    setBusy(true)
    setError('')
    try {
      await correctFieldResult(sheetId, point.point_id, {
        expected_revision: result.revision,
        ...(isNa ? { na_reason: text || null } : { comment: text || null }),
        measurements: result.measurements.map((m) => ({
          field_id: m.field_id,
          value: values[m.field_id],
        })),
        reason: reason.trim(),
      })
      onSaved()
    } catch {
      setError('無法儲存更正，請檢查內容或重新載入後再試。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SheetEditBoundary dirty={dirty}>
      <>
        <div hidden={discarding} inert={discarding || undefined}>
          <ConfirmBox
            modal
            role="dialog"
            asForm
            title="更正這一項"
            confirmLabel="儲存更正"
            busy={busy}
            onCancel={() => {
              if (dirty) setDiscarding(true)
              else onCancel()
            }}
            onConfirm={save}
          >
            <p>{point.title}；判定與嚴重度不變。更正會留下紀錄。</p>
            {error && <Notice variant="error">{error}</Notice>}
            {result.measurements.map((m) => (
              <label key={m.field_id}>
                {point.measurement_fields.find(
                  (f) => f.field_id === m.field_id,
                )?.name ?? '實測值'}
                <input
                  disabled={busy}
                  value={values[m.field_id]}
                  onChange={(e) =>
                    setValues({ ...values, [m.field_id]: e.target.value })
                  }
                />
              </label>
            ))}
            <label>
              {isNa ? '不適用原因' : '備註'}
              <textarea
                disabled={busy}
                maxLength={500}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <label>
              更正原因（必填）
              <textarea
                disabled={busy}
                required
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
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
      </>
    </SheetEditBoundary>
  )
}
