import { describe, expect, it } from 'vitest'
import { emptyForm, type OpenForm } from '../open/openForm'
import type { InspectionType } from '../../../sheets'
import { startFromCarry, type Draft } from './carry'
import { EMPTY_PASTE } from './ManyPaste'
import {
  blankRow,
  isFilled,
  rowForm,
  toOpenRows,
  type ManyRow,
} from './manyForm'

/** 送出內容：每一列的開單資料，加上還沒建立的新批次名稱。 */
function payload(shared: OpenForm, rows: ManyRow[]) {
  return {
    shared: { ...shared },
    open: toOpenRows(shared, rows),
    newBatches: rows.filter(isFilled).map((row) => row.new_batch),
  }
}

function draftOf(type: InspectionType): Draft {
  const intake = type === 'INTAKE'
  const shared: OpenForm = {
    ...emptyForm(),
    inspection_type: type,
    checklist_id: 'list-1',
    system: { name: '空調系統' },
    arrival_date: '2026-12-27',
    due_date: '2026-12-31',
    assignee_id: 'person-1',
    locations: [{ zone_id: 'zone-a' }, { zone_id: 'zone-b' }],
    later: false,
  }
  const row = (change: Partial<ManyRow>): ManyRow => ({
    ...blankRow(),
    ...change,
  })
  const rows = [
    // 第 1 列：待新增批次（單張無法表示）、列內位置順序和共用相反。
    row({
      name: '避震器',
      zone_ids: ['zone-b', 'zone-a'],
      tag: intake ? 'D-001' : '',
      new_batch: intake ? '' : '新批次 DEMO',
      qty: intake ? { 'zone-b': '3', 'zone-a': '4' } : {},
      received_qty_unit: intake ? '支' : '',
      location_text: '  北側牆邊 ',
      assignee_id: 'person-2',
    }),
    row({
      name: '水管',
      zone_ids: ['zone-c'],
      tag: intake ? 'D-002' : 'batch-1',
      checklist_id: 'list-2',
      due_date: '2027-01-15',
    }),
    row({ name: '風管', qty: intake ? { 'zone-a': '1' } : {} }),
    blankRow(),
  ]
  return { shared, rows, paste: EMPTY_PASTE }
}

describe.each(['INTAKE', 'BUILD', 'TEST'] as const)(
  '一張與一次多張往返（%s）',
  (type) => {
    const goOne = (draft: Draft) => {
      const first = draft.rows.find(isFilled)!
      return {
        carry: rowForm(draft.shared, first),
        draft,
      }
    }

    it('不改任何欄位：往返後送出內容逐欄位相同', () => {
      const draft = draftOf(type)
      const back = startFromCarry(goOne(draft))!
      expect(back.notice).toBe('')
      expect(payload(back.shared, back.rows)).toEqual(
        payload(draft.shared, draft.rows),
      )
      // 待新增批次與列內位置順序本身也沒被動到。
      expect(back.rows[0].new_batch).toBe(draft.rows[0].new_batch)
      expect(back.rows[0].zone_ids).toEqual(draft.rows[0].zone_ids)
      expect(back.rows[1]).toMatchObject({
        checklist_id: 'list-2',
        due_date: '2027-01-15',
        zone_ids: ['zone-c'],
      })
    })

    it('連續往返三次也不變', () => {
      const draft = draftOf(type)
      let current: Draft = draft
      for (let times = 0; times < 3; times += 1) {
        const back = startFromCarry(goOne(current))!
        current = { shared: back.shared, rows: back.rows, paste: back.paste }
      }
      expect(payload(current.shared, current.rows)).toEqual(
        payload(draft.shared, draft.rows),
      )
    })

    it('只改名稱：只有第 1 列的名稱不同', () => {
      const draft = draftOf(type)
      const go = goOne(draft)
      go.carry = { ...go.carry, name: '避震器（改）' }
      const back = startFromCarry(go)!
      const before = payload(draft.shared, draft.rows)
      const after = payload(back.shared, back.rows)
      expect(after.open[0].name).toBe('避震器（改）')
      after.open[0] = { ...after.open[0], name: before.open[0].name }
      expect(after).toEqual(before)
    })

    it('單張明確選了批次：才覆寫待新增批次', () => {
      if (type === 'INTAKE') return
      const draft = draftOf(type)
      const go = goOne(draft)
      go.carry = { ...go.carry, batch_id: 'batch-9' }
      const back = startFromCarry(go)!
      expect(back.rows[0]).toMatchObject({ tag: 'batch-9', new_batch: '' })
    })

    it('單張改了預定完成日、派給、檢查表：只改第 1 列，其他列不動', () => {
      const draft = draftOf(type)
      const go = goOne(draft)
      go.carry = {
        ...go.carry,
        due_date: '2027-02-01',
        assignee_id: 'person-3',
        checklist_id: 'list-9',
      }
      const back = startFromCarry(go)!
      expect(back.shared).toEqual(draft.shared)
      const before = payload(draft.shared, draft.rows)
      const after = payload(back.shared, back.rows)
      expect(after.open[0]).toMatchObject({
        due_date: '2027-02-01',
        assignee_id: 'person-3',
        checklist_id: 'list-9',
      })
      expect(after.open.slice(1)).toEqual(before.open.slice(1))
    })

    it('單張改了系統、進場日：改到共用設定，每一列都套用並說明', () => {
      const draft = draftOf(type)
      const go = goOne(draft)
      go.carry = {
        ...go.carry,
        system: { name: '消防系統' },
        arrival_date: '2027-03-01',
      }
      const back = startFromCarry(go)!
      expect(back.shared.system.name).toBe('消防系統')
      expect(back.shared.arrival_date).toBe('2027-03-01')
      expect(back.notice).toContain(
        '共用的系統已改成「消防系統」，每一列都會套用。',
      )
      expect(back.notice).toContain('共用的進場日已改成 2027-03-01')
      const after = payload(back.shared, back.rows)
      for (const item of after.open) {
        expect(item.system.name).toBe('消防系統')
        // 進場日只有進料單用得到；其他類型送出時本來就不帶。
        if (type === 'INTAKE') expect(item.arrival_date).toBe('2027-03-01')
      }
      // 除了這兩欄，其餘逐欄位相同。
      const before = payload(draft.shared, draft.rows)
      const strip = (items: typeof before.open) =>
        items.map(({ system, arrival_date, ...rest }) => {
          void system
          void arrival_date
          return rest
        })
      expect(strip(after.open)).toEqual(strip(before.open))
      expect(after.newBatches).toEqual(before.newBatches)
    })
  },
)

