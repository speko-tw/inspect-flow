import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  fetchFieldResults,
  fetchFieldTasks,
  fetchRecentCompletedTasks,
  saveFieldResult,
} from './api'

const completed = {
  id: 'task-1',
  project_id: 'project-1',
  project_name: '示範工程',
  name: '完成任務',
  status: 'COMPLETED',
  dispatched_at: '2026-10-10T08:00:00Z',
  completed_at: '2026-10-11T08:00:00Z',
  location: { zone_name: null, location_text: null },
  suggested_assignee: null,
  item_summary: { first_title: null, item_count: 0 },
}

afterEach(() => vi.unstubAllGlobals())

describe('Field 任務清單 API', () => {
  it('未完成清單 validator 拒絕 COMPLETED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ items: [completed], next_cursor: null }),
      ),
    )
    await expect(
      fetchFieldTasks({ assignedToMe: true, status: null }),
    ).rejects.toThrow('Field task list response has an unexpected shape')
  })

  it('近期已完成查詢接受 COMPLETED 並驗證全量筆數', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://testserver')
      expect(url.searchParams.get('status')).toBe('COMPLETED')
      expect(url.searchParams.get('completed_within_days')).toBe('14')
      expect(url.searchParams.get('assigned_to_me')).toBe('false')
      return Response.json({
        items: [completed],
        next_cursor: null,
        total_count: 3,
      })
    })
    vi.stubGlobal('fetch', fetcher)

    await expect(
      fetchRecentCompletedTasks({ assignedToMe: false }),
    ).resolves.toEqual({
      items: [completed],
      next_cursor: null,
      total_count: 3,
    })
  })
})

describe('#1004 現場詳情完成紀錄驗證', () => {
  const detail = {
    ...completed,
    started_by: null,
    cancellation_reason: null,
    items: [],
    completed_by: { name_zh: '完成快照姓名', is_me: true },
    actual_inspector: '完成快照姓名',
    proxy_entry: false,
  }

  it.each([
    { completed_by: 3 },
    { actual_inspector: { name: '不是姓名字串' } },
    { proxy_entry: 'false' },
  ])('拒絕不符合契約的新增欄位 %j', async (invalid) => {
    const { fetchFieldTaskDetail } = await import('./api')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ...detail, ...invalid })),
    )
    await expect(fetchFieldTaskDetail('task-1')).rejects.toThrow(
      'Field task detail response has an unexpected shape',
    )
  })
})

describe('現場結果表 measurement field wire 契約', () => {
  const field = {
    field_id: 'measurement-field-1',
    name: '厚度',
    field_type: 'number',
    unit: 'mm',
  }
  const table = {
    has_defects: false,
    items: [
      {
        item_id: 'item-1',
        title: '尺寸檢查',
        item_status: 'IN_PROGRESS',
        needs_reinspection: false,
        points: [
          {
            point_id: 'point-1',
            sequence: 1,
            title: '量測厚度',
            measurement_fields: [field],
            result: {
              point_id: 'point-1',
              outcome: 'PASS',
              severity: null,
              comment: null,
              na_reason: null,
              measurements: [
                { field_id: field.field_id, value: '5.2', unit: 'mm' },
              ],
              revision: 1,
              recorded_by: { name_zh: null, is_me: true },
              updated_at: '2026-12-27T00:00:00Z',
            },
          },
        ],
      },
    ],
  }

  it('接受 field_id wire 並映射成內部 id，提交仍使用 field_id', async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          expect(JSON.parse(String(init.body))).toEqual({
            outcome: 'PASS',
            measurements: [{ field_id: field.field_id, value: '5.3' }],
          })
          return Response.json(table.items[0]!.points[0]!.result)
        }
        return Response.json(table)
      },
    )
    vi.stubGlobal('fetch', fetcher)

    const results = await fetchFieldResults('task-1')
    expect(results.items[0]!.points[0]!.measurement_fields).toEqual([
      {
        id: field.field_id,
        name: field.name,
        field_type: field.field_type,
        unit: field.unit,
      },
    ])
    await saveFieldResult('task-1', 'point-1', {
      outcome: 'PASS',
      measurements: [{ field_id: field.field_id, value: '5.3' }],
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it.each([
    { field_id: undefined },
    { field_id: undefined, id: 'measurement-field-1' },
    { field_id: 7 },
    { field_id: 'measurement-field-1', id: 'conflicting-id' },
    { field_id: 'measurement-field-1', id: 7 },
    { field_id: 'measurement-field-1', field_type: 'datetime' },
  ])('拒絕不符合 wire 契約的 measurement field $field_id', async (invalid) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...table,
          items: [
            {
              ...table.items[0],
              points: [
                {
                  ...table.items[0]!.points[0],
                  measurement_fields: [{ ...field, ...invalid }],
                },
              ],
            },
          ],
        }),
      ),
    )
    await expect(fetchFieldResults('task-1')).rejects.toThrow(
      'Field result response has an unexpected shape',
    )
  })
})
