import { describe, expect, it } from 'vitest'

import {
  hasManualPage,
  manualPageForRoute,
  searchSupportContent,
} from './manualIndex'

// 手冊內容與索引屬 #971；在那之前，介面必須誠實回報「沒有內容」，
// 支援頁才會顯示空狀態與引導，而不是假裝有結果。
describe('manualIndex 介面（#971 接上前）', () => {
  it('沒有任何手冊頁面、搜尋結果與路由對應', () => {
    expect(searchSupportContent('忘記密碼')).toEqual([])
    expect(manualPageForRoute('/tasks')).toBeNull()
    expect(hasManualPage('admin-support-contacts')).toBe(false)
  })
})
