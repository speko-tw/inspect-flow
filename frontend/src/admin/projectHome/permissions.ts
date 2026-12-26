import type { ProjectLifecycleState } from '../../projects/lifecycle'
import type { WorkflowSummary } from './api'

const FIELD_ONLY_CODES = new Set([
  'inspection_task.inspect',
  'inspection_task.read',
  // CMV D14：correct 是分類例外，不因更正權限提供內業入口。
  'inspection_task.correct',
])

/**
 * 依後端回傳的有效權限碼判斷內業入口；`project.read` 也可唯讀進入。
 * 後端已依 AUT-R19 排除缺少模組可使用權的專案代碼。
 */
export function canViewIndoorSections(summary: WorkflowSummary): boolean {
  return summary.viewer_permission_codes.some(
    (code) => !FIELD_ONLY_CODES.has(code),
  )
}

/** 只有能建立查驗單、且專案進行中的人才看到「＋ 開查驗單」主按鈕。 */
export function canOpenSheet(
  viewerPermissions: string[],
  lifecycle: ProjectLifecycleState | undefined,
): boolean {
  return (
    viewerPermissions.includes('inspection_task.create') &&
    (lifecycle ?? 'ACTIVE') === 'ACTIVE'
  )
}
