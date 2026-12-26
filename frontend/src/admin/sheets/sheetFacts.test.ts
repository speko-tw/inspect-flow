import { describe, expect, it } from 'vitest'

import sheetFixture from '../../sheets/fixtures/sheets.get.response.json'
import type { Sheet } from '../../sheets'
import {
  locationLabel,
  nextStep,
  selectableKind,
  sheetBadgeStatus,
} from './sheetFacts'

const baseSheet = sheetFixture as Sheet

function withSheet(overrides: Partial<Sheet>): Sheet {
  return { ...baseSheet, ...overrides }
}

describe('nextStep', () => {
  it.each([
    ['DRAFT', '還沒派出'],
    ['PENDING', '等現場開始'],
    ['IN_PROGRESS', '現場還有 3 項沒填齊'],
    ['CANCELLED', '不算進度'],
  ] as const)('%s 顯示對應下一步', (status, expected) => {
    const sheet = withSheet({
      status,
      progress: { ...baseSheet.progress, point_count: 5, complete_count: 2 },
      report_refs: [],
    })
    expect(nextStep(sheet)).toBe(expected)
  })

  it.each([
    [1, [], '有不符合，待處理'],
    [0, [{ id: 'r1', number: 'R-001', state: 'ISSUED' }], '已收進報告 R-001'],
    [0, [], '可以做成報告'],
  ] as const)(
    '已完成單依缺失與報告引用產生下一步',
    (open, reportRefs, expected) => {
      const sheet = withSheet({
        status: 'COMPLETED',
        deficiency: { ...baseSheet.deficiency, open },
        report_refs: [...reportRefs],
      })
      expect(nextStep(sheet)).toBe(expected)
    },
  )
})

describe('selectableKind', () => {
  it('只允許 allowed_actions 中的派出或報告動作', () => {
    expect(
      selectableKind(
        withSheet({ status: 'DRAFT', allowed_actions: ['dispatch'] }),
      ),
    ).toBe('dispatch')
    expect(
      selectableKind(withSheet({ status: 'DRAFT', allowed_actions: [] })),
    ).toBeNull()
    expect(
      selectableKind(
        withSheet({ status: 'COMPLETED', allowed_actions: ['make_report'] }),
      ),
    ).toBe('report')
    expect(
      selectableKind(
        withSheet({
          status: 'COMPLETED',
          allowed_actions: ['make_report'],
          report_refs: [{ id: 'r1', number: 'R-001', state: 'ISSUED' }],
        }),
      ),
    ).toBeNull()
  })
})

describe('locationLabel', () => {
  it('合併位置並處理空值', () => {
    expect(locationLabel(baseSheet)).toBe('3F 東區／機房北側')
    expect(locationLabel(withSheet({ zone: null, location_text: null }))).toBe(
      '未填位置',
    )
  })
})

describe('完成狀態與缺失提示', () => {
  it.each([
    [0, 'COMPLETED'],
    [1, 'DEFICIENCY_OPEN'],
  ] as const)('未改善缺失 %s', (open, status) => {
    const sheet = withSheet({
      status: 'COMPLETED',
      deficiency: { total: open, open },
    })
    expect(sheetBadgeStatus(sheet)).toBe(status)
  })

  it('其他狀態直接對應，已取消對應作廢', () => {
    expect(sheetBadgeStatus(withSheet({ status: 'DRAFT' }))).toBe('DRAFT')
    expect(sheetBadgeStatus(withSheet({ status: 'CANCELLED' }))).toBe('VOIDED')
  })
})
