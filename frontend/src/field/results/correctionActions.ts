import {
  FieldApiError,
  type FieldInspectionResult,
  correctFieldResult,
} from '../api'
import type { FieldPhoto } from '../evidence/types'
import { newIdempotencyKey } from '../evidence/imageEdit'
import { revalidateFieldErrors, validFieldText } from '../../ui/fieldErrors'
import {
  PhotoCorrectionApiError,
  PhotoCorrectionResponseError,
  correctPhotoCaption,
  replaceFieldPhoto,
} from './photoCorrectionsApi'
import { lockedMessage } from './resultCopy'
import { draftFrom } from './resultDraft'
import type { FailureActions } from './failureActions'
import type { ResultsDerived } from './useResultsDerived'
import type { ResultsState } from './useResultsState'

/**
 * 完成後的更正：開啟唯讀詳情與更正編輯、改照片註記、儲存更正、
 * 取消與離開。每次 render 重新建立，閉包取到的是當次 render 的狀態。
 */
export function createCorrectionActions(
  s: ResultsState,
  d: ResultsDerived,
  deps: {
    taskId: string
    dirty: boolean
    loadCorrections: () => Promise<void>
    onPhotoCorrected?: (photo: FieldPhoto) => void
    showFieldErrors: FailureActions['showFieldErrors']
    showLatestConflict: FailureActions['showLatestConflict']
  },
) {
  const {
    setTable,
    setScreen,
    setSelected,
    draft,
    setDraft,
    setSavedDraft,
    canReadCorrections,
    setDiscardAction,
    setNotice,
    error,
    setError,
    fieldErrors,
    setFieldErrors,
    setConflictResult,
    setSaving,
    setEditing,
    correctionReason,
    setCorrectionReason,
    captionDrafts,
    setCaptionDrafts,
    captionBaselines,
    setCaptionBaselines,
    confirmedPhotoCorrectionsRef,
    setPhotoCorrectionDirty,
    replacementPhoto,
    setReplacementPhoto,
    replacementDraft,
    setReplacementDraft,
    pendingReplacement,
    setPendingReplacement,
    skipErrorFocusRef,
    savedCorrectionRevealRef,
  } = s
  const {
    canCorrectResults,
    current,
    correctionPhotos,
    changedCaptionPhotos,
    changedFields,
    resultCorrectionChanged,
    correctionContentChanged,
    correctionReasonRequired,
  } = d
  const {
    taskId,
    dirty,
    loadCorrections,
    onPhotoCorrected,
    showFieldErrors,
    showLatestConflict,
  } = deps

  function updateCaptionDraft(photoId: string, value: string) {
    skipErrorFocusRef.current = true
    const nextDrafts = { ...captionDrafts, [photoId]: value }
    setCaptionDrafts(nextDrafts)
    setPhotoCorrectionDirty(
      correctionPhotos.some((photo) => {
        const caption = nextDrafts[photo.id] ?? photo.caption ?? ''
        return (caption.trim() || null) !== photo.caption
      }),
    )
    const path = `/photos/${photoId}/caption`
    const nextErrors = revalidateFieldErrors(
      fieldErrors,
      (errorPath, code) =>
        errorPath === path && code === 'field.too_long' && value.length <= 500,
    )
    setFieldErrors(nextErrors)
    if (
      Object.keys(nextErrors).length === 0 &&
      (error === '請檢查標示的欄位。' || error.startsWith('部分更正已儲存（'))
    ) {
      setError('')
    }
  }

  async function openResult(index: number) {
    setSelected(index)
    setEditing(false)
    setCorrectionReason('')
    setError('')
    setConflictResult(null)
    setScreen('detail')
  }

  function updateCorrectionReason(reason: string) {
    skipErrorFocusRef.current = true
    setCorrectionReason(reason)
    if (validFieldText(reason, 200, correctionReasonRequired)) {
      const nextErrors = revalidateFieldErrors(
        fieldErrors,
        (key) => key === '/reason',
      )
      setFieldErrors(nextErrors)
      if (
        Object.keys(nextErrors).length === 0 &&
        (error === '請檢查標示的欄位。' ||
          error.startsWith('部分更正已儲存（'))
      ) {
        setError('')
      }
    }
  }

  function startCorrection(result: FieldInspectionResult) {
    const next = draftFrom(result)
    setDraft(next)
    setSavedDraft(next)
    setFieldErrors({})
    setCorrectionReason('')
    setCaptionDrafts(
      Object.fromEntries(
        correctionPhotos.map((photo) => [photo.id, photo.caption ?? '']),
      ),
    )
    setCaptionBaselines(
      Object.fromEntries(
        correctionPhotos.map((photo) => [photo.id, photo.caption]),
      ),
    )
    confirmedPhotoCorrectionsRef.current = {}
    setPhotoCorrectionDirty(false)
    setReplacementPhoto(null)
    setReplacementDraft(null)
    setPendingReplacement(null)
    setEditing(true)
  }

  async function saveCorrection() {
    if (!canCorrectResults || !current?.result) return
    if (!correctionContentChanged) {
      setError('內容沒有變動，不需要儲存。')
      return
    }
    const validationErrors: Record<string, string> = {}
    if (correctionReasonRequired && !correctionReason.trim()) {
      validationErrors['/reason'] = 'field.required'
    }
    const invalidNumber = changedFields.find(
      (field) =>
        field.field_type === 'number' &&
        !/^-?\d+(\.\d+)?$/.test((draft.measurements[field.id] ?? '').trim()),
    )
    if (invalidNumber) {
      const fieldIndex = current.fields.indexOf(invalidNumber)
      validationErrors[`/measurements/${fieldIndex}/value`] = 'field.invalid'
    }
    if (replacementPhoto && !replacementDraft) {
      setError('請先完成替換現場版的編修。')
      return
    }
    if (Object.keys(validationErrors).length) {
      setFieldErrors(validationErrors)
      setError('請檢查標示的欄位。')
      return
    }
    setSaving(true)
    setError('')
    setFieldErrors({})
    let savedMutations = 0
    const savedCaptionIds = new Set<string>()
    let failureContext:
      'result' | 'replacement' | { captionPhotoId: string } | null = null
    try {
      if (resultCorrectionChanged) {
        failureContext = 'result'
        const corrected = await correctFieldResult(taskId, current.pointId, {
          expected_revision: current.result.revision,
          ...(current.result.outcome === 'NA'
            ? { na_reason: draft.naReason }
            : { comment: draft.comment }),
          measurements: changedFields.map((field) => ({
            field_id: field.id,
            value: draft.measurements[field.id] ?? '',
          })),
          ...(correctionReason.trim()
            ? { reason: correctionReason.trim() }
            : {}),
        })
        setTable((value) =>
          value
            ? {
                ...value,
                items: value.items.map((item) => ({
                  ...item,
                  points: item.points.map((point) =>
                    point.point_id === current.pointId
                      ? { ...point, result: corrected }
                      : point,
                  ),
                })),
              }
            : value,
        )
        const canonicalDraft = draftFrom(corrected)
        setDraft(canonicalDraft)
        setSavedDraft(canonicalDraft)
        savedMutations += 1
        failureContext = null
      }

      for (const photo of changedCaptionPhotos) {
        const caption = captionDrafts[photo.id]?.trim() || null
        failureContext = { captionPhotoId: photo.id }
        const corrected = await correctPhotoCaption(taskId, photo.id, {
          expected_caption: Object.prototype.hasOwnProperty.call(
            captionBaselines,
            photo.id,
          )
            ? captionBaselines[photo.id]
            : photo.caption,
          caption,
          ...(correctionReason.trim()
            ? { reason: correctionReason.trim() }
            : {}),
        })
        savedCaptionIds.add(photo.id)
        const correctedPhoto = { ...photo, caption: corrected.caption }
        confirmedPhotoCorrectionsRef.current[photo.id] = correctedPhoto
        setCaptionBaselines((baseline) => ({
          ...baseline,
          [photo.id]: corrected.caption,
        }))
        setCaptionDrafts((currentDrafts) => ({
          ...currentDrafts,
          [photo.id]: corrected.caption ?? '',
        }))
        savedMutations += 1
        failureContext = null
      }
      if (changedCaptionPhotos.length > 0) setPhotoCorrectionDirty(false)

      if (replacementPhoto && replacementDraft) {
        failureContext = 'replacement'
        const prepared =
          pendingReplacement?.reason === correctionReason.trim()
            ? pendingReplacement
            : {
                ...replacementDraft,
                key: newIdempotencyKey(),
                reason: correctionReason.trim(),
              }
        setPendingReplacement(prepared)
        const receipt = await replaceFieldPhoto(
          taskId,
          replacementPhoto.id,
          prepared,
        )
        const field = receipt.variants.field
        confirmedPhotoCorrectionsRef.current[replacementPhoto.id] = {
          ...replacementPhoto,
          caption: receipt.caption,
          image_version: receipt.image_version,
          captured_at: receipt.captured_at,
          uploaded_at: receipt.uploaded_at,
          capture_source: receipt.capture_source,
          width: field.width,
          height: field.height,
          byte_size: field.byte_size,
          layer: receipt.layer,
          layer_render: receipt.layer_render,
          labels: receipt.labels,
          label_timezone: receipt.label_timezone,
        }
        setReplacementPhoto(null)
        setReplacementDraft(null)
        setPendingReplacement(null)
        savedMutations += 1
        failureContext = null
      }

      savedCorrectionRevealRef.current = true
      flushConfirmedPhotoCorrections()
      setEditing(false)
      setPhotoCorrectionDirty(false)
      setCaptionDrafts({})
      setCaptionBaselines({})
      setNotice('已儲存更正。')
      setConflictResult(null)
      if (canReadCorrections) await loadCorrections()
    } catch (cause) {
      if (
        cause instanceof FieldApiError &&
        cause.status === 409 &&
        cause.code === 'inspection_result.revision_conflict'
      ) {
        await showLatestConflict(current.pointId)
      } else if (cause instanceof PhotoCorrectionResponseError) {
        setError(
          `${
            savedMutations > 0
              ? `部分更正已儲存（${savedMutations} 項）；`
              : ''
          }伺服器回應格式異常，照片更正狀態無法確認；請重新整理後確認。`,
        )
      } else {
        const remainingCaptions = changedCaptionPhotos.filter(
          (photo) => !savedCaptionIds.has(photo.id),
        )
        setPhotoCorrectionDirty(remainingCaptions.length > 0)
        const locked = lockedMessage(cause)
        if (locked) {
          setError(locked)
        } else if (savedMutations > 0) {
          if (
            failureContext === 'result' ||
            (typeof failureContext === 'object' && failureContext)
          ) {
            showFieldErrors(cause, failureContext)
          }
          const detail =
            cause instanceof PhotoCorrectionApiError && cause.status === 409
              ? '照片已被其他人更正，未覆蓋對方內容。'
              : '其他未儲存內容仍保留在畫面上。'
          setError(
            `部分更正已儲存（${savedMutations} 項）；${detail}請確認後再試一次。`,
          )
        } else if (
          cause instanceof PhotoCorrectionApiError &&
          cause.status === 409
        ) {
          setError('照片已被其他人更正，草稿仍保留；請重新載入後確認。')
        } else if (
          cause instanceof PhotoCorrectionApiError &&
          cause.status === 403
        ) {
          setError('目前沒有照片更正權限，草稿仍保留。')
        } else if (failureContext === 'replacement') {
          setError('替換的照片還沒送出，你的修改仍保留；請確認後再試一次。')
        } else {
          showFieldErrors(cause, failureContext)
        }
      }
    } finally {
      setSaving(false)
    }
  }

  function flushConfirmedPhotoCorrections(): number {
    const confirmed = Object.values(confirmedPhotoCorrectionsRef.current)
    confirmed.forEach((correctedPhoto) => onPhotoCorrected?.(correctedPhoto))
    confirmedPhotoCorrectionsRef.current = {}
    return confirmed.length
  }

  function cancelCorrection(confirmed = false) {
    if (dirty && !confirmed) {
      setDiscardAction('cancel')
      return
    }
    setDiscardAction(null)
    const savedPhotoCount = flushConfirmedPhotoCorrections()
    setEditing(false)
    setCaptionDrafts({})
    setCaptionBaselines({})
    setPhotoCorrectionDirty(false)
    setReplacementPhoto(null)
    setReplacementDraft(null)
    setPendingReplacement(null)
    setCorrectionReason('')
    if (savedPhotoCount > 0) {
      setNotice(`已儲存 ${savedPhotoCount} 項照片更正；其餘草稿已捨棄。`)
    }
  }

  function leaveDetail() {
    setDiscardAction(null)
    flushConfirmedPhotoCorrections()
    setEditing(false)
    setScreen('list')
  }

  return {
    updateCaptionDraft,
    openResult,
    startCorrection,
    updateCorrectionReason,
    saveCorrection,
    flushConfirmedPhotoCorrections,
    cancelCorrection,
    leaveDetail,
  }
}

/** `createCorrectionActions` 的回傳型別。 */
export type CorrectionActions = ReturnType<typeof createCorrectionActions>
