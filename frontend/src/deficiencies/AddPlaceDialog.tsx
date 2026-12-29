import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FormField } from '../components'
import { HttpError } from '../http'
import { deficienciesApi, type DeficiencyOut, type Severity } from '../sheets'
import { ConfirmBox } from '../ui/ConfirmBox'
import { RequiredMark } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { useModalInert } from '../ui/useModalInert'
import {
  attemptFor,
  clearAddPlaceDraft,
  readAddPlaceDraft,
  writeAddPlaceDraft,
  type AddPlaceDraft,
} from './addPlaceDraft'
import { SEVERITY_LABELS } from './copy'
import {
  isDeficiencyOut,
  isUnreadableWrite,
  readWritten,
} from '../sheets/writeGuard'

const SEVERITIES: Severity[] = ['MINOR', 'MODERATE', 'SEVERE']

const UNCERTAIN_TEXT =
  '還不確定有沒有登記到。內容已鎖住，請再按一次「確認新增」，' +
  '系統會用同一筆請求確認，不會重複登記。'

/**
 * 「新增另一處缺失」（SHT-R74）：同一個檢查項目的另一個位置也不合格時登記。
 * 只能選已經有不符合結果的檢查項目。輸入與冪等鍵跨「取消再開」保留；
 * 結果不明（逾時、斷線、5xx）時鎖住內容、鍵不換，只能原鍵重送確認，
 * 避免伺服器已建立、畫面又換鍵再送而多出一筆（缺失只增不刪）。
 */
export function AddPlaceDialog({
  userId,
  sheetId,
  choices,
  onSaved,
  onSavedUnreadable,
  onClose,
}: {
  userId: string
  sheetId: string
  /** 可選的檢查項目（已有缺失的那些）。 */
  choices: ReadonlyArray<{ pointId: string; label: string }>
  onSaved: (created: DeficiencyOut) => void
  /** 已寫入但回應讀不懂：由單頁重讀清單核對，不插入半殘資料。 */
  onSavedUnreadable: () => void
  onClose: () => void
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [form, setForm] = useState<AddPlaceDraft>(() => {
    const stored = readAddPlaceDraft(
      userId,
      sheetId,
      choices[0]?.pointId ?? '',
    )
    return choices.some((choice) => choice.pointId === stored.pointId)
      ? stored
      : { ...stored, pointId: choices[0]?.pointId ?? '' }
  })
  const [validated, setValidated] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  const severityError = useId()
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useModalInert(true, root)
  const { pointId, placeNote, description, severity, uncertain } = form
  const locked = busy || uncertain

  function edit(change: Partial<AddPlaceDraft>) {
    if (locked) return
    // 內容一改，上一次送出但未確認的請求（鍵與內容）就不再適用。
    const next = { ...form, ...change, attempt: undefined }
    setForm(next)
  }

  /** 取消：沒送出過的輸入直接丟掉；結果不明的請求保留，之後仍要確認。 */
  function cancel() {
    if (!form.attempt) clearAddPlaceDraft(userId, sheetId)
    onClose()
  }

  async function confirm() {
    if (busy) return
    setValidated(true)
    if (!pointId || !description.trim() || !severity) return
    setBusy(true)
    setError('')
    const attempt = attemptFor(form, {
      description: description.trim(),
      severity,
      place_note: placeNote.trim() || null,
    })
    // 先把鍵記下來：之後不論畫面關閉或結果不明，都用同一把鍵確認。
    writeAddPlaceDraft(userId, sheetId, { ...form, attempt })
    try {
      const created = await deficienciesApi.create(
        sheetId,
        attempt.pointId,
        attempt.body,
        attempt.key,
      )
      clearAddPlaceDraft(userId, sheetId)
      if (!alive.current) return
      const read = readWritten(created, isDeficiencyOut)
      if (read.kind === 'ok') onSaved(read.value)
      else onSavedUnreadable()
    } catch (cause) {
      if (isUnreadableWrite(cause)) {
        // 伺服器已寫入，只是回應讀不懂：不說失敗，也不再送。
        clearAddPlaceDraft(userId, sheetId)
        if (alive.current) onSavedUnreadable()
        return
      }
      const rejected =
        cause instanceof HttpError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 401 &&
        cause.code !== 'deficiency.idempotency_conflict'
      const next: AddPlaceDraft = rejected
        ? { ...form, attempt: undefined, uncertain: false }
        : { ...form, attempt, uncertain: true }
      writeAddPlaceDraft(userId, sheetId, next)
      if (alive.current) {
        setForm(next)
        setError(
          rejected
            ? '沒有登記成功，輸入仍保留。請確認欄位與連線後再按一次「確認新增」。'
            : UNCERTAIN_TEXT,
        )
      }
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
        onCancel={cancel}
      >
        {(error || uncertain) && (
          <Notice variant="error">
            {error ||
              (form.expired
                ? `這是超過一天前送出的請求。${UNCERTAIN_TEXT}`
                : UNCERTAIN_TEXT)}
          </Notice>
        )}
        <FormField label="檢查項目" required>
          {(control) => (
            <select
              {...control}
              value={pointId}
              disabled={locked}
              onChange={(event) => edit({ pointId: event.target.value })}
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
              disabled={locked}
              placeholder="例：東側第 2 跨"
              onChange={(event) => edit({ placeNote: event.target.value })}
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
              disabled={locked}
              onChange={(event) => edit({ description: event.target.value })}
            />
          )}
        </FormField>
        <fieldset
          disabled={locked}
          className="deficiency-result-options"
          aria-describedby={validated && !severity ? severityError : undefined}
        >
          <legend>
            嚴重度
            <RequiredMark announce />
          </legend>
          {SEVERITIES.map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="add-place-severity"
                checked={severity === value}
                onChange={() => edit({ severity: value })}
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
