import type { ReactNode } from 'react'
import type { FieldErrorBinding } from '../../../ui/fieldErrors'
import type { Project } from '../../projects/api'
import type { ProjectItemData } from '../../projectItems/api'
import type { InspectionTask, PlanningClient } from '../api'

/**
 * 規劃頁共用的型別，集中在這裡讓拆開後的元件與 hook 不必互相 import。
 */

/** 規劃頁操作與共用專案資料 API 的依賴介面。 */
export type PlanningPageClient = PlanningClient & {
  getProject(projectId: string): Promise<Pick<Project, 'id' | 'name'>>
  listProjectItems(projectId: string): Promise<ProjectItemData[]>
}

/** 成功提示所屬的區塊（ADM-R28：提示放在所屬區塊）。 */
export type NoticeArea = 'plans' | 'plan-detail' | 'tasks'

/** 成功提示的內容與位置。 */
export type PlanningNotice = {
  area: NoticeArea
  text: string
  /** 表單或來源隨導頁消失；只傳布林，不把 DOM 放進 history state。 */
  focusResult?: boolean
}

/**
 * 可顯示欄位錯誤的欄位代號。必填錯誤等送出才顯示，避免輸入前就出現
 * 錯誤；錯誤列在欄位旁並聚焦（PR-19、ADM-R28），讓使用者能找到修正位置。
 */
export type FieldKey =
  | 'plan-date'
  | 'plan-date-update'
  | 'plan-name'
  | 'plan-rename'
  | 'task-items'
  | 'task-name'
  | 'task-rename'
  | 'edit-task-items'
  | 'task-zone'
  | 'task-location'
  | 'task-assignee'
  | 'location-zone'
  | 'location-text'
  | 'suggested-assignee'
  | 'cancel-reason'

/** IP-R27：每個清單、詳情與表單都有自己的網址，對應一種畫面。 */
export type PlanningView =
  | 'list'
  | 'plan-new'
  | 'plan'
  | 'task-new'
  | 'task'
  | 'task-edit'
  | 'task-photos'
  | 'task-results'

/** 任務修改頁的區段，由網址的 section 參數決定。 */
export type EditSection = 'location' | 'assignee' | 'items'

/** 可被「確認捨棄變更」攔下的表單種類。 */
export type TaskFormKind = EditSection | 'name' | 'new-task'

/** 確認框要呈現與執行的內容。 */
export type ConfirmationRequest = {
  title: string
  details: ReactNode
  confirmLabel: string
  action: () => Promise<unknown>
  success: PlanningNotice
  danger?: boolean
}

/** 各表單送出前後的共用寫入流程（含錯誤對應到欄位）。 */
export type PlanningAct = (
  operation: () => Promise<unknown>,
  success: PlanningNotice,
  context?: string,
  bindings?: readonly FieldErrorBinding[],
  codeFields?: Readonly<Record<string, FieldKey>>,
) => Promise<boolean>

/** 修改任務地點表單的草稿。 */
export type LocationDraft = {
  task: InspectionTask
  zoneId: string
  locationText: string
}

/** 修改任務名稱表單的草稿。 */
export type NameDraft = { task: InspectionTask; name: string }

/** 修改草稿任務查核項目表單的草稿。 */
export type ItemsDraft = { task: InspectionTask; itemIds: string[] }

/** 修改建議指派表單的草稿。 */
export type AssigneeDraft = { task: InspectionTask; assigneeId: string }
