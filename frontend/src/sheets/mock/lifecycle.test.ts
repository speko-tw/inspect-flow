import { expect, it } from 'vitest'

import type { SheetRole } from '../types'
import { createMockSheets } from './engine'

it.each(['viewer', 'inspector', 'engineer', 'manager'] as SheetRole[])(
  '位置權限摘要與正式工程師門檻一致：%s',
  async (role) => {
    const { transport, controls } = createMockSheets({ role })
    const path = { pid: controls.world().project.id }
    const summary = await transport('summary.get', { path })
    expect(
      summary.data.viewer_permission_codes.includes('project_zone.manage'),
    ).toBe(role === 'engineer' || role === 'manager')
    controls.setLifecycle('CLOSED')
    const closed = await transport('summary.get', { path })
    expect(closed.data.viewer_permission_codes).not.toContain(
      'project_zone.manage',
    )
  },
)

it('結案摘要計算完成未收錄、待核發報告去重，排除他專案資料', async () => {
  const { transport, controls } = createMockSheets({ role: 'manager' })
  const world = controls.world()
  const done = world.sheets.filter((s) => s.status === 'COMPLETED')
  world.sheets = done.slice(0, 3)
  world.sheets.push({
    ...done[3],
    project_id: '00000000-0000-4000-8000-000000000999',
  })
  world.reports.clear()
  world.reports.set(done[3].id, [
    {
      id: done[3].id,
      number: 'DEMO-FOREIGN',
      state: 'PENDING_ISSUE',
    },
  ])
  world.reports.set(done[0].id, [
    {
      id: done[0].id,
      number: 'DEMO',
      state: 'PENDING_ISSUE',
    },
  ])
  world.reports.set(done[1].id, [
    {
      id: done[0].id,
      number: 'DEMO',
      state: 'PENDING_ISSUE',
    },
  ])
  const result = await transport('lifecycle.get', {
    path: { pid: world.project.id },
  })
  expect(result.data).toMatchObject({
    completed_unreported_task_count: 1,
    pending_issue_report_count: 1,
    unfinished_task_count: 0,
  })
  controls.setRole('viewer')
  await expect(
    transport('lifecycle.get', {
      path: {
        pid: world.project.id,
      },
    }),
  ).rejects.toMatchObject({ status: 403 })
})
