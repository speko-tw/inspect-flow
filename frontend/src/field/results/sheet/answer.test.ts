import { describe, expect, it } from 'vitest'
import type { SheetPoint } from '../../../sheets'
import {
  answerBody,
  completionBody,
  answerErrors,
  answerFrom,
  outsideStandard,
  remaining,
  resultBody,
} from './answer'

import { point, sheet } from './testFixtures'

describe('T32 輸入與規則', () => {
  it('未代登不帶身分資料，選成員時不帶外部姓名', () => {
    const value = {
      inspection_date: '2026-12-25',
      proxy_entry: false,
      actual_inspector: 'DEMO',
      actual_inspector_identity_type: 'EXTERNAL',
    }
    expect(completionBody(value)).toEqual({
      inspection_date: '2026-12-25',
      proxy_entry: false,
    })
    expect(
      completionBody({
        ...value,
        proxy_entry: true,
        actual_inspector_identity_type: 'PROJECT_MEMBER',
        actual_inspector_project_member_id: 'member-1',
      }),
    ).toEqual({
      inspection_date: '2026-12-25',
      proxy_entry: true,
      actual_inspector_identity_type: 'PROJECT_MEMBER',
      actual_inspector_project_member_id: 'member-1',
    })
  })

  it('SHT-AC60/64：FAIL 半填可草稿，完整才寫有效結果', () => {
    const value = {
      ...answerFrom(point),
      outcome: 'FAIL' as const,
      measurements: { length: '250' },
    }
    expect(answerErrors(point, value, sheet)).toEqual({
      '/severity': 'field.required',
      '/comment': 'field.required',
    })
    expect(answerBody(value)).toMatchObject({
      outcome: 'FAIL',
      severity: null,
    })
    expect(
      answerErrors(
        point,
        { ...value, severity: 'MINOR', comment: '凹痕' },
        sheet,
      ),
    ).toEqual({})
  })
  it('SHT-AC63：兩種不適用的必填規則不同，免實測與照片', () => {
    const value = {
      ...answerFrom(point),
      outcome: 'NA' as const,
      na_kind: 'NONE' as const,
    }
    expect(answerErrors(point, value, sheet)).toEqual({})
    expect(
      answerErrors(point, { ...value, na_kind: 'CANNOT_MEASURE' }, sheet),
    ).toEqual({ '/na_reason': 'field.required' })
    expect(
      resultBody(point, { ...value, measurements: { length: '250' } }),
    ).toMatchObject({ measurements: [], expected_revision: null })
  })
  it('選填實測留白省略，必填不可略過', () => {
    const value = {
      ...answerFrom(point),
      outcome: 'PASS' as const,
      measurements: { length: '200', note: '' },
    }
    expect(answerErrors(point, value, sheet)).toEqual({})
    expect(answerBody(value).measurements).toEqual([
      { field_id: 'length', value: '200' },
    ])
  })
  it('本地先標出格式錯誤的數字實測值', () => {
    const value = {
      ...answerFrom(point),
      outcome: 'PASS' as const,
      measurements: { length: '12 mm' },
    }

    expect(answerErrors(point, value, sheet)).toEqual({
      '/measurements/0/value': 'field.invalid',
    })
  })
  it.each([
    ['<=', '200', false],
    ['<=', '250', true],
    ['<', '200', true],
    ['>=', '200', false],
    ['>', '200', true],
    ['=', '200', false],
    ['=', '200.1', true],
    ['<=', '250 mm', false],
  ])('SHT-AC65：%s %s 只提醒不代判', (condition, length, expected) => {
    const row = {
      ...point,
      numeric_standard: { ...point.numeric_standard!, condition },
    }
    const value = {
      ...answerFrom(row),
      outcome: 'PASS' as const,
      measurements: { length },
    }
    expect(outsideStandard(row, value)).toBe(expected)
    expect(outsideStandard(row, { ...value, outcome: 'FAIL' })).toBe(false)
    expect(value.outcome).toBe('PASS')
  })
  it('SHT-AC65：容差的十進位邊界不因浮點誤差誤報', () => {
    const row = {
      ...point,
      numeric_standard: {
        ...point.numeric_standard!,
        condition: 'range',
        range_form: 'tolerance',
        value: '0.3',
        tolerance: '0.1',
      },
    }
    const value = {
      ...answerFrom(row),
      outcome: 'PASS' as const,
      measurements: { length: '0.4' },
    }
    expect(outsideStandard(row, value)).toBe(false)
    expect(
      outsideStandard(row, { ...value, measurements: { length: '0.4001' } }),
    ).toBe(true)
  })
  it('上下界、容差與單邊標準可比，缺值或文字不猜', () => {
    const value = {
      ...answerFrom(point),
      outcome: 'PASS' as const,
      measurements: { length: '210' },
    }
    const interval = {
      ...point,
      numeric_standard: {
        ...point.numeric_standard!,
        condition: 'range',
        range_form: 'interval',
        lower_bound: '190',
        upper_bound: '210',
      },
    }
    expect(outsideStandard(interval, value)).toBe(false)
    expect(
      outsideStandard(interval, { ...value, measurements: { length: '211' } }),
    ).toBe(true)
    const tolerance = {
      ...point,
      numeric_standard: {
        ...point.numeric_standard!,
        condition: 'range',
        tolerance: '5',
      },
    }
    expect(outsideStandard(tolerance, value)).toBe(true)
    expect(outsideStandard({ ...point, numeric_standard: null }, value)).toBe(
      false,
    )
  })
  it('SHT-AC68：跨項正序與反序皆檢查日期，不計算持壓時間', () => {
    const start = {
      ...point,
      measurement_fields: [
        {
          ...point.measurement_fields[0]!,
          field_id: 'start',
          field_type: 'datetime' as const,
          time_role: 'START' as const,
        },
      ],
    }
    const end = {
      ...point,
      point_id: 'point-2',
      measurement_fields: [
        {
          ...start.measurement_fields[0]!,
          field_id: 'end',
          time_role: 'END' as const,
        },
      ],
    }
    const value = {
      ...answerFrom(start),
      outcome: 'PASS' as const,
      measurements: { start: '2026-12-26T10:00' },
    }
    const withEnd = {
      ...sheet,
      points: [
        start,
        {
          ...end,
          result: {
            measurements: [{ field_id: 'end', value: '2026-12-25T10:00' }],
          } as SheetPoint['result'],
        },
      ],
    }
    expect(answerErrors(start, value, withEnd)).toEqual({
      '/measurements/0/value': 'inspection_result.end_before_start',
    })
    expect(
      answerErrors(start, value, { ...sheet, points: [start, end] }),
    ).toEqual({})
  })
  it('SHT-AC98：草稿優先，完整進度不拿已判定數替代', () => {
    expect(
      remaining({
        ...sheet,
        progress: {
          ...sheet.progress,
          point_count: 5,
          complete_count: 1,
          judged_count: 3,
          draft_count: 2,
        },
      }),
    ).toBe(4)
  })
})