it.each([null, 'DEMO-X'])(
  '#1305：首列另選 %s，切單張只改類型不改共用檢查表',
  (own) => {
    const draft = draftOf('BUILD')
    draft.shared.checklist_id = 'DEMO-S'
    draft.rows[0].checklist_id = own
    draft.rows[1].checklist_id = null
    const carry = rowForm(draft.shared, draft.rows[0])
    const back = startFromCarry({
      carry: { ...carry, inspection_type: 'TEST' },
      draft,
    })!
    expect(back.shared.checklist_id).toBe('DEMO-S')
    expect(back.shared.system).toEqual(draft.shared.system)
    expect(back.rows[0].checklist_id).toBe(own)
    expect(back.rows[1].checklist_id).toBeNull()
    expect(rowForm(back.shared, back.rows[1]).checklist_id).toBe('DEMO-S')
    expect(back.shared.inspection_type).toBe('TEST')
  },
)

it.each(['BUILD', 'TEST'] as const)(
  '#1305：進料與 %s 雙向切換保留送貨單號、批次與待新增批次',
  (workType) => {
    let draft = draftOf('INTAKE')
    draft.rows = [
      { ...blankRow(), name: 'DEMO-first', tag: 'DEMO-DELIVERY-1' },
      { ...blankRow(), name: 'DEMO-second' },
      { ...blankRow(), name: 'DEMO-third', tag: 'DEMO-DELIVERY-3' },
    ]
    const change = (type: InspectionType) => {
      const next = startFromCarry({
        carry: {
          ...rowForm(draft.shared, draft.rows[0]),
          inspection_type: type,
        },
        draft,
      })!
      draft = { ...next }
      return next
    }
    let next = change(workType)
    expect(next.notice).toContain('第 1、3 列的送貨單號')
    expect(next.notice).toContain('不適用')
    expect(next.notice).toContain('已保留')
    for (const row of toOpenRows(next.shared, next.rows))
      expect(row.delivery_no).toBeNull()
    draft.rows[0].tag = 'DEMO-BATCH'
    draft.rows[2].new_batch = 'DEMO new batch'
    next = change('INTAKE')
    expect(next.notice).toContain('第 1 列的批次')
    expect(next.notice).toContain('第 3 列的待新增批次')
    expect(next.rows[0].tag).toBe('DEMO-DELIVERY-1')
    expect(next.rows[2].tag).toBe('DEMO-DELIVERY-3')
    for (const row of toOpenRows(next.shared, next.rows))
      expect(row.batch_id).toBeNull()
    next = change(workType)
    expect(next.rows[0].tag).toBe('DEMO-BATCH')
    expect(next.rows[2].new_batch).toBe('DEMO new batch')
    expect(next.rows[2].tag).toBe('')
  },
)

it('#1305：類型切換沒有送貨單號或批次時，不提示不適用欄位', () => {
  const draft = {
    shared: { ...emptyForm(), inspection_type: 'INTAKE' as const },
    rows: [{ ...blankRow(), name: 'DEMO' }],
    paste: EMPTY_PASTE,
  }
  const next = startFromCarry({
    carry: {
      ...rowForm(draft.shared, draft.rows[0]),
      inspection_type: 'BUILD',
    },
    draft,
  })!
  expect(next.notice).not.toMatch(/送貨單號|批次|不適用/)
})
