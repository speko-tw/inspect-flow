import { describe, expect, it } from 'vitest'

import {
  blankPointRow,
  filledPointRows,
  formatPointStandard,
  formatPointRowStandard,
  looksLikeTablePaste,
  MAX_INSPECTION_POINTS,
  numericStandardError,
  parseBatchRows,
  parseInspectionStandard,
  rowToPoint,
  validatePointRows,
} from './batchRows'

describe('專案檢查項目表格共用列核心', () => {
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

  it('將列轉成既有 InspectionPoint shape，並驗證 200 檢查項目上限', () => {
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
    expect(validatePointRows(rows)['item:rows']).toBe(
      '最多可建立 200 個檢查項目',
    )
  })

  it('裸「標準值 ± 誤差」是 range／tolerance，「= 標準值 ± 誤差」才是等於', () => {
    expect(parseInspectionStandard('10 ± 0.5', 'mm')).toEqual({
      value: '10',
      condition: 'range',
      unit: 'mm',
      tolerance: '0.5',
      range_form: 'tolerance',
      lower_bound: null,
      upper_bound: null,
    })
    expect(parseInspectionStandard('= 10 ± 0.5', 'mm')).toEqual({
      value: '10',
      condition: '=',
      unit: 'mm',
      tolerance: '0.5',
    })
    // 預覽與範本編輯器一致：tolerance 範圍不會被當成區間印成 null 到 null。
    expect(
      formatPointRowStandard({
        ...blankPointRow('tolerance-preview'),
        judgment: 'numeric',
        standard: '10 ± 0.5',
        unit: 'mm',
      }),
    ).toBe('→ 10 ± 0.5 mm')
  })

  it('預覽 ≥／≤ 帶誤差時補印誤差，不默默丟掉', () => {
    const preview = (standard: string) =>
      formatPointRowStandard({
        ...blankPointRow('preview-tolerance'),
        judgment: 'numeric',
        standard,
        unit: 'MPa',
      })
    expect(preview('≥ 0.5 ± 0.1')).toBe('→ 0.5 以上 MPa（± 0.1）')
    expect(preview('≤ 0.5 ± 0.1')).toBe('→ 0.5 以下 MPa（± 0.1）')
    expect(preview('≥ 0.5')).toBe('→ 0.5 以上 MPa')
  })

  it.each([
    ['≥ 0.5', 'MPa', '≥ 0.5 MPa'],
    ['5～10', 'cm', '5～10 cm'],
    ['10 ± 0.5', 'mm', '10 ± 0.5 mm'],
    ['= 10 ± 0.5', 'mm', '＝ 10 ± 0.5 mm'],
  ])(
    '四種條件 %s 轉成項次後格式化再解析仍得到同一標準',
    (raw, unit, shown) => {
      const row = {
        ...blankPointRow('roundtrip'),
        title: '往返',
        judgment: 'numeric' as const,
        standard: raw,
        unit,
      }
      const point = rowToPoint(row, 1)
      const formatted = formatPointStandard(point)
      expect(formatted).toBe(shown)
      const reparsed = parseInspectionStandard(formatted, unit)
      expect(reparsed).toEqual(parseInspectionStandard(raw, unit))
      expect(point.numeric_standard).toMatchObject(reparsed ?? {})
    },
  )

  it.each([
    ['>1', '>', '1'],
    ['＞ 1', '>', '1'],
    ['< 5', '<', '5'],
    ['＜5', '<', '5'],
    ['> -2.5', '>', '-2.5'],
    ['>= 1', '>=', '1'],
    ['＞＝ 1', '>=', '1'],
    ['<= 1', '<=', '1'],
    ['＜＝ 1', '<=', '1'],
  ])('解析嚴格與含等於的比較 %s', (raw, condition, value) => {
    expect(parseInspectionStandard(raw, 'm')).toMatchObject({
      condition,
      value,
      tolerance: null,
    })
  })

  it('嚴格比較不接受誤差，也不接受多餘符號', () => {
    expect(parseInspectionStandard('> 1 ± 0.5')).toBeNull()
    expect(parseInspectionStandard('<> 1')).toBeNull()
    expect(parseInspectionStandard('>')).toBeNull()
    expect(parseInspectionStandard('> abc')).toBeNull()
  })

  it('嚴格比較的預覽用「大於／小於」，與「以上／以下」分開', () => {
    const preview = (standard: string) =>
      formatPointRowStandard({
        ...blankPointRow('strict-preview'),
        judgment: 'numeric',
        standard,
        unit: 'm',
      })
    expect(preview('>1')).toBe('→ 大於 1 m')
    expect(preview('＜ 5')).toBe('→ 小於 5 m')
    expect(preview('≥ 1')).toBe('→ 1 以上 m')
  })

  it.each([
    ['> 1', 'm', '> 1 m'],
    ['< 5', 'cm', '< 5 cm'],
  ])(
    '嚴格比較 %s 轉成項次後格式化再解析仍得到同一標準',
    (raw, unit, shown) => {
      const point = rowToPoint(
        {
          ...blankPointRow('strict-roundtrip'),
          title: '間距',
          judgment: 'numeric' as const,
          standard: raw,
          unit,
        },
        1,
      )
      expect(formatPointStandard(point)).toBe(shown)
      expect(parseInspectionStandard(shown, unit)).toEqual(
        parseInspectionStandard(raw, unit),
      )
      expect(point.numeric_standard?.condition).toBe(
        raw.startsWith('>') ? '>' : '<',
      )
    },
  )

  it('錯誤訊息列出全部可用寫法，只有連字號區間才提示改用 ～', () => {
    const usage = '可用：≥ 1、≤ 1、> 1、< 1、= 1、5～10、10 ± 0.5'
    expect(numericStandardError('abc', 'm')).toBe(`數值格式不正確；${usage}`)
    expect(numericStandardError('>', 'm')).toBe(`數值格式不正確；${usage}`)
    expect(numericStandardError('> 1 ± 0.5', 'm')).toBe(
      `數值格式不正確；${usage}`,
    )
    for (const hyphen of ['5-10', '5 - 10', '５－１０', '5-10 m']) {
      expect(numericStandardError(hyphen, 'm')).toBe(
        `數值格式不正確；區間請使用 ～，不能使用連字號。${usage}`,
      )
    }
  })

  it('表格驗證與貼上預覽用同一組錯誤訊息', () => {
    const row = {
      ...blankPointRow('msg-row'),
      title: '間距',
      judgment: 'numeric' as const,
      standard: '大約 1',
      unit: 'm',
    }
    const message = validatePointRows([row])['msg-row:standard']
    expect(message).toBe(numericStandardError('大約 1', 'm'))
    expect(message).toContain('> 1')
    expect(message).not.toContain('連字號')
    expect(
      validatePointRows([{ ...row, standard: '5-10' }])['msg-row:standard'],
    ).toContain('區間請使用 ～')
  })

  it('數值判定在本地就要求單位，貼上預覽同樣標為需修正', () => {
    const row = {
      ...blankPointRow('unit-row'),
      title: '壓力',
      judgment: 'numeric' as const,
      standard: '≥ 0.5',
    }
    expect(validatePointRows([row])['unit-row:unit']).toBe(
      '數值判定請輸入單位',
    )
    expect(
      validatePointRows([{ ...row, unit: 'MPa' }])['unit-row:unit'],
    ).toBeUndefined()
    const parsed = parseBatchRows('壓力\t數值\t≥ 0.5\t\t1\t')
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({
        field: 'unit',
        severity: 'error',
        message: '數值判定請輸入單位',
      }),
    )
  })

  it.each([
    ['單格文字', '管路無滲漏', false],
    ['只含逗號的一行字', '壓力, 0.5, MPa', false],
    ['含 Tab 的一行', '名稱\t文字\t無滲漏', true],
    ['兩行', '第一列\n第二列', true],
    ['兩行（CRLF）', '第一列\r\n第二列\r\n', true],
    ['單行加結尾換行', '複製單列\n', false],
    ['空字串', '', false],
  ])('貼上攔截判斷：%s', (_label, text, expected) => {
    expect(looksLikeTablePaste(text)).toBe(expected)
  })
})
