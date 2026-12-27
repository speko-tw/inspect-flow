// 查驗單（SHT）資料層入口：型別、API client，以及可切換的假資料。
//
// 假資料只在開發與測試用：`import.meta.env.DEV` 在正式打包時被換成 false，
// 動態載入 `./mock` 的分支整段被丟掉，假資料不會進正式檔案
// （由 index.test.ts 實際打包驗證）。

import { setSheetsTransport } from './api'
import type { MockControls, MockOptions } from './mock'

export * from './api'
export * from './types'

/** 開關假資料用的環境變數與本機儲存鍵。 */
export const SHEETS_MOCK_ENV = 'VITE_SHEETS_MOCK'
export const SHEETS_MOCK_STORAGE_KEY = 'inspectflow.sheets.mock'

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

/**
 * 依環境決定要不要開假資料：開發時設 `VITE_SHEETS_MOCK=1`，或在瀏覽器
 * `localStorage` 設 `inspectflow.sheets.mock`（值可為 `demo`、`empty`、
 * `large`）。應用程式啟動時呼叫一次。
 */
export async function installSheetsMockFromEnv(): Promise<void> {
  if (!import.meta.env.DEV) return
  const stored = globalThis.localStorage?.getItem(SHEETS_MOCK_STORAGE_KEY)
  const flag = import.meta.env[SHEETS_MOCK_ENV] as string | undefined
  if (!stored && flag !== '1') return
  const scenario = stored === 'empty' || stored === 'large' ? stored : 'demo'
  await enableSheetsMock({ scenario })
}
export * from './failure'
