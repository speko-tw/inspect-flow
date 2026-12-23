import { expect, it } from 'vitest'

import { templateLabel } from './format'

it('內建樣板代稱一律顯示為系統內建報告樣板', () => {
  expect(templateLabel('InspectFlow R2 demonstration')).toBe(
    '系統內建報告樣板',
  )
  expect(templateLabel('InspectFlow R2 demonstration (built-in 2)')).toBe(
    '系統內建報告樣板',
  )
})

it('自訂樣板照實顯示，沒有名稱時用通稱', () => {
  expect(templateLabel('示範廠自訂樣板')).toBe('示範廠自訂樣板')
  expect(templateLabel('InspectFlow R2 demonstration 自訂')).toBe(
    'InspectFlow R2 demonstration 自訂',
  )
  expect(templateLabel(null)).toBe('報告樣板')
})
