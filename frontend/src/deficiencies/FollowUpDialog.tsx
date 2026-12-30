import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { FormField } from '../components'
import type { DeficiencyOut, FollowUpOut, InspectionType } from '../sheets'
import { ConfirmBox } from '../ui/ConfirmBox'
import { RequiredMark } from '../ui/Form'
import { Notice } from '../ui/Notice'
import { useModalInert } from '../ui/useModalInert'
import { METHODS, METHOD_LABELS } from './copy'
import { editDraft, readDraft, registerDraft, subscribeDraft } from './drafts'
import { PhotoPicker } from './PhotoPicker'
import type { DeficiencyPhoto, DeficiencyPhotoQueue } from './types'

/** 內業、現場共用的處置表單；SHT-AC74～76 的必填與冪等規則一致。 */
export function FollowUpDialog({
  sheetId,
  deficiency,
  title,
  inspectionType,
  storageKey,
  photos,
  queue,
  writable,
  onSaved,
  onSavedUnreadable,
  onClose,
}: {
  sheetId: string
  deficiency: DeficiencyOut
  title: string
  inspectionType: InspectionType
  storageKey: string
  photos: readonly DeficiencyPhoto[]
  queue?: DeficiencyPhotoQueue
  writable: boolean
  onSaved: (record: FollowUpOut) => void
  /** 已登記但回應讀不懂：由單頁重讀清單核對，不插入半殘紀錄。 */
  onSavedUnreadable: () => void
  onClose: () => void
}) {
  const draft = useSyncExternalStore(subscribeDraft, () =>
    readDraft(storageKey),
  )
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [validated, setValidated] = useState(false)
  const resultErrorId = useId()
  const resultRef = useRef<HTMLInputElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useModalInert(true, root)
  const canImprove = deficiency.allowed_actions.includes('register_improved')
  const canRegister = deficiency.allowed_actions.includes(
    draft.state === 'IMPROVED' ? 'register_improved' : 'register_improving',
  )
  const locked = draft.pending || Boolean(draft.attempt)
  const missing = photos.filter(
    (photo) => photo.status !== 'uploaded' || !photo.photoId,
  )
  const uploaded = photos.filter(
    (photo) => photo.status === 'uploaded' && photo.photoId,
  )
  const disabled = !writable || !canRegister || missing.length > 0
  const disabledReason =
    !writable || !canRegister
      ? '目前無法處理缺失，請確認查驗單狀態與權限。'
      : missing.length
        ? `還有 ${missing.length} 張照片上傳中` +
          (missing.some((photo) => photo.status === 'failed')
            ? '，傳送失敗的照片請手動重送。'
            : '')
        : undefined

  async function confirm() {
    if (disabled || draft.pending) return
    setValidated(true)
    if (!draft.state) {
      resultRef.current?.focus()
      return
    }
    if (!draft.note.trim()) {
      noteRef.current?.focus()
      return
    }
    if (
      draft.state === 'IMPROVED' &&
      !draft.attempt &&
      uploaded.length === 0
    ) {
      root
        ?.querySelector<HTMLButtonElement>(
          '.deficiency-photo-actions button:not(:disabled)',
        )
        ?.focus()
      return
    }
    const record = await registerDraft(
      storageKey,
      sheetId,
      deficiency.id,
      uploaded.map((photo) => photo.photoId!),
    )
    if (!record) return
    if (record === 'unreadable') {
      // 送出的照片都已被伺服器綁定；清掉它們，其餘交給重讀核對。
      queue?.acknowledge(uploaded.map((photo) => photo.key))
      if (alive.current) onSavedUnreadable()
      return
    }
    // 用已被伺服器綁定的 receipt 清理佇列，避免同時新上傳的照片被清掉。
    queue?.acknowledge(
      uploaded
        .filter((photo) => record.photos.includes(photo.photoId!))
        .map((photo) => photo.key),
    )
    if (alive.current) onSaved(record)
  }

  return createPortal(
    <div
      className="deficiency-modal"
      ref={setRoot}
      onKeyDown={(event) => {
        if (event.key !== 'Tab' || !root) return
        const controls = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not([hidden]):not(:disabled),' +
              ' textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
          ),
        )
        const first = controls[0]
        const last = controls.at(-1)
        const focused = document.activeElement as HTMLElement | null
        if (
          event.shiftKey &&
          (focused === first || !controls.includes(focused!))
        ) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }}
    >
      <ConfirmBox
        modal
        asForm
        noValidate
        role="dialog"
        title={`處理缺失：${title}`}
        initialFocus="heading"
        confirmLabel="確認登記"
        busy={draft.pending}
        confirmDisabled={disabled}
        confirmDisabledReason={disabledReason}
        onConfirm={confirm}
        onCancel={onClose}
      >
        <p className="deficiency-description">{deficiency.description}</p>
        {draft.error && <Notice variant="error">{draft.error}</Notice>}
        {draft.attempt && !draft.pending && (
          <p>請先再按「確認登記」，再登記新的處置。</p>
        )}
        <fieldset
          disabled={locked}
          className="deficiency-result-options"
          aria-describedby={
            validated && !draft.state ? resultErrorId : undefined
          }
        >
          {/* 必填標記沿用全站慣例：紅色 *，輔助科技仍讀到「必填」（#1000）。 */}
          <legend>
            結果
            <RequiredMark announce />
          </legend>
          <label>
            <input
              type="radio"
              name="follow-up-state"
              ref={resultRef}
              aria-invalid={validated && !draft.state ? true : undefined}
              checked={draft.state === 'IMPROVING'}
              onChange={() => editDraft(storageKey, { state: 'IMPROVING' })}
            />
            改善中
          </label>
          {canImprove ? (
            <label>
              <input
                type="radio"
                name="follow-up-state"
                checked={draft.state === 'IMPROVED'}
                onChange={() => editDraft(storageKey, { state: 'IMPROVED' })}
              />
              已改善
            </label>
          ) : (
            <p>已改善要由工程師確認</p>
          )}
          {validated && !draft.state && (
            <p
              className="deficiency-field-error"
              id={resultErrorId}
              role="alert"
            >
              請選擇結果
            </p>
          )}
        </fieldset>
        <FormField label="處置方式（選填）">
          {(control) => (
            <select
              {...control}
              value={draft.method}
              disabled={locked}
              onChange={(event) => {
                const method = METHODS[inspectionType].find(
                  (value) => value === event.target.value,
                )
                editDraft(storageKey, { method: method ?? '' })
              }}
            >
              <option value="">不指定</option>
              {METHODS[inspectionType].map((method) => (
                <option key={method} value={method}>
                  {METHOD_LABELS[method]}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <FormField
          label="說明"
          required
          error={validated && !draft.note.trim() ? '請填寫說明' : undefined}
        >
          {(control) => (
            <textarea
              {...control}
              required
              rows={3}
              placeholder={
                inspectionType === 'INTAKE'
                  ? '例：已通知廠商換貨，待補送後複查'
                  : inspectionType === 'BUILD'
                    ? '例：已重新鎖固並確認符合標準'
                    : '例：已修復接頭，待重新測試'
              }
              ref={noteRef}
              value={draft.note}
              disabled={locked}
              onChange={(event) =>
                editDraft(storageKey, { note: event.target.value })
              }
            />
          )}
        </FormField>
        <PhotoPicker
          sheetId={sheetId}
          deficiencyId={deficiency.id}
          pointId={deficiency.point_id}
          itemTitle={title}
          queue={queue}
          photos={photos}
          locked={locked || !writable || !canRegister}
          required={draft.state === 'IMPROVED'}
        />
      </ConfirmBox>
    </div>,
    document.body,
  )
}
