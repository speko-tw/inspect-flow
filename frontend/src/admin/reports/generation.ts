import {
  errorDetailStrings,
  HttpError,
  httpErrorMessage,
  outageErrorMessage,
} from '../../http'
import type {
  ReportPreviewItem,
  ReportPreviewPhoto,
  ReportSelectionEntry,
} from './api'
import { ARCHIVED_MESSAGE } from './errors'

/** 後端單次請求的勾選筆數上限（RPT-R23）；超過會回 422。 */
export const MAX_SELECTIONS = 10_000

/** 不放進報告的照片，在畫面上要說明的原因。 */
export const EXCLUDED_PHOTO_REASON = '未連結到已選項次，不會放進報告'

/**
 * 這張照片會不會放進報告：總覽照片，或連到該項目某個項次的照片。
 * 後端規定非總覽照片必須連到已勾選的項次，否則整批 422；勾選項目時
 * 項目的全部項次都會一起勾選，所以沒連到任何項次的照片（如複查補拍）
 * 不送，也不算進摘要。
 */
export function isReportPhoto(
  item: ReportPreviewItem,
  photo: ReportPreviewPhoto,
): boolean {
  if (photo.overview) return true
  const pointIds = new Set(item.points.map((point) => point.id))
  return photo.point_ids.some((pointId) => pointIds.has(pointId))
}

/**
 * 把「勾選的查核項目」展開成後端要的逐層勾選：項目、全部項次、
 * 各項次的判定結果與量測、全部可選的照片。
 *
 * 後端只收有明列的層級，沒列的層級不會進報告；摘要的項次與判定數
 * 算的就是整個項目，所以這裡整個項目全選。
 */
export function buildSelections(
  items: ReportPreviewItem[],
  excludedCaptionIds: ReadonlySet<string> = new Set(),
): ReportSelectionEntry[] {
  const entries: ReportSelectionEntry[] = []
  const add = (
    selection_type: ReportSelectionEntry['selection_type'],
    source_record_id: string,
  ) => entries.push({ selection_type, source_record_id, selected: true })
  const selected = (item: ReportPreviewItem, type: string, id: string) =>
    item.selected_content?.[`${type}:${id}`] ?? true
  for (const item of items) {
    add('inspection_item', item.id)
    for (const point of item.points) {
      const pointSelected = selected(item, 'inspection_point', point.id)
      entries.push({
        selection_type: 'inspection_point',
        source_record_id: point.id,
        selected: pointSelected,
      })
      if (point.result_id) {
        const resultSelected =
          pointSelected && selected(item, 'result', point.result_id)
        entries.push({
          selection_type: 'result',
          source_record_id: point.result_id,
          selected: resultSelected,
        })
        for (const measurementId of point.measurement_ids) {
          entries.push({
            selection_type: 'measurement',
            source_record_id: measurementId,
            selected:
              resultSelected && selected(item, 'measurement', measurementId),
          })
        }
      }
    }
    for (const photo of item.photos) {
      if (isReportPhoto(item, photo)) {
        const linkedPoints = item.points.filter((point) =>
          photo.point_ids.includes(point.id),
        )
        const linkedPointSelected =
          photo.overview ||
          linkedPoints.some((point) =>
            selected(item, 'inspection_point', point.id),
          )
        const evidenceSelected =
          linkedPointSelected && selected(item, 'evidence', photo.id)
        entries.push({
          selection_type: 'evidence',
          source_record_id: photo.id,
          selected: evidenceSelected,
        })
        // RPT-R03：明列 false，讓照片也被排除時仍能恢復註記選擇。
        if (photo.caption) {
          entries.push({
            selection_type: 'evidence_caption',
            source_record_id: photo.id,
            selected: evidenceSelected && !excludedCaptionIds.has(photo.id),
          })
        }
      }
    }
  }
  return entries
}

/** 產生失敗時要顯示的文字；`lines` 非空時要用條列逐項說明。 */
export interface GenerationFailure {
  message: string
  lines: string[]
  /** 要使用者回到「挑選」重新確認範圍才能解決。 */
  reselect?: boolean
  /** 表單已保存，只要再按一次「重新產生」即可。 */
  retry?: boolean
}

function detailsCode(details: unknown): string | undefined {
  return details && typeof details === 'object' && 'code' in details
    ? String((details as { code: unknown }).code)
    : undefined
}

