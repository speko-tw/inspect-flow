// #727：計畫頁的寫入入口各自對應後端權限；現場查核不算規劃寫入。
const WRITE_CODES = [
  'inspection_plan.create',
  'inspection_plan.manage',
  'inspection_plan.archive',
  'inspection_plan.unarchive',
  'inspection_task.create',
  'inspection_task.manage',
  'inspection_task.assign',
  'inspection_task.dispatch',
  'inspection_task.delete_draft',
  'inspection_task.cancel',
]

/** 規劃頁各個入口是否可用，由 {@link getPlanningPermissions} 算出。 */
export type PlanningPermissions = {
  canCreatePlan: boolean
  canManagePlan: boolean
  canToggleArchive: boolean
  canCreateTask: boolean
  canManageTask: boolean
  canAssignTask: boolean
  canDispatchTask: boolean
  canDeleteTask: boolean
  canCancelTask: boolean
  /** 讀取名單只依有效權限，403 切唯讀不得重載並清掉頁面錯誤。 */
  canLoadAssignees: boolean
  /** 沒有任何規劃寫入權限，或後端回 403 後被切成唯讀。 */
  readOnly: boolean
  /** 除了建立計畫與取消封存外，這個計畫是否還有可用操作。 */
  hasPlanOperation: boolean
}

/**
 * 讀取成員名單只依有效權限，與 403 唯讀旗標無關。單獨匯出是因為
 * 載入資料時選取的計畫還沒出現，不能等整份權限算出來。
 */
export function canLoadAssignees(
  viewerPermissions: string[] | undefined,
): boolean {
  return (
    viewerPermissions === undefined ||
    viewerPermissions.includes('inspection_task.create') ||
    viewerPermissions.includes('inspection_task.assign')
  )
}

/**
 * 把 viewer 權限、後端 403 唯讀旗標與計畫狀態換算成各入口的可用性。
 * 拆成純函式是因為這些判斷只依輸入，主頁與元件都靠它決定顯示哪些按鈕。
 *
 * @param viewerPermissions undefined 代表 Admin 哨兵（不限制）。
 * @param writeDenied 寫入曾被後端以 403 拒絕，整頁切成唯讀。
 * @param planArchived 選取的計畫是否已封存，決定看封存或取消封存權限。
 */
export function getPlanningPermissions(
  viewerPermissions: string[] | undefined,
  writeDenied: boolean,
  planArchived: boolean,
): PlanningPermissions {
  const canWrite = (code: string): boolean =>
    !writeDenied &&
    (viewerPermissions === undefined || viewerPermissions.includes(code))
  return {
    canCreatePlan: canWrite('inspection_plan.create'),
    canManagePlan: canWrite('inspection_plan.manage'),
    canToggleArchive: canWrite(
      planArchived ? 'inspection_plan.unarchive' : 'inspection_plan.archive',
    ),
    canCreateTask: canWrite('inspection_task.create'),
    canManageTask: canWrite('inspection_task.manage'),
    canAssignTask: canWrite('inspection_task.assign'),
    canDispatchTask: canWrite('inspection_task.dispatch'),
    canDeleteTask: canWrite('inspection_task.delete_draft'),
    canCancelTask: canWrite('inspection_task.cancel'),
    canLoadAssignees: canLoadAssignees(viewerPermissions),
    readOnly: !WRITE_CODES.some(canWrite),
    hasPlanOperation: WRITE_CODES.some(
      (code) =>
        code !== 'inspection_plan.create' &&
        code !== 'inspection_plan.unarchive' &&
        canWrite(code),
    ),
  }
}
