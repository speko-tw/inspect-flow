import { describe, expect, it } from 'vitest'

import contract from '../fixtures/report-name-contract.json'
import { sheetRow } from './fixtures'
import {
  activeFilterCount,
  checkSelection,
  composeName,
  conformText,
  dateLabel,
  expectedTitle,
  filterOptions,
  ineligibleText,
  locationText,
  nonconformingCount,
  mixedTypesText,
  sublineParts,
} from './pickerModel'

describe('不能選的原因', () => {
  it('已完成的單沒有原因，作廢與未完成各說各的', () => {
    expect(ineligibleText(sheetRow('a'))).toBeNull()
    expect(
      ineligibleText(
        sheetRow('b', { eligible: false, ineligible_reason: 'VOIDED' }),
      ),
    ).toBe('已作廢，不能做報告')
    expect(
      ineligibleText(
        sheetRow('c', { eligible: false, ineligible_reason: 'NOT_COMPLETED' }),
      ),
    ).toBe('還沒完成，完成後才能做報告')
  })
})

describe('副行', () => {
  it('進料寫進場日，其餘寫檢查日；位置由樓層、分區、補充說明組成', () => {
    expect(dateLabel(sheetRow('a', { inspection_type: 'INTAKE' }))).toBe(
      '進場日 2026/12/20',
    )
    expect(dateLabel(sheetRow('a'))).toBe('檢查日 2026/12/20')
    expect(dateLabel(sheetRow('a', { inspection_date: null }))).toBeNull()
    expect(
      locationText(
        sheetRow('a', {
          location: { zone_id: null, name: '機房', floor: '2F', text: '北側' },
        }),
      ),
    ).toBe('2F 機房 北側')
  })

  it('符合 a/b 的 b 不含不適用；有不適用寫件數，不符合另用紅色標籤', () => {
    expect(conformText(sheetRow('a'))).toBe('符合 4/5')
    expect(nonconformingCount(sheetRow('a'))).toBe(1)
    expect(
      conformText(
        sheetRow('b', {
          result_summary: {
            conforming: 1,
            nonconforming: 0,
            not_applicable: 1,
          },
        }),
      ),
    ).toBe('符合 1/1、不適用 1')
    expect(
      conformText(
        sheetRow('c', {
          result_summary: {
            conforming: 0,
            nonconforming: 0,
            not_applicable: 3,
          },
        }),
      ),
    ).toBe('不適用 3')
    expect(
      conformText(
        sheetRow('d', {
          result_summary: {
            conforming: 0,
            nonconforming: 0,
            not_applicable: 0,
          },
        }),
      ),
    ).toBeNull()
  })

  it('沒有的欄位不寫，不留空的分隔', () => {
    const row = sheetRow('a', {
      location: { zone_id: null, name: null, floor: null, text: null },
      inspection_date: null,
      result_summary: { conforming: 0, nonconforming: 0, not_applicable: 0 },
    })
    expect(sublineParts(row)).toEqual(['DEMO 檢查表'])
  })
})

describe('選取檢查', () => {
  it('自主檢查與抽查混選是阻擋；混類型、缺失只是提醒', () => {
    const check = checkSelection([
      sheetRow('a', { inspection_level: 1 }),
      sheetRow('b', { inspection_level: 2, open_defects: 2 }),
      sheetRow('c', { inspection_type: 'TEST', open_defects: 1 }),
    ])
    expect(check.levelConflict).toBe(true)
    expect(check.types).toEqual(['BUILD', 'TEST'])
    expect(check.openDefects).toBe(3)
  })

  it('分組數依（系統名稱，類型）算', () => {
    const rows = [
      sheetRow('a'),
      sheetRow('b'),
      sheetRow('c', { system: { name: '空調', code: 'AC' } }),
      sheetRow('d', { inspection_type: 'TEST' }),
    ]
    expect(checkSelection(rows).groupCount).toBe(3)
    expect(checkSelection([rows[0], rows[1]]).groupCount).toBe(1)
  })

  it('混類型提醒用白話列出類型', () => {
    expect(mixedTypesText(['INTAKE'])).toBeNull()
    expect(mixedTypesText(['INTAKE', 'TEST'])).toBe(
      '你選了進料、測試2 種類型，報告會各印各的表頭',
    )
  })
})

describe('預定標題與篩選選項', () => {
  it('預定標題與後端同一個規則：契約檔的每一筆都要對得上', () => {
    for (const entry of contract.cases) {
      const [year, month, day] = entry.today.split('-').map(Number)
      expect(
        composeName(entry.titles, new Date(year, month - 1, day)),
        entry.name,
      ).toBe(entry.expected)
    }
    expect(expectedTitle([], new Date())).toBe('')
  })

  it('標題是首張檢查表名稱等 N 項查驗報告加日期；單一分項不寫「等 N 項」', () => {
    const day = new Date(2026, 11, 27)
    expect(expectedTitle([sheetRow('a'), sheetRow('b')], day)).toBe(
      'DEMO 檢查表等 2 項查驗報告 2026/12/27',
    )
    expect(expectedTitle([sheetRow('a')], day)).toBe(
      'DEMO 檢查表查驗報告 2026/12/27',
    )
    const item = (id: string, title: string) => ({
      id,
      title,
      eligible: true,
      ineligible_reason: null,
      point_ids: [],
      photo_ids: [],
    })
    expect(
      expectedTitle(
        [sheetRow('a', { items: [item('i1', '甲表'), item('i2', '乙表')] })],
        day,
      ),
    ).toBe('甲表等 2 項查驗報告 2026/12/27')
  })

  it('篩選選項由完整清單整理，系統依中文排序、位置與批次去重', () => {
    const options = filterOptions([
      sheetRow('a', { system: { name: '空調', code: null } }),
      sheetRow('b', { batch: { id: 'b1', name: '第一批' } }),
      sheetRow('c', { batch: { id: 'b1', name: '第一批' } }),
      sheetRow('d', {
        location: { zone_id: 'z2', floor: '', name: '', text: null },
      }),
    ])
    expect(options.systems).toHaveLength(2)
    expect(options.zones).toEqual([
      { id: 'z1', label: '1F 機房' },
      { id: 'z2', label: '未填位置' },
    ])
    expect(options.batches).toEqual([{ id: 'b1', name: '第一批' }])
  })

  it('篩選數：日期起迄算一個條件', () => {
    expect(
      activeFilterCount({
        inspection_type: 'TEST',
        inspection_date_from: '2026-12-01',
        inspection_date_to: '2026-12-31',
      }),
    ).toBe(2)
    expect(activeFilterCount({})).toBe(0)
  })
})
