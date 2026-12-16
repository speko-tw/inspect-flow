import type { FieldErrorBinding } from '../../../ui/fieldErrors'
import type { FieldKey } from './planningTypes'

/**
 * 規劃頁表單欄位的錯誤文案與後端錯誤對應表。拆成獨立檔案是因為
 * 這些都是靜態資料，與畫面狀態無關，也讓各表單元件能共用同一份。
 */

export const READ_ONLY_NOTICE =
  '你在這個專案只能查看計畫與任務，不能新增、修改或派出。' +
  '需要調整請找有管理權限的專案成員或管理者。'
export const ASSIGNEE_LIST_UNAVAILABLE_NOTICE =
  '看不到成員名單，這次只能選「不指定」，' + '之後請有權限的人補上。'

export const FIELD_ERROR: Partial<Record<FieldKey, string>> = {
  'plan-date': '請輸入有效的預定查完日。',
  'plan-date-update': '請輸入有效的預定查完日。',
  'plan-name': '請輸入計畫名稱。',
  'plan-rename': '請輸入計畫名稱。',
  'task-items': '請至少選擇一筆查核項目。',
  'task-name': '請輸入任務名稱。',
  'task-rename': '請輸入任務名稱。',
  'edit-task-items': '請至少選擇一筆查核項目。',
  'task-zone': '請選擇任務分區。',
  'location-zone': '請選擇任務分區。',
}

// 路徑依各 API 請求 body 綁定，避免不同表單的同名欄位互相搶焦點。
export const PLAN_CREATE_BINDINGS: FieldErrorBinding[] = [
  { path: '/planned_completion_date', key: 'plan-date' },
  { path: '/name', key: 'plan-name' },
]
export const PLAN_RENAME_BINDINGS: FieldErrorBinding[] = [
  { path: '/planned_completion_date', key: 'plan-date-update' },
  { path: '/name', key: 'plan-rename' },
]
export const TASK_CREATE_BINDINGS: FieldErrorBinding[] = [
  { path: '/name', key: 'task-name' },
  { path: '/item_ids', key: 'task-items' },
  { path: '/zone_id', key: 'task-zone' },
  { path: '/location_text', key: 'task-location' },
  { path: '/suggested_assignee_id', key: 'task-assignee' },
]
export const TASK_RENAME_BINDINGS: FieldErrorBinding[] = [
  { path: '/name', key: 'task-rename' },
]
export const TASK_ITEMS_BINDINGS: FieldErrorBinding[] = [
  { path: '/item_ids', key: 'edit-task-items' },
]
export const TASK_LOCATION_BINDINGS: FieldErrorBinding[] = [
  { path: '/zone_id', key: 'location-zone' },
  { path: '/location_text', key: 'location-text' },
]
export const TASK_ASSIGNEE_BINDINGS: FieldErrorBinding[] = [
  { path: '/assignee_id', key: 'suggested-assignee' },
]
export const TASK_CANCEL_BINDINGS: FieldErrorBinding[] = [
  { path: '/reason', key: 'cancel-reason' },
]

// 任務的業務 422（沒有 fields 清單、只有專用錯誤碼）也要落在對應欄位旁並
// 聚焦（ADM-R28）；IP-AC15 的零點位項目錯誤也屬於查核項目欄位。
// 各表單欄位不同，所以每個表單各一張表。
export const TASK_CODE_MESSAGES: Record<string, string> = {
  'project_inspection_item.inactive':
    '所選的查核項目剛被停用，清單已更新並取消勾選，請確認後再送出。',
  'inspection_task.invalid_zone': '所選分區不屬於這個專案，請重新選擇。',
  'inspection_task.invalid_assignee':
    '建議指派人不是這個專案的成員，請重新選擇。',
  'inspection_task.items_required': '請至少選擇一筆查核項目。',
  'inspection_task.item_without_points': [
    '所選查核項目沒有查核項次，',
    '請先補上項次或改選其他項目。',
  ].join(''),
  'inspection_task.invalid_project_item':
    '所選查核項目不屬於這個專案，請重新整理後再選。',
  'inspection_task.invalid_location': '補充地點內容不符合規則，請修改後再試。',
  'inspection_task.invalid_name': '任務名稱需為 1 到 128 個字元。',
}
export const TASK_CREATE_CODE_FIELDS: Record<string, FieldKey> = {
  'project_inspection_item.inactive': 'task-items',
  'inspection_task.invalid_name': 'task-name',
  'inspection_task.invalid_zone': 'task-zone',
  'inspection_task.invalid_assignee': 'task-assignee',
  'inspection_task.items_required': 'task-items',
  'inspection_task.item_without_points': 'task-items',
  'inspection_task.invalid_project_item': 'task-items',
  'inspection_task.invalid_location': 'task-location',
}
export const TASK_RENAME_CODE_FIELDS: Record<string, FieldKey> = {
  'inspection_task.invalid_name': 'task-rename',
}
export const TASK_ITEMS_CODE_FIELDS: Record<string, FieldKey> = {
  'project_inspection_item.inactive': 'edit-task-items',
  'inspection_task.items_required': 'edit-task-items',
  'inspection_task.item_without_points': 'edit-task-items',
  'inspection_task.invalid_project_item': 'edit-task-items',
}
export const TASK_LOCATION_CODE_FIELDS: Record<string, FieldKey> = {
  'inspection_task.invalid_zone': 'location-zone',
  'inspection_task.invalid_location': 'location-text',
}
export const TASK_ASSIGNEE_CODE_FIELDS: Record<string, FieldKey> = {
  'inspection_task.invalid_assignee': 'suggested-assignee',
}
