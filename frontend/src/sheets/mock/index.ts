// 假資料入口：只在開發與測試載入，正式打包不含（見 ../index.ts）。

export { createMockSheets } from './engine'
export type { MockControls, MockOptions } from './engine'
export type { MockFailure } from './support'
export { MOCK_PROJECT_CODE, PROJECT_ID } from './world'
export type { Scenario } from './world'
