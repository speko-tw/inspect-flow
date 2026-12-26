import type { ProjectLifecycleState } from '../../projects/lifecycle'
import {
  installSheetsMockFromEnv,
  sheetsMockControls,
  summaryApi,
} from '../../sheets'

import type { WorkflowSummary as SheetsSummary } from '../../sheets'

let mockReady: Promise<void> | null = null

/**
 * 尚未切換的區段沿用既有下一步代碼；新版概況改用摘要的 cards、
 * matrix 與 onboarding，不在前端推導業務狀態（SHT-R83～R85）。
 */
export interface WorkflowStep {
  code:
    | 'add_members'
    | 'add_inspection_items'
    | 'create_plan'
    | 'create_tasks'
    | 'dispatch_draft_tasks'
    | 'complete_reinspection'
    | 'create_report'
  count: number
  pending: boolean
}

/** 首頁可導向的下一步代碼。 */
export type WorkflowStepCode = WorkflowStep['code']

/**
 * IP-R30（流程摘要）的摘要與有效權限；task_counts_visible 為
 * false 時任務數字固定回 0，畫面不得當成真的 0 顯示（ADM-R16）。
 */
export interface WorkflowSummary {
  cards?: SheetsSummary['cards']
  matrix?: SheetsSummary['matrix']
  reports?: SheetsSummary['reports']
  onboarding?: SheetsSummary['onboarding']
  draft_count?: SheetsSummary['draft_count']
  can_view_intake_quantities?: boolean
  /** 相關公司結案仍可修改；不以其他專案寫入入口反推。 */
  can_update_companies?: boolean
  can_manage_lifecycle?: boolean
  project: {
    lifecycle_state?: ProjectLifecycleState
    id: string
    project_code: string
    name: string
    /** DOM-R76：登記表中的角色值；標籤由前端依角色清單對應。 */
    company_role: string
  }
  member_count: number
  inspection_item_count: number
  zone_count: number
  plan_count?: number
  task_counts: {
    DRAFT: number
    PENDING: number
    IN_PROGRESS: number
    COMPLETED: number
    CANCELLED: number
  }
  pending_reinspection_task_count: number
  next_steps: WorkflowStep[]
  primary_step: WorkflowStepCode | null
  task_counts_visible: boolean
  draft_tasks_missing_assignee: number
  viewer_permission_codes: string[]
  can_apply_templates: boolean
}

/** 讀取專案流程摘要；非成員或無摘要讀取權限時由後端拒絕。 */
export async function getWorkflowSummary(
  projectId: string,
): Promise<WorkflowSummary> {
  // 同一頁面生命週期只初始化一次，避免導覽重建假資料而抹掉操作結果。
  if (!sheetsMockControls()) {
    await (mockReady ??= installSheetsMockFromEnv())
  }
  const summary = await summaryApi.get(projectId)
  const state = summary.project.lifecycle_state
  if (state !== 'ACTIVE' && state !== 'CLOSED' && state !== 'ARCHIVED') {
    throw new Error('無法辨識專案狀態，請重新載入。')
  }
  return {
    ...summary,
    project: { ...summary.project, lifecycle_state: state },
  }
}