/** 後端 PHOTO_UNAVAILABLE 附的逐張說明；舊版只有 id 時退回 id 前綴。 */
function detailsPhotoLines(details: unknown): string[] {
  if (!details || typeof details !== 'object') return []
  const record = details as { photos?: unknown; photo_ids?: unknown }
  if (Array.isArray(record.photos) && record.photos.length) {
    return record.photos
      .map((photo) =>
        photo && typeof photo === 'object' && 'label' in photo
          ? String((photo as { label: unknown }).label)
          : '',
      )
      .filter(Boolean)
  }
  return Array.isArray(record.photo_ids)
    ? record.photo_ids
        .filter((id): id is string => typeof id === 'string')
        .map((id) => `照片 ${id.slice(0, 8)}`)
    : []
}

const NO_FILE_NOTE = '本次沒有產出任何檔案。'

// 503 的 details.code 是後端的產製失敗分類（RPT-R23）。
const RETRY_NOTE = '可以再試一次；一直失敗請聯絡系統管理員。'
const TEMPLATE_BROKEN = `報告樣板有問題，${NO_FILE_NOTE}請聯絡系統管理員。`
const SERVER_FAILURE_MESSAGES: Record<string, string> = {
  PDF_CONVERSION_UNAVAILABLE:
    `這台伺服器目前無法轉成 PDF，${NO_FILE_NOTE}` +
    '稍後可以再試一次；一直失敗請聯絡系統管理員。',
  PDF_CONVERSION_FAILED: `轉成 PDF 時失敗，${NO_FILE_NOTE}${RETRY_NOTE}`,
  STORAGE_UNAVAILABLE: `檔案暫時存不進去，${NO_FILE_NOTE}稍後再試一次。`,
  INVALID_TEMPLATE: TEMPLATE_BROKEN,
  TEMPLATE_MAPPING_MISMATCH: TEMPLATE_BROKEN,
  GENERATION_FAILED: `產生報告時發生錯誤，${NO_FILE_NOTE}${RETRY_NOTE}`,
}

/** 把產生報告的錯誤轉成白話文字；各分支對應 RPT-R23 的失敗類型。 */
export function describeGenerationError(error: unknown): GenerationFailure {
  if (!(error instanceof HttpError)) {
    return { message: httpErrorMessage(error), lines: [] }
  }
  const outage = outageErrorMessage(error)
  if (outage) return { message: outage, lines: [] }
  const code = detailsCode(error.details)

  if (error.code === 'project.archived') {
    return { message: ARCHIVED_MESSAGE, lines: [] }
  }
  if (error.code === 'report.generation_busy') {
    const wait = error.retryAfterSeconds
    return {
      message: wait
        ? `目前同時有太多報告在產生，請等 ${wait} 秒後再按「重新產生」。`
        : '目前同時有太多報告在產生，請稍等一會兒再按「重新產生」。',
      lines: [],
      retry: true,
    }
  }
  if (error.code === 'report.source_changed') {
    return {
      message: `產生期間查核資料剛被修改，${NO_FILE_NOTE}表單已保存，直接再按一次「重新產生」即可。`,
      lines: [],
      retry: true,
    }
  }
  if (error.code === 'report.attempt_superseded') {
    return {
      message: `這次產生等太久，已被系統收回，${NO_FILE_NOTE}表單已保存，直接再按一次「重新產生」即可。`,
      lines: [],
      retry: true,
    }
  }
  if (error.code === 'report.selection_outdated') {
    const details = errorDetailStrings(error.details)
    return {
      message: `這份報告收錄的內容和目前的查核資料對不上，${NO_FILE_NOTE}舊預覽沒有被動到。`,
      lines: details.slice(0, -1),
      reselect: true,
    }
  }
  if (error.status === 422 && code === 'PHOTO_UNAVAILABLE') {
    return {
      message:
        '有照片讀不到或已損壞。系統不會用空白或替代圖補上，' +
        `${NO_FILE_NOTE}請修復這些照片，或回到「挑選」取消含有它們的項目：`,
      lines: detailsPhotoLines(error.details),
      reselect: true,
    }
  }
  if (error.status === 422 || error.status === 409) {
    const details = errorDetailStrings(error.details)
    return {
      message: details.length
        ? details.join('；')
        : '選取的內容已經不符合產生條件，請重新整理後再選一次。',
      lines: [],
    }
  }
  if (error.status === 503 && code && SERVER_FAILURE_MESSAGES[code]) {
    return { message: SERVER_FAILURE_MESSAGES[code], lines: [] }
  }
  return {
    message: httpErrorMessage(error, {
      fallback: '無法產生報告，請稍後再試。',
    }),
    lines: [],
  }
}
