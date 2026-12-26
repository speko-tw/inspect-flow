import { useMemo } from 'react'

import type { FieldTaskDetail } from '../api'
import type { Coverage, FieldPhoto } from '../evidence/types'
import { visibleCompletionProblems } from './completionProblemText'
import { buildPhotoNotice } from './photoNoticeText'
import type { PhotoNotice, Point } from './resultTypes'
import type { ResultsState } from './useResultsState'

/**
 * 由狀態與外部資料算出畫面要用的衍生值（展平檢查項目、目前檢查項目、
 * 更正是否有變動、照片提示文字等）。全是純計算，沒有副作用。
 */
export function useResultsDerived({
  task,
  s,
  photos,
  coverage,
  photoNotice,
}: {
  task: FieldTaskDetail
  s: ResultsState
  photos: FieldPhoto[]
  coverage: Coverage | null | undefined
  photoNotice: PhotoNotice | null | undefined
}) {
  const {
    table,
    correctionPermission,
    check,
    draft,
    savedDraft,
    captionDrafts,
    captionBaselines,
    replacementPhoto,
    completedLocally,
    sort,
    screen,
    selected,
  } = s
  const projectReadonly = Boolean(
    task.project_lifecycle_state && task.project_lifecycle_state !== 'ACTIVE',
  )
  const canCorrectResults = correctionPermission && !projectReadonly

  const points = useMemo<Point[]>(() => {
    if (!table) return []
    return table.items.flatMap((item, itemIndex) => {
      const snapshot = task.items[itemIndex]
      return item.points.map((point, index) => {
        const source =
          snapshot?.inspection_points.find(
            (row) => row.sequence === point.sequence,
          ) ?? snapshot?.inspection_points[index]
        return {
          itemId: item.item_id,
          itemTitle: item.title,
          sequence: point.sequence,
          title: point.title,
          instruction: source?.instruction ?? null,
          pointId: point.point_id,
          standard: source ?? null,
          fields: point.measurement_fields,
          result: point.result,
        }
      })
    })
  }, [table, task.items])

  const current = points[selected]
  const correctionPhotos = current
    ? Array.from(
        new Map(
          photos
            .filter(
              (photo) =>
                !photo.is_overview &&
                photo.item_id === current.itemId &&
                photo.point_ids.includes(current.pointId),
            )
            .map((photo) => [photo.id, photo]),
        ).values(),
      )
    : []
  const changedCaptionPhotos = correctionPhotos.filter((photo) => {
    const caption = captionDrafts[photo.id] ?? photo.caption ?? ''
    const baseline = Object.prototype.hasOwnProperty.call(
      captionBaselines,
      photo.id,
    )
      ? captionBaselines[photo.id]
      : photo.caption
    return (caption.trim() || null) !== baseline
  })

  const currentCoverage = coverage?.items
    .find((item) => item.item_id === current?.itemId)
    ?.points.find((point) => point.id === current?.pointId)
  const currentPhotoCount = currentCoverage?.photo_count ?? 0
  const currentPhotoMinimum = currentCoverage?.min_count ?? 0
  const { photoOrigin, photoNoticeText } = buildPhotoNotice({
    photoNotice,
    points,
    coverage,
    screen,
    current,
    draft,
  })
  const shownProblems = visibleCompletionProblems(check?.problems ?? [])
  const changedFields =
    current?.fields.filter(
      (field) =>
        (draft.measurements[field.id] ?? '') !==
        (savedDraft.measurements[field.id] ?? ''),
    ) ?? []
  const originalCorrectionText =
    current?.result?.outcome === 'NA'
      ? (current.result.na_reason ?? '')
      : (current?.result?.comment ?? '')
  const draftCorrectionText =
    current?.result?.outcome === 'NA' ? draft.naReason : draft.comment
  const resultCorrectionChanged =
    changedFields.length > 0 || draftCorrectionText !== originalCorrectionText
  const correctionContentChanged =
    resultCorrectionChanged ||
    changedCaptionPhotos.length > 0 ||
    Boolean(replacementPhoto)
  const correctionReasonRequired = true
  const correctionChanged = correctionContentChanged
  const correctionTextPath =
    current?.result?.outcome === 'NA' ? '/na_reason' : '/comment'
  const completed = completedLocally || task.status === 'COMPLETED'
  const answered = points.filter((point) => point.result).length
  const missingAnswers = points.filter((point) => !point.result).length
  const missingPhotos = coverage?.items.reduce(
    (total, item) =>
      total +
      item.points.reduce((count, point) => {
        const result = points.find((row) => row.pointId === point.id)?.result
        return count + (result?.outcome === 'NA' ? 0 : point.missing_count)
      }, 0),
    0,
  )
  const orderedPoints =
    sort === 'issues'
      ? [...points].sort((left, right) => {
          const leftFail = left.result?.outcome === 'FAIL' ? 0 : 1
          const rightFail = right.result?.outcome === 'FAIL' ? 0 : 1
          return leftFail - rightFail || left.sequence - right.sequence
        })
      : points

  return {
    projectReadonly,
    canCorrectResults,
    points,
    current,
    correctionPhotos,
    changedCaptionPhotos,
    currentCoverage,
    currentPhotoCount,
    currentPhotoMinimum,
    photoOrigin,
    photoNoticeText,
    shownProblems,
    changedFields,
    resultCorrectionChanged,
    correctionContentChanged,
    correctionReasonRequired,
    correctionChanged,
    correctionTextPath,
    completed,
    answered,
    missingAnswers,
    missingPhotos,
    orderedPoints,
  }
}

/** `useResultsDerived` 的回傳型別。 */
export type ResultsDerived = ReturnType<typeof useResultsDerived>
