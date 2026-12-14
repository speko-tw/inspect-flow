import { describe, expect, it } from 'vitest'

import { formatFieldTime, photoCountText } from './fieldTime'

describe('現場時間與照片張數說法（T26-1、T27-1）', () => {
  it('時間統一為 YYYY/M/D HH:mm，月日不補零、時分補零', () => {
    const date = new Date(2026, 0, 5, 9, 7)
    expect(formatFieldTime(date.toISOString())).toBe('2026/1/5 09:07')
    const evening = new Date(2026, 11, 13, 21, 30)
    expect(formatFieldTime(evening.toISOString())).toBe('2026/12/13 21:30')
  })

  it('無法解析的時間原樣回傳，不偽造日期', () => {
    expect(formatFieldTime('not-a-date')).toBe('not-a-date')
  })

  it('夠了加 ✓，不夠說還差幾張', () => {
    expect(photoCountText(2, 1)).toBe('已拍 2 張，需至少 1 張 ✓')
    expect(photoCountText(0, 2)).toBe('已拍 0 張，需至少 2 張，還差 2 張')
    expect(photoCountText(1, 1)).toBe('已拍 1 張，需至少 1 張 ✓')
  })

  it('是否足夠以後端算出的缺張數為準', () => {
    expect(photoCountText(3, 2, 1)).toBe('已拍 3 張，需至少 2 張，還差 1 張')
    expect(photoCountText(0, 0, 0)).toBe('已拍 0 張，需至少 0 張 ✓')
  })
})
