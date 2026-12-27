import { expect, it } from 'vitest'
import { previewZones } from './paste'

it('兩欄及表頭，樓層可空，不從名稱猜測', () => {
  expect(previewZones('位置名稱\t樓層\n1F 大廳\t\n東區\t2F', [])).toEqual([
    { name: '1F 大廳', floor: null, line: 1, errors: [] },
    { name: '東區', floor: '2F', line: 2, errors: [] },
  ])
})
it('所有貼上內、既有與內建重名列都標錯', () => {
  const rows = previewZones(' A \na\n跨區／整棟\n停用位置', ['停用位置'])
  expect(rows.every((row) => row.errors.length > 0)).toBe(true)
})
it('100列可接受，101列整批拒絕，空白、超長、額外欄都不放行', () => {
  expect(
    previewZones(
      Array.from({ length: 100 }, (_, i) => `位置${i}`).join('\n'),
      [],
    ).every((row) => !row.errors.length),
  ).toBe(true)
  expect(
    previewZones(
      Array.from({ length: 101 }, (_, i) => `位置${i}`).join('\n'),
      [],
    ).every((row) => row.errors.length),
  ).toBe(true)
  expect(
    previewZones(
      '\t1F\n' +
        '長'.repeat(129) +
        '\n東\t' +
        '樓'.repeat(33) +
        '\n西\t2F\t多欄',
      [],
    ).every((row) => row.errors.length),
  ).toBe(true)
  expect(previewZones('', [])).toEqual([])
})
it('Unicode casefold：拉丁擴展、連字、希臘sigma及點字母', () => {
  expect(
    previewZones('STRASSE\nﬃ\nοσ\nı\nİ', [
      'Straße',
      'FFI',
      'ος',
      'i',
      'i̇',
    ]).map((row) => row.errors.length > 0),
  ).toEqual([true, true, true, false, true])
})
