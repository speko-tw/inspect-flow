import { HttpTimeoutError } from '../http'

export const SETTINGS_WRITE_TIMEOUT_MS = 30_000
export const UNCERTAIN_MAIL_MESSAGE =
  '還不確定是否已完成，請勿再次寄送。請先查看信箱或聯絡系統管理員核對。'

/**
 * 設定頁寫入的期限涵蓋回應本文；逾時只中止等待，不宣稱伺服器已取消。
 * 公開登入、忘記密碼與首次設定沿用原流程，不使用這個包裝。
 */
export async function settingsWrite<T>(
  method: string,
  action: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // 先固定結果不明，再中止連線，避免 AbortError 被當成一般失敗。
      reject(new HttpTimeoutError(method))
      controller.abort()
    }, SETTINGS_WRITE_TIMEOUT_MS)
  })
  try {
    return await Promise.race([action(controller.signal), deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
