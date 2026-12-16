import type { ProjectItemData } from '../../projectItems/api'
import type { InspectionTask, ProjectZone } from '../api'

/**
 * 規劃頁共用的純函式。沒有 React 狀態，所以放在獨立檔案，讓主頁、
 * 表單元件與 hook 都能引用而不產生循環依賴。
 */

/** FEV-R09：照片編修與刪除依任務狀態及計畫封存分開授權。 */
export function officePhotoCapabilities(
  status: InspectionTask['status'],
  planArchived: boolean,
  canManage: boolean,
): { canEdit: boolean; canDelete: boolean } {
  const allowed = canManage && !planArchived
  return {
    canEdit: allowed && ['IN_PROGRESS', 'COMPLETED'].includes(status),
    canDelete: allowed && status === 'IN_PROGRESS',
  }
}

/**
 * 依 ADM-R28、IP-R10，派出鈕與阻擋說明共用畫面判斷；建議指派
 * 依 IP-R05 非排他，這裡的缺項提示不能冒充後端的派出限制。
 */
export function dispatchBlockers(task: InspectionTask) {
  return {
    unassigned: !task.assignee_id,
    noLocation: !task.zone_id && !task.location_text?.trim(),
    noItems: task.items.length === 0,
  }
}

/** 比較兩組項目 id 是否相同，不在意順序。 */
export function sameItemSet(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id) => right.includes(id))
}

/** 組出 `aria-describedby` 字串，略過沒有對應元素的 false。 */
export function describedBy(...ids: (string | false)[]): string {
  return ids.filter(Boolean).join(' ')
}

/** 任務在畫面上的標題；集中在這裡，之後要改顯示規則只動一處。 */
export function taskTitle(task: InspectionTask): string {
  return task.name
}

/** 只在欄位未被手動編輯前更新預設名稱，保留使用者自己的命名。 */
export function suggestedTaskName(
  items: ProjectItemData[],
  itemIds: string[],
  zones: ProjectZone[],
  zoneId: string,
  locationText: string,
): string {
  const selected = itemIds
    .map((id) => items.find((item) => item.id === id)?.title)
    .filter((title): title is string => Boolean(title))
  if (!selected.length) return ''
  const itemPart =
    selected.length === 1
      ? selected[0]
      : `${selected[0]}等 ${selected.length} 項`
  const location =
    zones.find((zone) => zone.id === zoneId)?.name ?? locationText.trim()
  const result = location ? `${itemPart}－${location}` : itemPart
  // 預設值遵守領域名稱上限；使用者輸入不會再由此函式覆蓋。
  return Array.from(result).slice(0, 128).join('')
}

/** 任務查核項目的名稱摘要（用目前快照的標題），沒有項目時給預設字樣。 */
export function taskItemsSummary(task: InspectionTask): string {
  return (
    task.items
      .map((item) => item.current_snapshot?.title)
      .filter((title): title is string => Boolean(title))
      .join('、') || '無查核項目'
  )
}

/** 刪除草稿確認框用的任務描述：名稱加查核項目。 */
export function draftTaskSummary(task: InspectionTask): string {
  return `「${task.name}」（查核項目：${taskItemsSummary(task)}）`
}

/**
 * IP-R02：只計算本計畫內包含該專案項目的任務，其他計畫不混入數字。
 * 已取消的任務不再涵蓋該項目，所以不計入，免得數字讓人以為還有有效任務。
 */
export function tasksForItem(
  planTasks: InspectionTask[],
  itemId: string,
): InspectionTask[] {
  return planTasks.filter(
    (task) =>
      task.status !== 'CANCELLED' &&
      task.items.some((taskItem) => taskItem.id === itemId),
  )
}

/**
 * 只有草稿的派出阻擋捷徑能取代下排指派入口，避免去重後無法指派。
 */
export function showsAssigneeShortcut(
  task: InspectionTask,
  can: {
    canModify: boolean
    canDispatchTask: boolean
    canAssignTask: boolean
  },
): boolean {
  return (
    task.status === 'DRAFT' &&
    dispatchBlockers(task).unassigned &&
    can.canModify &&
    can.canDispatchTask &&
    can.canAssignTask
  )
}
