import { describe, expect, it } from 'vitest'

import { endpointFixtures } from '../fixtureFiles'
import { validateInput } from './validation'

describe('後端同源的 mock 請求驗證', () => {
  it.each(
    endpointFixtures.filter((f) => f.kind === 'request' || f.kind === 'query'),
  )('$file 接受合法共用範例且不修改輸入', (fixture) => {
    const before = structuredClone(fixture.data)
    expect(validateInput(fixture.model, fixture.data)).toEqual(fixture.data)
    expect(fixture.data).toEqual(before)
  })

  it.each([
    ['ZoneBatchCreate', { rows: [] }, '/rows'],
    [
      'OpenRow',
      {
        name: 'DEMO',
        inspection_type: 'BUILD',
        system: { name: 'DEMO' },
        checklist_id: '00000000-0000-4000-8000-000000000001',
        locations: [],
      },
      '/locations',
    ],
    ['ZoneBatchCreate', { rows: [{ name: '' }] }, '/rows/0/name'],
    [
      'ZoneBatchCreate',
      { rows: Array.from({ length: 101 }, () => ({ name: 'DEMO' })) },
      '/rows',
    ],
    ['SheetPatch', { expected_row_version: 0 }, '/expected_row_version'],
    ['DraftPut', { comment: 'DEMO' }, '/expected_version'],
    ['PageQuery', { limit: 101 }, '/limit'],
    ['PageQuery', { cursor: 'x'.repeat(513) }, '/cursor'],
    ['ZonePatch', { is_active: 'true' }, '/is_active'],
    ['ZoneCreate', { name: 'DEMO', extra: true }, '/extra'],
    ['ZoneCreate', { name: 'DEMO', constructor: 'x' }, '/constructor'],
    [
      'SheetPatch',
      { expected_row_version: 1, due_date: '2026-02-30' },
      '/due_date',
    ],
    ['SystemInput', { name: 'DEMO', code: 'bad code' }, '/code'],
  ])('%s 拒絕限制以外的輸入', (model, body, path) => {
    expect(() => validateInput(model as string, body)).toThrow(
      expect.objectContaining({
        status: 422,
        fields: expect.arrayContaining([expect.objectContaining({ path })]),
      }),
    )
  })

  it('required 缺漏回 field.required，型別錯誤與多餘欄位維持 field.invalid', () => {
    for (const [model, body, path, code] of [
      [
        'ChecklistPreviewBody',
        { title: 'DEMO' },
        '/content_version',
        'field.required',
      ],
      ['SheetPatch', {}, '/expected_row_version', 'field.required'],
      ['ZonePatch', { is_active: 'true' }, '/is_active', 'field.invalid'],
      ['ZoneCreate', { name: 'DEMO', extra: true }, '/extra', 'field.invalid'],
    ] as const) {
      expect(() => validateInput(model, body)).toThrow(
        expect.objectContaining({
          fields: [expect.objectContaining({ path, code })],
        }),
      )
    }
  })

  it('同時正規化可空分支、子物件與陣列內的 trimmed 欄位', () => {
    expect(
      validateInput('ZoneBatchCreate', {
        rows: [
          {
            name: ' DEMO ',
            floor: ' 1F ',
          },
        ],
      }),
    ).toEqual({ rows: [{ name: 'DEMO', floor: '1F' }] })
    expect(
      validateInput('SheetPatch', {
        expected_row_version: 1,
        system: { name: ' DEMO ' },
        received_qty: '0012.500',
      }),
    ).toEqual({
      expected_row_version: 1,
      system: { name: 'DEMO' },
      received_qty: '12.5',
    })
  })
})
