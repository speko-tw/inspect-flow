import type { Coverage } from '../evidence/types'
import type { Draft, PhotoNotice, Point, ResultScreen } from './resultTypes'

/**
 * 照片上傳後在結果區顯示的提示文字，以及照片的來源檢查項目。
 *
 * 文字要寫照片實際歸屬的檢查項目，不是使用者當時所在的檢查項目，
 * 兩個張數敘述不能互相矛盾。
 */
export function buildPhotoNotice({
  photoNotice,
  points,
  coverage,
  screen,
  current,
  draft,
}: {
  photoNotice: PhotoNotice | null | undefined
  points: Point[]
  coverage: Coverage | null | undefined
  screen: ResultScreen
  current: Point | undefined
  draft: Draft
}) {
  const photoOrigin = photoNotice?.originTarget ?? photoNotice?.target
  const photoOriginPoint = photoOrigin?.pointIds.length
    ? points.find(
        (point) =>
          point.itemId === photoOrigin.itemId &&
          photoOrigin.pointIds.includes(point.pointId),
      )
    : undefined
  // #1267：訊息寫照片實際歸屬的檢查項目，不是使用者當時所在的檢查項目；
  // 「本項照片還差幾張」仍對應目前頁面（來源檢查項目），歸屬不含來源時
  // 只有單一檢查項目才改用該檢查項目的張數。
  const photoTargetPoints = (photoNotice?.target.pointIds ?? []).flatMap(
    (pointId) =>
      points.filter(
        (point) =>
          point.itemId === photoNotice?.target.itemId &&
          point.pointId === pointId,
      ),
  )
  const photoStatusPoint =
    photoOriginPoint &&
    photoTargetPoints.some(
      (point) => point.pointId === photoOriginPoint.pointId,
    )
      ? photoOriginPoint
      : photoTargetPoints.length === 1
        ? photoTargetPoints[0]
        : undefined
  // 張數狀態：選填、還差幾張、已齊；「本項」只在照片歸屬就是目前檢查項目時
  // 才能這樣稱呼，歸到別的檢查項目時要寫出檢查項目號，不能讓兩個張數互相矛盾。
  const photoStateFor = (point: typeof photoOriginPoint) => {
    if (!point) return null
    const coveragePoint = coverage?.items
      .find((item) => item.item_id === point.itemId)
      ?.points.find((entry) => entry.id === point.pointId)
    const notApplicable =
      screen === 'answer' &&
      current?.pointId === point.pointId &&
      draft.outcome === 'NA'
        ? true
        : point.result?.outcome === 'NA'
    if (notApplicable) return { kind: 'optional' as const, missing: 0 }
    return coveragePoint?.missing_count
      ? { kind: 'missing' as const, missing: coveragePoint.missing_count }
      : { kind: 'complete' as const, missing: 0 }
  }
  type PhotoState = NonNullable<ReturnType<typeof photoStateFor>>
  const thisPointPhrase = (state: PhotoState | null) =>
    !state
      ? ''
      : state.kind === 'optional'
        ? '本項照片選填'
        : state.kind === 'missing'
          ? `本項照片還差 ${state.missing} 張`
          : '本項照片已齊'
  const otherPointPhrase = (state: PhotoState | null) =>
    !state
      ? ''
      : state.kind === 'optional'
        ? '照片選填'
        : state.kind === 'missing'
          ? `還差 ${state.missing} 張`
          : '照片已齊'
  const photoOriginState = photoStateFor(photoOriginPoint)
  const photoTargetState = photoStateFor(photoStatusPoint)
  const photoOriginStatus = thisPointPhrase(photoOriginState)
  const photoTargetStatus = thisPointPhrase(photoTargetState)
  // 歸屬不含目前檢查項目：兩邊各寫各的，例如「檢查項目 1（照片已齊）；
  // 目前的檢查項目 2 還差 1 張」。
  const filedElsewhere =
    photoOriginPoint !== undefined &&
    photoTargetPoints.length > 0 &&
    !photoTargetPoints.some(
      (point) => point.pointId === photoOriginPoint.pointId,
    )
  const filedElsewhereText = filedElsewhere
    ? `照片已上傳：檢查項目 ${photoTargetPoints
        .map((point) => point.sequence)
        .join('、')}${
        photoTargetState ? `（${otherPointPhrase(photoTargetState)}）` : ''
      }；目前的檢查項目 ${photoOriginPoint.sequence} ${otherPointPhrase(
        photoOriginState,
      )}`
    : ''
  const photoNoticeText = !photoNotice
    ? ''
    : photoNotice.target.overview && photoOriginPoint
      ? `整體照片已上傳；${photoOriginStatus}`
      : filedElsewhere
        ? filedElsewhereText
        : photoTargetPoints.length > 0
          ? `照片已上傳：檢查項目 ${photoTargetPoints
              .map((point) => point.sequence)
              .join('、')}${photoTargetStatus ? `，${photoTargetStatus}` : ''}`
          : photoNotice.target.overview
            ? '整體照片已上傳。'
            : photoNotice.text
  return { photoOrigin, photoNoticeText }
}
