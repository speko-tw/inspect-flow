import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { HttpError } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { fieldErrorMessage, mapFieldErrors } from '../../ui/fieldErrors'
import type { UnsavedNavigationGuard } from '../../ui/navigation'
import { revealElement } from '../../ui/reveal'
import { identityText, timeText } from './ResultHistory'
import { blockImeEnter, useSubmitGuard } from '../../ui/submitGuard'
import {
  correctResult,
  registerFollowUp,
  readHistory,
  type FollowUp,
  uploadFollowUpPhoto,
  type Point,
} from './api'

type Upload = { file: File; key: string; id?: string }
/** 路由只支援一個 blocker，結果草稿沿用任務頁的共同防護。 */
export type ResultNavigation = {
  navigationGuard: UnsavedNavigationGuard
  onDirtyChange: (dirty: boolean) => void
}

type Props = ResultNavigation & {
  taskId: string
  point: Point
  mode: 'follow-up' | 'correction'
  onCancel: () => void
  onSaved: () => void
}

/** CMV-R11、R13：更正與複查採分開表單，保護草稿並就近顯示欄位錯誤。 */
export function ResultEditor({
  taskId,
  point,
  mode,
  onCancel,
  onSaved,
  navigationGuard,
  onDirtyChange,
}: Props) {
  const correction = mode === 'correction'
  const result = point.result!
  const [outcome, setOutcome] = useState('')
  const [note, setNote] = useState('')
  const [comment, setComment] = useState(
    result.outcome === 'NA'
      ? (result.na_reason ?? '')
      : (result.comment ?? ''),
  )
  const [measurements, setMeasurements] = useState(
    point.measurement_fields.map((field) => ({
      field_id: field.id,
      value:
        result.measurements.find((value) => value.field_id === field.id)
          ?.value ?? '',
    })),
  )
  const [reason, setReason] = useState('')
  const [uploads, setUploads] = useState<Upload[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [lastFollowUp, setLastFollowUp] = useState<FollowUp | null>(null)
  useEffect(() => {
    if (correction || !result.follow_up?.count) return
    let active = true
    void readHistory<FollowUp>(
      `/inspection-tasks/${taskId}/results/${point.point_id}/follow-ups`,
    ).then(
      (entries) => {
        if (active)
          setLastFollowUp(
            entries.sort(
              (a, b) =>
                b.created_at.localeCompare(a.created_at) ||
                b.id.localeCompare(a.id),
            )[0] ?? null,
          )
      },
      () => {
        /* 詳情仍保留歷程載入錯誤與重試入口。 */
      },
    )
    return () => {
      active = false
    }
  }, [correction, taskId, point.point_id, result.follow_up?.count])
  const form = useRef<HTMLFormElement>(null)
  const guard = useSubmitGuard()
  const pendingErrorFocus = useRef(false)
  const [initial] = useState(() => JSON.stringify({ comment, measurements }))
  const contentChanged = JSON.stringify({ comment, measurements }) !== initial
  const dirty = correction
    ? contentChanged || Boolean(reason)
    : Boolean(outcome || note || uploads.length)
  useLayoutEffect(() => {
    // CMV-R19：父層的單一 blocker 同時保護結果與規劃草稿。
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])
  const leave = navigationGuard
  const confirmation = discard || leave.pending

  useEffect(() => {
    // 只在送出失敗時移焦；輸入清除錯誤不能跳到下一個未修正欄位。
    if (!pendingErrorFocus.current) return
    pendingErrorFocus.current = false
    const first = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    )
    if (first) {
      revealElement(first.closest('.admin-results-field'))
      first.focus({ preventScroll: true })
    }
  }, [errors])

  function clear(key: string) {
    setErrors((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    setError('')
  }

  function fieldError(key: string) {
    return errors[key] ? (
      <p className="field-error" id={`result-error-${key}`}>
        {errors[key]}
      </p>
    ) : null
  }

  function attributes(key: string) {
    return {
      'aria-invalid': Boolean(errors[key]),
      'aria-describedby': errors[key] ? `result-error-${key}` : undefined,
    }
  }

  async function save() {
    if (correction && !contentChanged) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    if (!guard.enter()) return
    const invalid: Record<string, string> = {}
    if (!correction) {
      if (!outcome) invalid.outcome = '請選擇複查結果。'
      if (!note.trim()) invalid.note = '請填寫說明。'
      if (outcome === 'IMPROVED' && !uploads.length) {
        invalid.photo_ids = '已改善必須附至少一張改善照片。'
      }
    } else {
      if (result.outcome !== 'PASS' && !comment.trim()) {
        invalid.comment =
          result.outcome === 'NA' ? '請填寫不適用原因。' : '請填寫註解。'
      }
      const numericChanged = point.measurement_fields.some(
        (field, index) =>
          field.field_type === 'number' &&
          measurements[index].value !==
            (result.measurements.find((value) => value.field_id === field.id)
              ?.value ?? ''),
      )
      if (numericChanged && !reason.trim()) {
        invalid.reason = '更正數字實測值時，請填寫更正原因。'
      }
    }
    pendingErrorFocus.current = true
    setErrors(invalid)
    setError('')
    if (Object.keys(invalid).length) {
      guard.leave()
      return
    }
    const changedMeasurements = measurements.filter(
      (entry) =>
        entry.value !==
        (result.measurements.find((old) => old.field_id === entry.field_id)
          ?.value ?? ''),
    )
    setBusy(true)
    try {
      if (correction) {
        await correctResult(taskId, point.point_id, {
          expected_revision: result.revision,
          ...(result.outcome === 'NA' ? { na_reason: comment } : { comment }),
          measurements: changedMeasurements,
          reason,
        })
      } else {
        // CMV-R13：上傳成功的識別留在草稿；登記失敗重試不重傳照片。
        const saved = [...uploads]
        for (let index = 0; index < saved.length; index += 1) {
          const upload = saved[index]
          if (!upload.id) {
            const photo = await uploadFollowUpPhoto(
              taskId,
              point.point_id,
              upload.file,
              upload.key,
            )
            saved[index] = { ...upload, id: photo.id }
            setUploads([...saved])
          }
        }
        await registerFollowUp(taskId, point.point_id, {
          outcome,
          note,
          photo_ids: saved.map((photo) => photo.id!),
        })
      }
      onSaved()
    } catch (caught) {
      if (caught instanceof HttpError && caught.fields?.length) {
        const mapped = mapFieldErrors(caught.fields, [
          { path: '/outcome', key: 'outcome' },
          { path: '/note', key: 'note' },
          { path: '/photo_ids', key: 'photo_ids' },
          { path: '/comment', key: 'comment' },
          { path: '/na_reason', key: 'comment' },
          { path: '/reason', key: 'reason' },
          ...changedMeasurements.map((entry, index) => ({
            path: `/measurements/${index}/value`,
            key: `measure-${measurements.findIndex(
              (field) => field.field_id === entry.field_id,
            )}`,
          })),
          ...uploads.map((_, index) => ({
            path: `/photo_ids/${index}`,
            key: 'photo_ids',
          })),
        ])
        pendingErrorFocus.current = true
        setErrors(
          Object.fromEntries(
            Object.entries(mapped.errors).map(([key, code]) => [
              key,
              fieldErrorMessage(code),
            ]),
          ),
        )
        if (mapped.unmatched.length) setError('資料不符合規則，請檢查欄位。')
      } else if (
        caught instanceof HttpError &&
        caught.code === 'inspection_result.correction_unchanged'
      ) {
        setError('內容沒有變動，不需要儲存。')
      } else {
        setError(
          caught instanceof HttpError && caught.status === 409
            ? '任務或結果已變更。請保留內容，返回結果清單重新載入後再試。'
            : '儲存失敗，請檢查照片與輸入內容後再試。',
        )
      }
    } finally {
      setBusy(false)
      guard.leave()
    }
  }

  const latest = result.follow_up?.latest
  return (
    <section aria-label={correction ? '更正結果' : '登記改善複查'}>
      <h3>{correction ? '更正內容' : '複查內容'}</h3>
      <p>
        項次 {point.sequence}：{point.title}
      </p>
      {!correction && latest && (
        <p>
          上次複查：{timeText(latest.created_at)}，
          {result.follow_up?.status === 'IMPROVED' ? '已改善' : '改善中'}
          {lastFollowUp &&
            `，登記人：${identityText(lastFollowUp.created_by)}`}
          ，{latest.note}
        </p>
      )}
      {correction && <p>更正會留下紀錄，判定與嚴重度不能修改。</p>}
      <form
        noValidate
        onKeyDown={blockImeEnter}
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
        ref={form}
      >
        <fieldset disabled={busy || confirmation}>
          {!correction ? (
            <>
              <div className="admin-results-field">
                <label htmlFor="follow-outcome">複查結果（必填）</label>
                <select
                  {...attributes('outcome')}
                  id="follow-outcome"
                  value={outcome}
                  onChange={(event) => {
                    setOutcome(event.target.value)
                    clear('outcome')
                  }}
                >
                  <option value="">請選擇</option>
                  <option value="IMPROVED">已改善</option>
                  <option value="NOT_IMPROVED">改善中</option>
                </select>
                {fieldError('outcome')}
              </div>
              <div className="admin-results-field">
                <label htmlFor="follow-note">說明（必填）</label>
                <textarea
                  {...attributes('note')}
                  id="follow-note"
                  maxLength={1000}
                  value={note}
                  onChange={(event) => {
                    setNote(event.target.value)
                    clear('note')
                  }}
                />
                {fieldError('note')}
              </div>
              <div className="admin-results-field">
                <label htmlFor="follow-photos">
                  改善照片（已改善時必填，至少 1 張）
                </label>
                <input
                  {...attributes('photo_ids')}
                  accept="image/jpeg,image/png,image/webp"
                  id="follow-photos"
                  multiple
                  type="file"
                  onChange={(event) => {
                    // 先複製 FileList；清空 input 後原生集合也會清空。
                    const added = Array.from(event.target.files ?? []).map(
                      (file) => ({ file, key: crypto.randomUUID() }),
                    )
                    setUploads((old) => [...old, ...added])
                    event.target.value = ''
                    clear('photo_ids')
                  }}
                />
                {fieldError('photo_ids')}
                <ul>
                  {uploads.map((photo) => (
                    <li key={photo.key}>
                      {photo.file.name}{' '}
                      <button
                        type="button"
                        onClick={() =>
                          setUploads((old) =>
                            old.filter((entry) => entry.key !== photo.key),
                          )
                        }
                      >
                        移除 {photo.file.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <>
              <div className="admin-results-field">
                <label htmlFor="correct-comment">
                  {result.outcome === 'NA' ? '不適用原因' : '註解'}
                </label>
                <textarea
                  {...attributes('comment')}
                  id="correct-comment"
                  value={comment}
                  maxLength={1000}
                  onChange={(event) => {
                    setComment(event.target.value)
                    clear('comment')
                  }}
                />
                {fieldError('comment')}
              </div>
              {point.measurement_fields.map((field, index) => (
                <div className="admin-results-field" key={field.id}>
                  <label htmlFor={`correct-measure-${index}`}>
                    {field.name} {field.unit}
                  </label>
                  <input
                    {...attributes(`measure-${index}`)}
                    id={`correct-measure-${index}`}
                    value={measurements[index].value}
                    onChange={(event) => {
                      setMeasurements((old) =>
                        old.map((entry, position) =>
                          position === index
                            ? { ...entry, value: event.target.value }
                            : entry,
                        ),
                      )
                      clear(`measure-${index}`)
                    }}
                  />
                  {fieldError(`measure-${index}`)}
                </div>
              ))}
              <div className="admin-results-field">
                <label htmlFor="correct-reason">
                  更正原因（更正數字實測值時必填）
                </label>
                <textarea
                  {...attributes('reason')}
                  id="correct-reason"
                  maxLength={200}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value)
                    clear('reason')
                  }}
                />
                {fieldError('reason')}
              </div>
            </>
          )}
        </fieldset>
        {error && (
          <Notice variant="error" preserveInputFocus>
            {error}
          </Notice>
        )}
        {!confirmation && (
          <div className="admin-results-actions">
            <button
              disabled={busy}
              onClick={() => (dirty ? setDiscard(true) : onCancel())}
              type="button"
            >
              放棄{correction ? '更正' : '登記'}
            </button>
            <div>
              <button
                className="btn-primary"
                disabled={busy || (correction && !contentChanged)}
                aria-describedby={
                  correction && !contentChanged
                    ? 'office-correction-unchanged'
                    : undefined
                }
                type="submit"
              >
                {busy ? '儲存中…' : correction ? '儲存更正' : '儲存複查'}
              </button>
              {correction && !contentChanged && (
                <p id="office-correction-unchanged">
                  內容沒有變動，不需要儲存。
                </p>
              )}
            </div>
          </div>
        )}
      </form>
      {confirmation && (
        <div className="admin-results-leave">
          <ConfirmBox
            cancelLabel={correction ? '留在更正頁' : '留在登記頁'}
            confirmLabel="放棄修改"
            onCancel={() => {
              setDiscard(false)
              leave.stay()
            }}
            onConfirm={() => (leave.pending ? leave.leave() : onCancel())}
            title="有尚未儲存的變更"
            variant="danger"
          >
            <p>離開後，尚未儲存的內容會消失。</p>
          </ConfirmBox>
        </div>
      )}
    </section>
  )
}
