import type { ChecklistPreview } from '../../../sheets'

/**
 * 後端之後會在影響預覽回 `preview_token`，儲存時必須帶回去：它代表「你看過的
 * 那一份影響」，檢查表或受影響的查驗單在這之間有變動，儲存就回 409
 * `project_inspection_item.preview_stale`，也順便擋掉兩個人同時改同一張表。
 *
 * 契約（產生型別）還沒有這個欄位，所以這裡先用寬鬆型別預留：後端有給就帶、
 * 沒給就不帶；等契約補上後，改用產生型別並刪掉這個檔案。
 */
export type PreviewWithToken = ChecklistPreview & { preview_token?: string }

/** 預覽結果被別人搶先改動後，儲存會回這個錯誤碼。 */
export const PREVIEW_STALE_CODE = 'project_inspection_item.preview_stale'

/** 取出預覽附的 token；沒有就是 undefined（後端還沒提供）。 */
export function previewTokenOf(preview: ChecklistPreview): string | undefined {
  const token = (preview as PreviewWithToken).preview_token
  return typeof token === 'string' && token !== '' ? token : undefined
}

/** 有 token 才加進儲存內容；沒有就維持原本的內容。 */
export function withPreviewToken<T extends object>(
  body: T,
  token: string | undefined,
): T & { preview_token?: string } {
  return token === undefined ? body : { ...body, preview_token: token }
}
