import { describe, expect, it } from 'vitest'

import { getPlanningPermissions } from './planningPermissions'

describe('SHT-R44 正式寫入碼', () => {
  it('以改名後的 delete 開放刪除', () => {
    const result = getPlanningPermissions(
      ['inspection_task.delete'],
      false,
      false,
    )
    expect(result.canDeleteTask).toBe(true)
    expect(result.readOnly).toBe(false)
  })

  it('撤回碼反例不能重新開啟舊計畫或刪除入口', () => {
    const result = getPlanningPermissions(
      [
        'inspection_plan.read',
        'inspection_plan.create',
        'inspection_plan.manage',
        'inspection_plan.archive',
        'inspection_plan.unarchive',
        'inspection_task.delete_draft',
      ],
      false,
      false,
    )
    expect(result.canDeleteTask).toBe(false)
    expect(result.canCreatePlan).toBe(false)
    expect(result.canManagePlan).toBe(false)
    expect(result.canToggleArchive).toBe(false)
    expect(result.readOnly).toBe(true)
  })

  it('後端403後仍關閉正式刪除入口', () => {
    expect(
      getPlanningPermissions(['inspection_task.delete'], true, false)
        .canDeleteTask,
    ).toBe(false)
  })
})
