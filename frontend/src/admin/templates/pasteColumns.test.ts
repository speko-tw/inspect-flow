import { describe, expect, it } from 'vitest'

import { parseBatchRows } from './batchRows'

const paste = (header: string[], row: string[]) =>
  parseBatchRows([header.join('\t'), row.join('\t')].join('\n'))

describe('#1305 D2 保留檢查表格式欄位與名稱別名', () => {
  it('解析貼上格式文件的八欄範例並保留實測與選填資料', () => {
    const parsed = parseBatchRows(
      [
        [
          '項次名稱',
          '判定',
          '標準內容',
          '單位',
          '照片至少',
          '說明',
          '實測欄',
          '選填',
        ].join('\t'),
        ['鋼筋間距', '數值', '≥ 20', 'mm', '2', '抽查位置', '數值', '是'].join(
          '\t',
        ),
      ].join('\n'),
      { sheetFormat: true },
    )

    expect(parsed.parseError).toBeUndefined()
    expect(parsed.columns).toEqual([
      'title',
      'judgment',
      'standard',
      'unit',
      'photos',
      'instruction',
      'measurement',
      'optional',
    ])
    expect(parsed.rows[0]).toMatchObject({
      title: '鋼筋間距',
      judgment: 'numeric',
      standard: '≥ 20',
      unit: 'mm',
      photos: '2',
      instruction: '抽查位置',
      measurement: '數值',
      optional: '是',
    })
    expect(parsed.issues).toEqual([])
  })

  it('略過序號欄並保留檢查項目名稱與檢查表欄位', () => {
    const parsed = parseBatchRows(
      [
        [
          '序號',
          '檢查項目名稱',
          '判定',
          '標準內容',
          '單位',
          '照片至少',
          '說明',
          '實測欄',
          '選填',
        ].join('\t'),
        [
          '7',
          '橋面坡度',
          '數值',
          '≤ 2.5',
          '%',
          '1',
          '施工完成後量測',
          '數值',
          '否',
        ].join('\t'),
      ].join('\n'),
      { sheetFormat: true },
    )

    expect(parsed.parseError).toBeUndefined()
    expect(parsed.columns).toEqual([
      'skip',
      'title',
      'judgment',
      'standard',
      'unit',
      'photos',
      'instruction',
      'measurement',
      'optional',
    ])
    expect(parsed.rows[0]).toMatchObject({
      title: '橋面坡度',
      judgment: 'numeric',
      standard: '≤ 2.5',
      unit: '%',
      photos: '1',
      instruction: '施工完成後量測',
      measurement: '數值',
      optional: '否',
    })
    expect(parsed.issues).toEqual([])
  })
})

describe('#1249 R3 弱別名只在沒有衝突時自動對應', () => {
  it.each([
    {
      header: ['項次', '檢查項目'],
      row: ['1', '管路'],
    },
    {
      header: ['序號', '檢查項目名稱'],
      row: ['1', '管路'],
    },
  ])('保留序號與檢查項目名稱資料', ({ header, row }) => {
    const parsed = paste(header, row)
    expect(parsed.parseError).toBeUndefined()
    expect(parsed.columns).toEqual(['skip', 'title'])
    expect(parsed.rows[0]).toMatchObject({ title: '管路' })
  })

  it('檢查方法空白、另有備註：直接加入，空白欄不匯入', () => {
    const parsed = paste(
      ['項次', '檢查項目', '檢查標準', '檢查方法', '檢查結果', '備註'],
      ['1', '管路', '無漏水', '', '', '看這裡'],
    )
    expect(parsed.parseError).toBeUndefined()
    expect(parsed.columns?.[3]).toBe('skip')
    expect(parsed.rows[0]).toMatchObject({
      title: '管路',
      instruction: '看這裡',
    })
  })

  it.each(['備註', '說明'])('檢查方法有內容、另有%s：指出欄號', (other) => {
    const parsed = paste(
      ['項次', '檢查項目', '檢查標準', '檢查方法', '檢查結果', other],
      ['1', '管路', '無漏水', '目視', '', '看這裡'],
    )
    expect(parsed.columns?.[3]).toBe('unconfirmed')
    expect(parsed.parseError).toMatch(/第 4 欄/)
  })

  it.each(['檢查內容'])('項目與%s並存：指出欄號', (other) => {
    const parsed = paste(
      ['項目', other, '檢查標準'],
      ['外觀', '管路', '無漏水'],
    )
    expect(parsed.parseError).toMatch(/第 1、2 欄/)
    expect(parsed.columns).not.toContain('title')
  })

  it('項目與檢查項目並存：項目被標為待確認，檢查項目照常對應', () => {
    const parsed = paste(
      ['項目', '檢查項目', '檢查標準'],
      ['外觀', '管路', '無漏水'],
    )
    expect(parsed.columns).toEqual(['unconfirmed', 'title', 'standard'])
    expect(parsed.parseError).toMatch(/第 1 欄/)
  })

  it.each([
    ['No.、項次＋項目', ['No.', '項次', '項目', '檢查標準']],
    ['只有檢查方法', ['項目名稱', '檢查標準', '檢查方法']],
    ['四欄自檢表', ['項次', '檢查項目', '檢查標準', '檢查結果']],
    ['原六欄', ['項次名稱', '判定', '標準內容', '單位', '照片至少', '說明']],
  ])('%s：直接加入', (_name, header) => {
    const parsed = paste(
      header,
      header.map((_, i) => (i === 0 ? '1' : i === 1 ? '管路' : '文字')),
    )
    expect(parsed.parseError).toBeUndefined()
  })

  it('兩欄都明確寫說明與備註：訊息指出欄號與用途', () => {
    const parsed = paste(['檢查項目', '說明', '備註'], ['管路', '甲', '乙'])
    expect(parsed.parseError).toMatch(/第 2、3 欄都選了說明/)
  })
})
