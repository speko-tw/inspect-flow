import { SHEETS_REQUEST_TIMEOUT_MS, SheetsTimeoutError } from '../sheets'

/** 非 SHT 的現場舊端點沿用同一時限，逾時後釋放操作鎖。 */
export async function withFieldDeadline<T>(
  operation: Promise<T>,
  method = 'GET',
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new SheetsTimeoutError(method)),
          SHEETS_REQUEST_TIMEOUT_MS,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
