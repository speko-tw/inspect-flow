import { HttpError } from '../http'
import { currentSheetsTransport } from '../sheets'
import { UnreadableResponseError } from '../sheets/writeGuard'
import type { FollowUpUploadItem } from '../field/uploadQueue/types'
import { prepareAlbumPhoto } from '../field/evidence/albumImages'
import {
  UPLOAD_TIMEOUT_MS,
  UploadTimeoutError,
} from '../field/evidence/evidenceApi'

/**
 * 預處理後的 JPEG 在同一個工作內只產生一次，網路重送沿用相同位元組與鍵。
 * 回傳 sender 給現場佇列，由佇列管理並行、身分、維護、401 與手動重試。
 */
export function followUpPhotoSender(
  input: Pick<
    FollowUpUploadItem,
    'taskId' | 'deficiencyId' | 'key' | 'file' | 'captureSource' | 'capturedAt'
  >,
): FollowUpUploadItem['send'] {
  let prepared: ReturnType<typeof prepareAlbumPhoto> | null = null
  return async (signal, beforeSend) => {
    prepared ??= prepareAlbumPhoto(input.file).catch(() => {
      // 本機解碼失敗重送也不會變好；沿用不可重試的影像錯誤說明。
      throw new HttpError(422, 'evidence.invalid_image')
    })
    const photo = await prepared
    signal.throwIfAborted()
    await beforeSend()
    signal.throwIfAborted()
    // 使用 T1 的既有傳輸與端點契約，以便帶 AbortSignal 並沿用相同 mock。
    const controller = new AbortController()
    let timedOut = false
    const relay = () => controller.abort()
    signal.addEventListener('abort', relay, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, UPLOAD_TIMEOUT_MS)
    try {
      const receipt = await currentSheetsTransport()(
        'follow_ups.upload_photo',
        {
          path: { id: input.taskId, deficiency_id: input.deficiencyId },
          body: {
            // 後端核對收到的內容（與一般照片相同）；用預處理後那份位元組的雜湊。
            sha256: photo.sha256,
            capture_source: input.captureSource,
            captured_at:
              input.captureSource === 'camera'
                ? input.capturedAt
                : photo.capturedAt,
          },
          file: photo.blob,
          idempotencyKey: input.key,
          signal: controller.signal,
        },
      )
      // 已上傳但收據缺欄位時拿不到照片編號，不能當成功（會卡在「上傳中」）；
      // 改成可手動重送，同一把冪等鍵重送只會回放同一張照片，不會重複。
      if (typeof receipt.data?.id !== 'string')
        throw new UnreadableResponseError('Improvement photo receipt')
      return receipt.data
    } catch (error) {
      if (timedOut) throw new UploadTimeoutError()
      throw error
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', relay)
    }
  }
}
