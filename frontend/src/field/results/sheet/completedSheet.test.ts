import { afterEach, describe, expect, it, vi } from 'vitest'
import { resultsApi } from '../../../sheets'
import { completedResults, completedTask } from './completedSheet'
import { point, resultFor, sheet } from './testFixtures'

afterEach(() => vi.restoreAllMocks())

describe('T32 完成後的更正接點', () => {
  it('結果來源與填寫者映射不改原始回應，仍保留版本與全部實測值', async () => {
    const result = resultFor('20')
    const source = {
      has_defects: false,
      items: [
        {
          item_id: 'item-1',
          title: 'DEMO 檢查表',
          points: [{ ...point, result }],
        },
      ],
    }
    vi.spyOn(resultsApi, 'list').mockResolvedValue(source)
    const table = await completedResults('sheet-1')
    expect(table.items[0]?.points[0]?.result).toMatchObject({
      revision: 1,
      measurements: result.measurements,
      recorded_by: { name_zh: 'DEMO', is_me: true },
    })
    expect(result).not.toHaveProperty('recorded_by')
  })
  it('唯讀快照保留欄位識別與已完成狀態，不開放判定', () => {
    const task = completedTask({
      ...sheet,
      status: 'COMPLETED',
      actual_inspector: 'DEMO',
      inspection_date: '2026-12-25',
    })
    expect(task.status).toBe('COMPLETED')
    expect(task.actual_inspector).toBe('DEMO')
    expect(
      task.items[0]?.inspection_points[0]?.measurement_fields[0]?.id,
    ).toBe('length')
  })
})

it('日期時間欄位在結果與更正快照都保留 datetime 型別', async () => {
  const timed = {
    ...point,
    measurement_fields: [
      { ...point.measurement_fields[0]!, field_type: 'datetime' as const },
    ],
  }
  vi.spyOn(resultsApi, 'list').mockResolvedValue({
    has_defects: false,
    items: [{ item_id: 'item-1', title: 'DEMO', points: [timed] }],
  })
  const table = await completedResults('sheet-1')
  expect(table.items[0]!.points[0]!.measurement_fields[0]!.field_type).toBe(
    'datetime',
  )
  expect(
    completedTask({ ...sheet, points: [timed] }).items[0]!
      .inspection_points[0]!.measurement_fields[0]!.field_type,
  ).toBe('datetime')
})
