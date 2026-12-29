import { describe, expect, it } from 'vitest'

import { parseBatchRows, validatePointRows } from './batchRows'

describe('#1249 表格標題與欄位對應', () => {
  it.each(['檢查項目', '查核項次', '檢驗項目', '項目名稱'])(
    '辨識 %s 與四欄自主檢查表，文字標準不推成數值',
    (title) => {
      const parsed = parseBatchRows(
        `項次\t${title}\t檢查標準\t檢查結果\n` +
          '1\t外觀\t無裂痕，寬度 5 mm\t符合\n' +
          '\t\t\t\n2\t接頭\t無滲漏\t符合',
      )
      expect(parsed.headerSkips).toBe(1)
      expect(parsed.rows).toHaveLength(2)
      expect(parsed.rows[0]).toMatchObject({
        title: '外觀',
        judgment: 'text',
        standard: '無裂痕，寬度 5 mm',
      })
      expect(validatePointRows(parsed.rows)).toEqual({})
    },
  )

  it('標題順序不同、備註與未知欄位可重新對應', () => {
    const text = '備註\t檢查標準\t自訂名稱\t項次\n注意\t無鬆脫\t固定件\t1'
    const parsed = parseBatchRows(text, {
      columns: ['instruction', 'standard', 'title', 'skip'],
    })
    expect(parsed.rows[0]).toMatchObject({
      title: '固定件',
      judgment: 'text',
      standard: '無鬆脫',
      instruction: '注意',
    })
    expect(parsed.issues).toEqual([])
  })

  it('只有兩欄且沒有標題時預設名稱與文字標準，可更改預設判定', () => {
    const text = '外觀\t無裂痕\n接頭\t無滲漏'
    expect(parseBatchRows(text).rows.map((row) => row.judgment)).toEqual([
      'text',
      'text',
    ])
    expect(
      parseBatchRows(text, { defaultJudgment: 'none' }).rows[0],
    ).toMatchObject({ title: '外觀', judgment: 'none' })
  })

  it('不推斷含數字標準為數值，沒有標準時預設無判定', () => {
    const parsed = parseBatchRows('檢查項目\t檢查標準\n長度\t≥ 5\n清潔\t')
    expect(parsed.rows.map((row) => row.judgment)).toEqual(['text', 'none'])
    expect(parsed.issues).toEqual([])
  })

  it('保留無標題的原六欄與明確數值判定', () => {
    const parsed = parseBatchRows('壓力\t數值\t≥ 0.5\tMPa\t2\t記錄')
    expect(parsed.rows[0]).toMatchObject({
      title: '壓力',
      judgment: 'numeric',
      unit: 'MPa',
      photos: '2',
    })
    expect(parsed.issues).toEqual([])
  })

  it('同一目的欄位不能靜默覆蓋', () => {
    const parsed = parseBatchRows('檢查項目\t項目名稱\n外觀\t接頭')
    expect(parsed.parseError).toContain('重複')
  })
})

describe('#1254 R1 不遺失欄位與引號內容', () => {
  it.each([
    '允收標準',
    '檢查基準',
    '檢查標準（定量定性）',
    'ＳＴＡＮＤＡＲＤ',
  ])('辨識 %s', (header) => {
    const parsed = parseBatchRows(`檢查項目\t${header}\n管路\t無漏水`)
    expect(parsed.headerSkips).toBe(1)
    expect(parsed.rows[0].standard).toBe('無漏水')
  })
  it('未知有內容的欄與多出的欄必須明確確認', () => {
    const parsed = parseBatchRows(
      '檢查項目\t檢查標準\t未知\n管路\t無漏水\t不可丟掉\t還有一欄',
    )
    expect(parsed.columns).toHaveLength(4)
    expect(parsed.columns?.slice(2)).toEqual(['unconfirmed', 'unconfirmed'])
    expect(parsed.parseError).toContain('請確認')
    expect(
      parseBatchRows('檢查項目\t檢查標準\t未知\n管路\t無漏水\t保留', {
        columns: ['title', 'standard', 'instruction'],
      }).rows[0].instruction,
    ).toBe('保留')
  })
  it('一欄相符時可確認表頭，表名前置列不變假檢查項目', () => {
    const text = '檢查項目\t自訂欄\n管路\t無漏水'
    const parsed = parseBatchRows(text, {
      firstRowIsHeader: true,
      columns: ['title', 'standard'],
    })
    expect(parsed.rows.map((row) => row.title)).toEqual(['管路'])
    expect(
      parseBatchRows('自主檢查表\n檢查項目\t檢查標準\n管路\t無漏水').rows.map(
        (row) => row.title,
      ),
    ).toEqual(['管路'])
  })
  it('吋記號當一般字元，真正引用儲存格仍保留換行與成對引號', () => {
    const parsed = parseBatchRows(
      '檢查項目\t檢查標準\n1/2" 管\t不得洩漏\n接頭\t"保持\n完整與 ""平整"""',
    )
    expect(parsed.parseError).toBeUndefined()
    expect(parsed.rows[0].title).toBe('1/2" 管')
    expect(parsed.rows[1].standard).toBe('保持\n完整與 "平整"')
  })
})
