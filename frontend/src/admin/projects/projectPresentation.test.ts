import { describe, expect, it } from 'vitest'
import { projectDate } from './projectPresentation'

describe('B4a T35-1 純日期呈現', () => {
  it('跨月份與日數使用 YYYY/M/D，空值保留破折號', () => {
    expect(projectDate('2026-12-10')).toBe('2026/12/10')
    expect(projectDate('2027-04-01')).toBe('2027/4/1')
    expect(projectDate(null)).toBe('—')
  })
})
