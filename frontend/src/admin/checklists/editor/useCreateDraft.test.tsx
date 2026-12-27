import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  projectItemDraftKey,
  readProjectItemDraft,
  writeProjectItemDraft,
} from '../../../shared/projectItemDraftStorage'
import { useCreateDraft } from './useCreateDraft'

type Value = { title: string }
const P = 'project-1'
const U = 'user-1'

/** 一個「分頁」：同帳號同專案各自一個 hook，共用同一份儲存空間。 */
function tab(value: Value, initialSavedAt: number | null = null) {
  return renderHook(
    (props: { draft: Value; dirty: boolean }) =>
      useCreateDraft<Value>({
        projectId: P,
        userId: U,
        draft: props.draft,
        enabled: true,
        dirty: props.dirty,
        initialSavedAt,
      }),
    { initialProps: { draft: value, dirty: true } },
  )
}

const stored = () => readProjectItemDraft<Value>(P, U)

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 0))
})

describe('同帳號同專案開兩個分頁的草稿（不互相蓋掉）', () => {
  it('單一分頁照常暫存', () => {
    tab({ title: '甲' })
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('甲')
  })

  it('B 先存了較新的草稿，A 之後的暫存不覆蓋，並回報衝突', () => {
    const a = tab({ title: 'A 舊內容' })
    // A 還沒暫存；B 開頁並存了新草稿。
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 5))
    writeProjectItemDraft(P, U, { title: 'B 較新的草稿' })
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 10))
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('B 較新的草稿')
    expect(a.result.current.conflict?.value.title).toBe('B 較新的草稿')
    // A 繼續輸入也不會寫。
    a.rerender({ draft: { title: 'A 又改了' }, dirty: true })
    act(() => void vi.advanceTimersByTime(1000))
    expect(stored()?.value.title).toBe('B 較新的草稿')
  })

  it('A 自己寫過之後，B 才存：storage 事件馬上讓 A 停止並回報', () => {
    const a = tab({ title: 'A 內容' })
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('A 內容')
    vi.setSystemTime(new Date(2026, 11, 28, 10, 1, 0))
    writeProjectItemDraft(P, U, { title: 'B 後來存的' })
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: projectItemDraftKey(P, U),
          newValue: localStorage.getItem(projectItemDraftKey(P, U)),
        }),
      )
    })
    expect(a.result.current.conflict?.value.title).toBe('B 後來存的')
    a.rerender({ draft: { title: 'A 再輸入' }, dirty: true })
    act(() => void vi.advanceTimersByTime(1000))
    expect(stored()?.value.title).toBe('B 後來存的')
  })

  it('選另一個分頁的：拿到它的內容，之後從那份接著暫存', () => {
    const a = tab({ title: 'A 內容' })
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 30))
    writeProjectItemDraft(P, U, { title: 'B 草稿' })
    act(() => void vi.advanceTimersByTime(500))
    let taken: Value | null = null
    act(() => {
      taken = a.result.current.resolve('theirs')
    })
    expect(taken).toEqual({ title: 'B 草稿' })
    expect(a.result.current.conflict).toBeNull()
    a.rerender({ draft: { title: 'B 草稿，接著改' }, dirty: true })
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('B 草稿，接著改')
  })

  it('選這個分頁的：寫回並蓋掉另一份（使用者的選擇），之後正常暫存', () => {
    const a = tab({ title: 'A 內容' })
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 30))
    writeProjectItemDraft(P, U, { title: 'B 草稿' })
    act(() => void vi.advanceTimersByTime(500))
    expect(a.result.current.conflict).not.toBeNull()
    act(() => void a.result.current.resolve('mine', { title: 'A 內容' }))
    expect(stored()?.value.title).toBe('A 內容')
    expect(a.result.current.conflict).toBeNull()
    a.rerender({ draft: { title: 'A 再改' }, dirty: true })
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('A 再改')
  })

  it('衝突中內容清空（不再 dirty）也不會把另一個分頁的草稿刪掉', () => {
    const a = tab({ title: 'A 內容' })
    act(() => void vi.advanceTimersByTime(500))
    vi.setSystemTime(new Date(2026, 11, 28, 10, 2, 0))
    writeProjectItemDraft(P, U, { title: 'B 草稿' })
    a.rerender({ draft: { title: '' }, dirty: false })
    expect(stored()?.value.title).toBe('B 草稿')
  })

  it('兩份都沒遺失：衝突期間儲存空間是對方的，這一頁的內容仍在畫面上', () => {
    const a = tab({ title: 'A 內容' })
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 30))
    writeProjectItemDraft(P, U, { title: 'B 草稿' })
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('B 草稿')
    expect(a.result.current.conflict?.value.title).toBe('B 草稿')
  })

  it('建立成功只清自己那一版：自己寫的清掉，別的分頁較新的留著', () => {
    const a = tab({ title: 'A 內容' })
    act(() => void vi.advanceTimersByTime(500))
    act(() => a.result.current.clearMine())
    expect(stored()).toBeNull()
    const b = tab({ title: 'B 內容' })
    act(() => void vi.advanceTimersByTime(500))
    expect(stored()?.value.title).toBe('B 內容')
    // A 這一頁不知道 B 存了更新的草稿，建立成功時不能刪它。
    vi.setSystemTime(new Date(2026, 11, 28, 10, 5, 0))
    const c = tab({ title: 'C 內容' }, stored()!.savedAt)
    vi.setSystemTime(new Date(2026, 11, 28, 10, 6, 0))
    writeProjectItemDraft(P, U, { title: 'D 更新的草稿' })
    act(() => c.result.current.clearMine())
    expect(stored()?.value.title).toBe('D 更新的草稿')
    expect(c.result.current.conflict?.value.title).toBe('D 更新的草稿')
    void b
  })
})
