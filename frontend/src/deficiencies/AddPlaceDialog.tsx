import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FormField } from '../components'
import { deficienciesApi, type DeficiencyOut, type Severity } from '../sheets'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { useModalInert } from '../ui/useModalInert'
import { newIdempotencyKey } from '../field/uploadQueue/idempotencyKey'
import { SEVERITY_LABELS } from './copy'

const SEVERITIES: Severity[] = ['MINOR', 'MODERATE', 'SEVERE']

/**
 * 「新增另一處缺失」（SHT-R74）：同一個檢查項目的另一個位置也不合格時登記。
 * 只能選已經有不符合結果的檢查項目；每次開啟用同一把冪等鍵，連按或重送不會重複登記。
 */
export function AddPlaceDialog({
  sheetId,
  choices,
  onSaved,
  onClose,
}: {
  sheetId: string
  /** 可選的檢查項目（已有缺失的那些）。 */
  choices: ReadonlyArray<{ pointId: string; label: string }>
  onSaved: (created: DeficiencyOut) => void
  onClose: () => void
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [pointId, setPointId] = useState(choices[0]?.pointId ?? '')
  const [placeNote, setPlaceNote] = useState('')
  const [description, setDescription] = useState('')
  const [severity, setSeverity] = useState<Severity | ''>('')
  const [validated, setValidated] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = useRef(newIdempotencyKey())
  const alive = useRef(true)
  const severityError = useId()
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useModalInert(true, root)

  async function confirm() {
    if (busy) return
    setValidated(true)
    if (!pointId || !description.trim() || !severity) return
    setBusy(true)
    setError('')
    try {
      const created = await deficienciesApi.create(
        sheetId,
        pointId,
        {
          description: description.trim(),
          severity,
          place_note: placeNote.trim() || null,
        },
        key.current,
      )
      if (alive.current) onSaved(created)
    } catch {
      if (alive.current)
        setError(
          '沒有登記成功，輸入仍保留。請確認連線後再按一次「確認新增」。',
        )
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return createPortal(
    <div className="deficiency-modal" ref={setRoot}>
      <ConfirmBox
        modal
        asForm
        noValidate
        role="dialog"
        title="新增另一處缺失"
        initialFocus="heading"
        confirmLabel="確認新增"
        busy={busy}
        onConfirm={confirm}
        onCancel={onClose}
      >
        {error && <Notice variant="error">{error}</Notice>}
        <FormField label="檢查項目" required>
          {(control) => (
            <select
              {...control}
              value={pointId}
              disabled={busy}
              onChange={(event) => setPointId(event.target.value)}
            >
              {choices.map((choice) => (
                <option key={choice.pointId} value={choice.pointId}>
                  {choice.label}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <FormField label="位置說明（選填）">
          {(control) => (
            <input
              {...control}
              value={placeNote}
              disabled={busy}
              placeholder="例：東側第 2 跨"
              onChange={(event) => setPlaceNote(event.target.value)}
            />
          )}
        </FormField>
        <FormField
          label="不符合說明"
          required
          error={validated && !description.trim() ? '請填寫說明' : undefined}
        >
          {(control) => (
            <textarea
              {...control}
              rows={3}
              value={description}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </FormField>
        <fieldset
          disabled={busy}
          className="deficiency-result-options"
          aria-describedby={validated && !severity ? severityError : undefined}
        >
          <legend>嚴重度（必填）</legend>
          {SEVERITIES.map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="add-place-severity"
                checked={severity === value}
                onChange={() => setSeverity(value)}
              />
              {SEVERITY_LABELS[value]}
            </label>
          ))}
          {validated && !severity && (
            <p className="deficiency-field-error" id={severityError}>
              請選擇嚴重度
            </p>
          )}
        </fieldset>
      </ConfirmBox>
    </div>,
    document.body,
  )
}
