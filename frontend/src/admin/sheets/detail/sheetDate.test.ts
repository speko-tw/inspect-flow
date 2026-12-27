import { describe, expect, it } from 'vitest'

import { formatSheetDate } from './sheetDate'

describe('單頁日期格式', () => {
  it.each([
    ['2026-12-24', '2026/12/24'],
    ['2026-12-24T09:14', '2026/12/24 09:14'],
    ['2026-12-24T01:14:59Z', '2026/12/24 09:14'],
    ['2026-12-23T23:14:00Z', '2026/12/24 07:14'],
    [null, ''],
  ])('%s 顯示為 %s', (input, expected) => {
    expect(formatSheetDate(input)).toBe(expected)
  })
})
