import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  clearProjectItemDrafts,
  onProjectItemDraftsCleared,
  projectItemDraftKey,
  PROJECT_ITEM_DRAFT_TTL_MS,
  purgeExpiredProjectItemDrafts,
  purgeOtherUsersProjectItemDrafts,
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

  it('進頁掃描時清掉所有已逾期或損壞的草稿，保留有效草稿與其他設定', () => {
    writeProjectItemDraft('old', 'u1', { title: '過期' }, 1_000)
    writeProjectItemDraft('fresh', 'u1', { title: '有效' }, 50_000_000)
    localStorage.setItem(projectItemDraftKey('bad', 'u1'), '{')
    localStorage.setItem('unrelated', 'keep')

    purgeExpiredProjectItemDrafts(1_000 + PROJECT_ITEM_DRAFT_TTL_MS)

    expect(localStorage.getItem(projectItemDraftKey('old', 'u1'))).toBeNull()
    expect(localStorage.getItem(projectItemDraftKey('bad', 'u1'))).toBeNull()
    expect(
      localStorage.getItem(projectItemDraftKey('fresh', 'u1')),
    ).not.toBeNull()
    expect(localStorage.getItem('unrelated')).toBe('keep')
  })

  it('清除全部草稿前先通知訂閱者，取消訂閱後不再通知', () => {
    const order: string[] = []
    writeProjectItemDraft('p1', 'u1', { title: '登出清理' })
    const unsubscribe = onProjectItemDraftsCleared(() => {
      order.push(
        localStorage.getItem(projectItemDraftKey('p1', 'u1'))
          ? 'before-remove'
          : 'after-remove',
      )
    })

    clearProjectItemDrafts()
    unsubscribe()
    clearProjectItemDrafts()

    expect(order).toEqual(['before-remove'])
  })

  it('只保留目前使用者的草稿，其他使用者的一律清掉', () => {
    writeProjectItemDraft('p1', 'me', { title: '自己的' })
    writeProjectItemDraft('p2', 'me', { title: '自己的二' })
    writeProjectItemDraft('p1', 'b:me', { title: '別人，名稱以 me 結尾' })
    writeProjectItemDraft('p1', 'you', { title: '別人' })
    localStorage.setItem('unrelated', 'keep')

    purgeOtherUsersProjectItemDrafts('me')

    expect(
      localStorage.getItem(projectItemDraftKey('p1', 'me')),
    ).not.toBeNull()
    expect(
      localStorage.getItem(projectItemDraftKey('p2', 'me')),
    ).not.toBeNull()
    expect(localStorage.getItem(projectItemDraftKey('p1', 'b:me'))).toBeNull()
    expect(localStorage.getItem(projectItemDraftKey('p1', 'you'))).toBeNull()
    expect(localStorage.getItem('unrelated')).toBe('keep')
  })
})
