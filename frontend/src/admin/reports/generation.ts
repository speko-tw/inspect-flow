import {
  errorDetailStrings,
  HttpError,
  httpErrorMessage,
  outageErrorMessage,
} from '../../http'
import { ARCHIVED_MESSAGE } from './errors'

/** 後端單次請求的勾選筆數上限（RPT-R23）；超過會回 422。 */
export const MAX_SELECTIONS = 10_000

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
// 樣板本身的問題，重試不會好；要找能改樣板的人。
const FIX_TEMPLATE =
  '再試一次不會成功，請找範本管理者修正樣板。' +
  '修好並移除舊版後，這份報告會改用新版。'
const TEMPLATE_BROKEN = `報告樣板有問題，${NO_FILE_NOTE}${FIX_TEMPLATE}`
const SERVER_FAILURE_MESSAGES: Record<string, string> = {
  PDF_CONVERSION_UNAVAILABLE:
    `這台伺服器目前無法轉成 PDF，${NO_FILE_NOTE}` +
    '稍後可以再試一次；一直失敗請聯絡系統管理員。',
  PDF_CONVERSION_TIMEOUT:
    `照片較多或系統忙碌，轉檔超過時間，${NO_FILE_NOTE}` +
    '請減少照片或分成幾份再試；也可以等人少的時候再試一次。',
  PDF_CONVERSION_FAILED: `轉成 PDF 時失敗，${NO_FILE_NOTE}${RETRY_NOTE}`,
  STORAGE_UNAVAILABLE: `檔案暫時存不進去，${NO_FILE_NOTE}稍後再試一次。`,
  INVALID_TEMPLATE: TEMPLATE_BROKEN,
  TEMPLATE_MAPPING_MISMATCH: TEMPLATE_BROKEN,
  PHOTO_FIELD_OUTSIDE_BLOCK: `樣板的照片標記放錯位置，${NO_FILE_NOTE}${FIX_TEMPLATE}`,
  CONTINUOUS_SECTION_ON_ITEM_PAGE:
    '樣板的檢查表中間有不換頁的分節，表頭和檢查項次會對不上，' +
    `${NO_FILE_NOTE}${FIX_TEMPLATE}`,
  ITEM_PAGE_MISMATCH:
    '核對時發現查核項目的表頭和檢查項次對不上，' +
    `${NO_FILE_NOTE}${FIX_TEMPLATE}`,
  GENERATION_FAILED: `產生報告時發生錯誤，${NO_FILE_NOTE}${RETRY_NOTE}`,
}

/** 後端明確說明的產製失敗；這時可以確定沒有核發，不必再查詢結果。 */
export function isKnownServerFailure(code: unknown): boolean {
  return (
    typeof code === 'string' && Object.hasOwn(SERVER_FAILURE_MESSAGES, code)
  )
}

/** 把產生報告的錯誤轉成白話文字；各分支對應 RPT-R23 的失敗類型。 */
export function describeGenerationError(error: unknown): GenerationFailure {
  if (!(error instanceof HttpError)) {
    return { message: httpErrorMessage(error), lines: [] }
  }
  const outage = outageErrorMessage(error)
  if (outage) return { message: outage, lines: [] }
  const code = detailsCode(error.details)

  if (error.code === 'report.builtin_admin_not_allowed') {
    const details = errorDetailStrings(error.details)
    return {
      message: details.join('；') || '請用你本人的帳號核發',
      lines: [],
    }
  }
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
