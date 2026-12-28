/** 管理頁寫入與結果確認共用的請求期限。 */
export const ADMIN_REQUEST_DEADLINE_MS = 30_000

/**
 * 等待已開始的請求至期限；逾時先回報未知結果，再要求 fetch 中止。
 * Promise race 也會忽略不支援 signal 的晚到結果；需先核對結果，不得自動重送。
 *
 * @param start - 接收期限控制器 signal 的既有請求。
 * @param timeoutError - 逾時時建立呼叫端的領域錯誤。
 * @param timeoutMs - 測試可縮短的期限；正式預設為 30 秒。
 * @returns 請求結果或領域逾時錯誤。
 */
export async function withRequestDeadline<T>(
  start: (signal: AbortSignal) => Promise<T>,
  timeoutError: () => Error,
  timeoutMs = ADMIN_REQUEST_DEADLINE_MS,
): Promise<T> {
  const controller = new AbortController()
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(timeoutError())
      controller.abort()
    }, timeoutMs)
  })
  try {
    const pending = start(controller.signal)
    return await Promise.race([pending, deadline])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

/**
 * 有限等待既有讀取；不假設底層 API 支援 abort，逾時後忽略晚到結果。
 *
 * @param read - 已開始的讀取請求。
 * @param timeoutError - 逾時時建立呼叫端的讀取錯誤。
 * @param onTimeout - 可用時通知呼叫端停止自己的等待狀態。
 * @param timeoutMs - 正式預設為 30 秒。
 * @returns 讀取結果或期限錯誤。
 */
export function withReadDeadline<T>(
  read: Promise<T>,
  timeoutError: () => Error,
  onTimeout?: () => void,
  timeoutMs = ADMIN_REQUEST_DEADLINE_MS,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(timeoutError())
      onTimeout?.()
    }, timeoutMs)
  })
  return Promise.race([read, deadline]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  })
}
