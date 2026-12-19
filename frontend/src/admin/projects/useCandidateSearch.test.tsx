import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CandidatePage, MemberCandidate } from './api'
import { useCandidateSearch } from './useCandidateSearch'

function person(username: string): MemberCandidate {
  return {
    id: `id-${username}`,
    username,
    name_zh: username,
    company_name: null,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('useCandidateSearch', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('不到 2 個字不查詢；停下輸入 300ms 後才查一次', async () => {
    const search = vi.fn(async (): Promise<CandidatePage> => ({
      items: [person('anna')],
      hasMore: false,
    }))
    const { result } = renderHook(() => useCandidateSearch(search))

    act(() => result.current.setQuery('a'))
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(search).not.toHaveBeenCalled()
    expect(result.current.status).toBe('idle')
    expect(result.current.tooShort).toBe(true)

    // 連續輸入：每次都重新計時，只在最後停下後查一次。
    act(() => result.current.setQuery('an'))
    await act(() => vi.advanceTimersByTimeAsync(200))
    act(() => result.current.setQuery('ann'))
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(search).not.toHaveBeenCalled()
    expect(result.current.status).toBe('loading')
    await act(() => vi.advanceTimersByTimeAsync(150))
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledWith('ann')
    expect(result.current.status).toBe('ready')
    expect(result.current.candidates.map((item) => item.username)).toEqual([
      'anna',
    ])
  })

  it('舊關鍵字的回應晚到時不覆蓋新結果', async () => {
    const first = deferred<CandidatePage>()
    const second = deferred<CandidatePage>()
    const search = vi
      .fn<(q: string) => Promise<CandidatePage>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const { result } = renderHook(() => useCandidateSearch(search))

    act(() => result.current.setQuery('an'))
    await act(() => vi.advanceTimersByTimeAsync(300))
    act(() => result.current.setQuery('bo'))
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(search).toHaveBeenCalledTimes(2)

    // 新關鍵字先回，舊關鍵字後回。
    await act(async () => {
      second.resolve({ items: [person('bob')], hasMore: false })
    })
    await act(async () => {
      first.resolve({ items: [person('anna')], hasMore: true })
    })
    expect(result.current.status).toBe('ready')
    expect(result.current.candidates.map((item) => item.username)).toEqual([
      'bob',
    ])
    expect(result.current.hasMore).toBe(false)
  })

  it('關鍵字改變後、新結果回來前不顯示舊清單', async () => {
    const search = vi
      .fn<(q: string) => Promise<CandidatePage>>()
      .mockResolvedValueOnce({ items: [person('anna')], hasMore: false })
      .mockReturnValueOnce(deferred<CandidatePage>().promise)
    const { result } = renderHook(() => useCandidateSearch(search))

    act(() => result.current.setQuery('an'))
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(result.current.candidates).toHaveLength(1)

    act(() => result.current.setQuery('bo'))
    expect(result.current.status).toBe('loading')
    expect(result.current.candidates).toEqual([])
  })

  it('回傳還有更多人時 hasMore 為真；失敗可重試', async () => {
    const search = vi
      .fn<(q: string) => Promise<CandidatePage>>()
      .mockRejectedValueOnce(new Error('網路中斷'))
      .mockResolvedValueOnce({ items: [person('anna')], hasMore: true })
    const { result } = renderHook(() => useCandidateSearch(search))

    act(() => result.current.setQuery('an'))
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(result.current.status).toBe('failed')
    expect(result.current.message).not.toBe('')

    act(() => result.current.retry())
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(result.current.status).toBe('ready')
    expect(result.current.hasMore).toBe(true)
  })
})
