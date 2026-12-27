import { describe, expect, it } from 'vitest'

import {
  hasManualPage,
  manualPageForRoute,
  searchSupportContent,
} from './manualIndex'

// 支援頁與手冊內容之間的接縫（SUP-R09、R23）：用真實的第一批內容驗證。
describe('manualIndex 介面', () => {
  it('依路由樣板找到對應的頁面說明', () => {
    expect(manualPageForRoute('/sheets')).toEqual({
      title: '我的查驗單（現場的清單）',
      path: '/support/manual/page-tasks',
    })
    expect(manualPageForRoute('/login')).toEqual({
      title: '登入與第一次改密碼',
      path: '/support/manual/basics-login',
    })
    expect(manualPageForRoute('/projects')).toBeNull()
  })

  it('只有已上線的頁面算存在；管理員的窗口維護頁還沒有', () => {
    expect(hasManualPage('basics-login')).toBe(true)
    expect(hasManualPage('admin-support-contacts')).toBe(false)
  })

  it('搜尋回傳類型、路徑與片段，Q&A 排在手冊前面', () => {
    const results = searchSupportContent('密碼')
    expect(results.length).toBeGreaterThan(2)
    const firstManual = results.findIndex((r) => r.kind === 'manual')
    expect(results.slice(0, firstManual).every((r) => r.kind === 'faq')).toBe(
      true,
    )
    expect(results.slice(firstManual).every((r) => r.kind === 'manual')).toBe(
      true,
    )
    expect(results[0]).toMatchObject({
      kind: 'faq',
      path: '/support/faq/faq-forgot',
    })
  })
})
