import { expect, it } from 'vitest'

import { createMockSheets } from './engine'

it.each(['viewer', 'inspector'] as const)(
  'R58 %s 的摘要不因隱藏草稿存在而變動',
  async (role) => {
    const { transport, controls } = createMockSheets({ role })
    const world = controls.world()
    const drafts = world.sheets.filter((s) => s.status === 'DRAFT')
    expect(drafts.length).toBeGreaterThan(0)
    world.sheets = []
    const path = { pid: world.project.id }
    const empty = await transport('summary.get', { path })
    expect(empty.data.onboarding.has_sheets).toBe(false)
    world.sheets = drafts
    const hidden = await transport('summary.get', { path })
    expect(hidden.data).toEqual(empty.data)
    expect(hidden.data.draft_count).toBeNull()
    expect(hidden.data.matrix.rows).toEqual([])
    controls.setRole('engineer')
    const visible = await transport('summary.get', { path })
    expect(visible.data.onboarding.has_sheets).toBe(true)
    expect(visible.data.draft_count).toBe(drafts.length)
    expect(visible.data.matrix.rows.length).toBeGreaterThan(0)
  },
)

it.each(['viewer', 'inspector'] as const)(
  'R58 %s 混合資料所有矩陣格不回傳草稿',
  async (role) => {
    const { transport, controls } = createMockSheets({ role })
    const world = controls.world()
    expect(world.sheets.some((s) => s.status === 'DRAFT')).toBe(true)
    const result = await transport('summary.get', {
      path: { pid: world.project.id },
    })
    expect(result.data.matrix.rows.length).toBeGreaterThan(0)
    for (const row of result.data.matrix.rows)
      for (const cell of Object.values(row.cells))
        if (cell) expect(cell.draft).toBeNull()
  },
)
