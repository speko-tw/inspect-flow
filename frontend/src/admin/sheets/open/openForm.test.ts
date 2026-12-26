import { describe, expect, it } from 'vitest'
import { createMockSheets } from '../../../sheets/mock'
import {
  emptyForm,
  fromSheet,
  openRow,
  selectChecklist,
  selectType,
  validate,
} from './openForm'
import { checklistsApi, setSheetsTransport } from '../../../sheets'

/** R07、R27、R31：畫面契約的邊界與可逆切換。 */
describe('開單資料整理', () => {
  it('施工預設施工中，保留明確留空或已選時機', () => {
    expect(selectType(emptyForm(), 'BUILD', []).phase).toBe('DURING')
    expect(
      selectType({ ...emptyForm(), phase: null }, 'BUILD', []).phase,
    ).toBeNull()
    expect(
      selectType({ ...emptyForm(), phase: 'AFTER' }, 'BUILD', []).phase,
    ).toBe('AFTER')
  })

  it('切成施工時不送進貨專用欄位或數量，原輸入仍在', () => {
    const form = {
      ...emptyForm(),
      inspection_type: 'BUILD' as const,
      delivery_no: 'DEMO-001',
      locations: [{ zone_id: 'zone', received_qty: '3' }],
      received_qty_unit: '組',
      phase: 'DURING' as const,
    }
    expect(openRow(form)).toMatchObject({
      delivery_no: null,
      received_qty_unit: null,
      locations: [{ received_qty: null }],
      phase: 'DURING',
    })
    expect(form.locations[0].received_qty).toBe('3')
  })
  it('清空數量單位時送 null，符合最少一字的可空單位契約', () => {
    expect(
      openRow({ ...emptyForm(), received_qty_unit: '' }).received_qty_unit,
    ).toBeNull()
    expect(
      openRow({ ...emptyForm(), received_qty_unit: '  ' }).received_qty_unit,
    ).toBeNull()
  })

  it('50 位置可送、51 位置標在位置欄', () => {
    const form = {
      ...emptyForm(),
      name: 'DEMO',
      checklist_id: 'checklist',
      system: { name: 'DEMO' },
      locations: Array.from({ length: 50 }, (_, index) => ({
        zone_id: String(index),
      })),
    }
    expect(validate(form, false)).toEqual({})
    form.locations.push({ zone_id: '51' })
    expect(validate(form, false).locations).toContain('50')
  })
  it.each(['0', '-1', '1000000000', '1.1234', 'abc'])(
    '數量 %s 不符合 R07',
    (qty) => {
      const errors = validate(
        {
          ...emptyForm(),
          received_qty_unit: '組',
          locations: [{ zone_id: null, received_qty: qty }],
        },
        false,
      )
      expect(errors['qty-0']).toBeTruthy()
    },
  )
  it('無預設系統時帶 last_system，來源有預設時優先使用預設', async () => {
    const mock = createMockSheets()
    const restore = setSheetsTransport(mock.transport)
    try {
      const list = await checklistsApi.list(mock.controls.world().project.id)
      const item = list.items[0]
      const last = { name: 'DEMO 最近系統', code: null }
      expect(
        selectChecklist(emptyForm(), {
          ...item,
          default_system: null,
          last_system: last,
        }).system,
      ).toEqual(last)
      expect(
        selectChecklist(emptyForm(), {
          ...item,
          default_system: { name: 'DEMO 預設', code: null },
          last_system: last,
        }).system.name,
      ).toBe('DEMO 預設')
    } finally {
      restore()
    }
  })
  it('複製來源不攜帶 received_qty 到列根、不攜帶結果或指派', () => {
    const mock = createMockSheets()
    const form = fromSheet(mock.controls.world().sheets[0])
    expect(form).not.toHaveProperty('received_qty')
    expect(form).not.toHaveProperty('assignee_id')
    expect(form).not.toHaveProperty('results')
    expect(form).not.toHaveProperty('photos')
  })
})
