// 「可選登入」外殼提供的身分（SUP-R02）。與 `useCurrentUser` 不同：
// 這裡訪客是正常狀態，不是錯誤，也不會導向登入頁。

import { createContext, useContext } from 'react'

import type { CurrentUser } from './api'

/** 訪客或已登入；查詢失敗一律歸為訪客。 */
export type OptionalSessionState =
  { kind: 'guest' } | { kind: 'user'; user: CurrentUser }

/** 由 `OptionalSession` 提供；沒有外殼時預設為訪客。 */
export const OptionalSessionContext = createContext<OptionalSessionState>({
  kind: 'guest',
})

/**
 * 支援頁用的身分。回應只供外框與預設值使用（頁首、返回目標、系統
 * 管理員連結），不得顯示在頁面內容、不得寫入回報信、不得傳給公開
 * 內容元件（SUP-R02、R03）。
 */
export function useOptionalSession(): OptionalSessionState {
  return useContext(OptionalSessionContext)
}
