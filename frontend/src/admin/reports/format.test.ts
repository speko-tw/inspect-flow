import { expect, it } from 'vitest'

import {
  defectSummary,
  formatContent,
  statusLabel,
  templateLabel,
  formatReportDate,
} from './format'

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

it.each([
  [2, 0, '2 個不符合項目，沒有未改善的缺失'],
  [3, 5, '3 個不符合項目，還有 5 筆缺失未改善'],
  [1, undefined, '1 個不符合項目'],
  [0, 0, null],
] as const)('不符合摘要保留項次與缺失各自單位', (fail, open, expected) => {
  expect(defectSummary(fail, open)).toBe(expected)
})

it('不把 inspection_items 誤當成查驗單張數', () => {
  expect(formatContent({ items: 2, photos: 5 })).toBe('5 張照片')
  expect(formatContent(null)).toBe('—')
})
