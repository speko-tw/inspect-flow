import { expect, it } from 'vitest'

import { statusLabel, templateLabel, formatReportDate } from './format'

it('內建與否看後端旗標，改名後仍標示內建，名稱相像也不誤認', () => {
  expect(
    templateLabel({
      template_name: '廠內通用表',
      template_version: 2,
      template_is_builtin: true,
    }),
  ).toBe('廠內通用表・v2（系統內建）')
  expect(
    templateLabel({
      template_name: '通用自主檢查表',
      template_version: 1,
      template_is_builtin: false,
    }),
  ).toBe('通用自主檢查表・v1')
})

it('沒有樣板資訊時只說報告樣板，不顯示空白版次', () => {
  expect(templateLabel({})).toBe('報告樣板')
  expect(templateLabel({ template_name: '示範廠自訂樣板' })).toBe(
    '示範廠自訂樣板',
  )
})

it('系統更新造成的過期不叫「資料已變動」', () => {
  expect(statusLabel({ status: 'EXPIRED', system_updated: true })).toBe(
    '需重新產生',
  )
  expect(statusLabel({ status: 'EXPIRED', system_updated: false })).toBe(
    '資料已變動',
  )
  expect(statusLabel({ status: 'ISSUED', system_updated: true })).toBe(
    '已核發',
  )
})

it.each([
  ['2026-12-22', '2026/12/22'],
  ['2026-12-21T18:00:00Z', '2026/12/22'],
  [null, '—'],
  [undefined, '—'],
])('報告日期 %s 統一顯示 %s，不替日期值補時刻', (value, expected) => {
  expect(formatReportDate(value)).toBe(expected)
})
