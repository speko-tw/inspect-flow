import { describe, expect, it } from 'vitest'

import {
  blankPointRow,
  filledPointRows,
  formatPointStandard,
  formatPointRowStandard,
  MAX_INSPECTION_POINTS,
  parseBatchRows,
  parseInspectionStandard,
  rowToPoint,
  validatePointRows,
} from './batchRows'

describe('專案項次表格共用列核心', () => {
  it.each([
    ['≥ 5', '>= 5'],
    ['５～１０', '5～10'],
    ['１０ ＋／－ ０．５', '10 ± 0.5'],
    ['≤ -0.5', '<= -0.5'],
  ])('解析全半形數值標準 %s', (raw) => {
    expect(parseInspectionStandard(raw)).not.toBeNull()
  })

  it('標準解析後使用既有格式器可往返顯示', () => {
    const parsed = parseInspectionStandard('５～１０', 'cm')
    expect(parsed).not.toBeNull()
    const point = rowToPoint(
      {
        ...blankPointRow('roundtrip-row'),
        title: '長度',
        judgment: 'numeric',
        standard: '5～10',
        unit: 'cm',
      },
      1,
    )
    expect(formatPointStandard(point)).toBe('5～10 cm')
    expect(point.clientKey).toBe('roundtrip-row')
    expect(
      rowToPoint(
        {
          ...blankPointRow('roundtrip-row'),
          title: '長度',
          judgment: 'numeric',
          standard: '5～10',
          unit: 'cm',
        },
        1,
      ),
    ).toEqual(point)
    expect(
      formatPointRowStandard({
        ...blankPointRow('preview-row'),
        judgment: 'numeric',
        standard: '５～１０',
        unit: 'cm',
      }),
    ).toBe('→ 5 到 10 cm')
    expect(
      formatPointRowStandard({
        ...blankPointRow('preview-bound'),
        judgment: 'numeric',
        standard: '≥ 0.5',
        unit: 'MPa',
      }),
    ).toBe('→ 0.5 以上 MPa')
  })

  it('不把連字號猜成區間，並保留負數界限', () => {
    expect(parseInspectionStandard('5-10')).toBeNull()
    expect(parseInspectionStandard('≥ -5')?.value).toBe('-5')
  })

  it('以引號解析 TSV 欄內換行與 CRLF，且略過表頭', () => {
    const parsed = parseBatchRows(
      '項次名稱\t判定\t標準內容\t單位\t照片至少\t說明\r\n' +
        '出水壓力\t數值\t≥ 0.5\tMPa\t1\t"第一行\r\n第二行"\r\n',
    )
    expect(parsed.format).toBe('tsv')
    expect(parsed.headerSkips).toBe(1)
    expect(parsed.baselineColumns).toBe(6)
    expect(parsed.rows[0].instruction).toBe('第一行\r\n第二行')
    expect(parsed.issues).toEqual([])
    expect(
      parseBatchRows(
        '項次名稱\t判定\t標準內容\t單位\t照片至少\t說明\r\n' +
          '出水壓力\t數值\t≥ 0.5\tMPa\t1\t"第一行\r\n第二行"\r\n',
      ),
    ).toEqual(parsed)
  })

  it('沒有 Tab 時採 RFC 4180 CSV，處理逗號、雙引號與換行', () => {
    const parsed = parseBatchRows(
      '項次名稱,判定,標準內容,單位,照片至少,說明\r\n' +
        '目視檢查,文字,"無破損,無鬆脫",,1,"第一行\r\n第二行"\r\n',
    )
    expect(parsed.format).toBe('csv')
    expect(parsed.rows[0].standard).toBe('無破損,無鬆脫')
    expect(parsed.rows[0].instruction).toBe('第一行\r\n第二行')
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({
        field: 'standard',
        severity: 'warning',
      }),
    )
  })

  it('以多數欄數為基準並把格式問題與欄數疑慮分級', () => {
    const parsed = parseBatchRows(
      '出水壓力\t數值\t≥ 0.5\tMPa\t1\t記錄\n' +
        '水帶長度\t數值\t5～10\tm\t1\t量測\n' +
        '消防栓標示\t待確認\t\t\t0\n',
    )
    expect(parsed.baselineColumns).toBe(6)
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ row: 2, severity: 'warning' }),
    )
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({
        row: 2,
        field: 'judgment',
        severity: 'error',
      }),
    )
  })

  it('拒絕格式錯誤的引號，不會默默吞掉資料', () => {
    expect(parseBatchRows('項次,判定\n"未關閉,文字').parseError).toBe(
      '引號未成對',
    )
  })

  it('不把有效資料列中的「名稱／判定」文字誤認成表頭', () => {
    const parsed = parseBatchRows('名稱\t文字\t判定\t\t1\t說明')
    expect(parsed.headerSkips).toBe(0)
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]).toMatchObject({
      title: '名稱',
      judgment: 'text',
      standard: '判定',
      instruction: '說明',
    })
    expect(parsed.issues).toEqual([])
  })

  it('保留只填照片數的無效列並回報照片欄錯誤', () => {
    const parsed = parseBatchRows(
      '有效項次\t文字\t無破損\t\t1\t\n' + '\t\t\t\t錯誤照片數\t',
    )
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[1].photos).toBe('錯誤照片數')
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ row: 1, field: 'photos', severity: 'error' }),
    )
    expect(filledPointRows([parsed.rows[1]])).toHaveLength(1)
  })

  it('照片至少數符合既有 API 的 1 到 20 範圍', () => {
    const rows = [
      {
        ...blankPointRow('photo-zero'),
        title: '零張',
        judgment: 'none' as const,
        photos: '0',
      },
      {
        ...blankPointRow('photo-one'),
        title: '一張',
        judgment: 'none' as const,
        photos: '1',
      },
      {
        ...blankPointRow('photo-twenty'),
        title: '二十張',
        judgment: 'none' as const,
        photos: '20',
      },
    ]
    expect(validatePointRows(rows)['photo-zero:photos']).toBe(
      '照片至少請輸入 1 到 20 的整數',
    )
    expect(validatePointRows(rows)).not.toHaveProperty('photo-one:photos')
    expect(validatePointRows(rows)).not.toHaveProperty('photo-twenty:photos')
  })

  it('保留引號說明中的首尾空白與 CRLF', () => {
    const parsed = parseBatchRows(
      '外觀\t文字\t無破損\t\t1\t"  第一行\r\n第二行  "\r\n',
    )
    expect(parsed.rows[0].instruction).toBe('  第一行\r\n第二行  ')
  })

  it('將列轉成既有 InspectionPoint shape，並驗證 200 項次上限', () => {
    const input = {
      ...blankPointRow('pressure-row'),
      title: '壓力',
      judgment: 'numeric' as const,
      standard: '≥ 0.5',
      unit: 'MPa',
    }
    const point = rowToPoint(input, 3)
    expect(point).toMatchObject({
      sequence: 3,
      title: '壓力',
      numeric_standard: { condition: '>=', value: '0.5', unit: 'MPa' },
      measurement_fields: [{ name: '壓力', field_type: 'number', unit: null }],
    })
    expect(point.clientKey).toBe('pressure-row')
    expect(point.measurement_fields[0].clientKey).toBe('pressure-row')
    expect(rowToPoint(input, 3)).toEqual(point)
    const rows = Array.from(
      { length: MAX_INSPECTION_POINTS + 1 },
      (_, index) => ({
        ...blankPointRow(`limit-row-${index}`),
        title: `項次 ${index + 1}`,
        judgment: 'none' as const,
      }),
    )
    expect(validatePointRows(rows)['item:rows']).toBe('最多可建立 200 個項次')
  })
})
