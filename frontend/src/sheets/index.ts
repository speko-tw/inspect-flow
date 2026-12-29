// 查驗單（SHT）資料層入口：型別、API client，以及測試用可注入假資料。
//
// 假資料只在開發與測試用；正式打包不會帶入 `./mock`。

import { setSheetsTransport } from './api'
import type { MockControls, MockOptions } from './mock'

export * from './api'
export * from './types'

let restore: (() => void) | null = null
let controls: MockControls | null = null

/**
 * 換成記憶體內的假資料；回傳控制面板（切角色、注入錯誤、重設場景）。
 * 只在開發與測試可用；正式版呼叫會直接回 `null`。
 */
export async function enableSheetsMock(
  options: MockOptions = {},
): Promise<MockControls | null> {
  if (import.meta.env.DEV) {
    const { createMockSheets } = await import('./mock')
    const mock = createMockSheets(options)
    restore?.()
    restore = setSheetsTransport(mock.transport)
    controls = mock.controls
    return controls
  }
  return null
}

/** 換回真實的後端。 */
export function disableSheetsMock(): void {
  restore?.()
  restore = null
  controls = null
}

/** 目前啟用中的假資料控制面板（未啟用為 null）。 */
export function sheetsMockControls(): MockControls | null {
  return controls
}

export * from './failure'
