import { afterEach, describe, expect, it, vi } from 'vitest'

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

it('SHT 更正回應的新身分快照仍可供既有結果畫面顯示', async () => {
  const { correctFieldResult } = await import('./api')
  const { resultFor } = await import('./results/sheet/testFixtures')
  const result = resultFor('20')
  const fetcher = vi.fn(async () => Response.json(result))
  vi.stubGlobal('fetch', fetcher)
  await expect(
    correctFieldResult('sheet-1', 'point-1', {
      expected_revision: 1,
      comment: 'DEMO 更正',
      reason: 'DEMO 核對',
    }),
  ).resolves.toMatchObject({
    revision: 1,
    recorded_by: { name_zh: 'DEMO', is_me: true },
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
