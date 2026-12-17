import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  clearProjectItemDrafts,
  projectItemDraftKey,
  PROJECT_ITEM_DRAFT_TTL_MS,
  readProjectItemDraft,
  removeProjectItemDraft,
  writeProjectItemDraft,
} from './projectItemDraftStorage'

describe('專案項目本機草稿儲存', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('以專案與使用者分隔草稿，並於 24 小時到期', () => {
    writeProjectItemDraft('p1', 'u1', { title: '一號草稿' }, 10_000)
    writeProjectItemDraft('p1', 'u2', { title: '二號草稿' }, 10_000)
    expect(readProjectItemDraft('p1', 'u1', 10_000)?.value).toEqual({
      title: '一號草稿',
    })
    expect(readProjectItemDraft('p1', 'u2', 10_000)?.value).toEqual({
      title: '二號草稿',
    })
    expect(
      readProjectItemDraft('p1', 'u1', 10_000 + PROJECT_ITEM_DRAFT_TTL_MS),
    ).toBeNull()
    expect(localStorage.getItem(projectItemDraftKey('p1', 'u1'))).toBeNull()
    expect(
      localStorage.getItem(projectItemDraftKey('p1', 'u2')),
    ).not.toBeNull()
  })

  it('能移除單一草稿或登出時清除草稿 namespace', () => {
    writeProjectItemDraft('p1', 'u1', { title: '保留' })
    writeProjectItemDraft('p2', 'u1', { title: '登出清理' })
    localStorage.setItem('unrelated', 'keep')
    removeProjectItemDraft('p1', 'u1')
    expect(readProjectItemDraft('p1', 'u1')).toBeNull()
    clearProjectItemDrafts()
    expect(localStorage.length).toBe(1)
    expect(localStorage.getItem('unrelated')).toBe('keep')
  })

  it('瀏覽器拒絕讀取或寫入時回傳失敗而不拋出', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(() => readProjectItemDraft('p1', 'u1')).not.toThrow()
    expect(readProjectItemDraft('p1', 'u1')).toBeNull()

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    expect(writeProjectItemDraft('p1', 'u1', { title: '無法保存' })).toBe(
      false,
    )
  })

  it('無效資料清理失敗時仍安全回傳，登出清理不中斷', () => {
    const key = projectItemDraftKey('p1', 'u1')
    localStorage.setItem(key, '{')
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(() => readProjectItemDraft('p1', 'u1')).not.toThrow()
    expect(readProjectItemDraft('p1', 'u1')).toBeNull()
    expect(removeProjectItemDraft('p1', 'u1')).toBe(false)
    expect(clearProjectItemDrafts()).toBe(false)
  })
})
