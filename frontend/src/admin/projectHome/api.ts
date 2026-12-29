import type { ProjectLifecycleState } from '../../projects/lifecycle'
import {
  installSheetsMockFromEnv,
  sheetsMockControls,
  summaryApi,
} from '../../sheets'

import type { WorkflowSummary as SheetsSummary } from '../../sheets'

let mockReady: Promise<void> | null = null

/**
 * IP-R30（流程摘要）的摘要與有效權限；task_counts_visible 為
 * false 時任務數字固定回 0，畫面不得當成真的 0 顯示（ADM-R16）。
 */
export interface WorkflowSummary {
  /** 沿用後端可見草稿數，概況只補說明，不重新計算。 */
  draft_count?: SheetsSummary['draft_count']
  cards?: SheetsSummary['cards']
  matrix?: SheetsSummary['matrix']
  reports?: SheetsSummary['reports']
  onboarding?: SheetsSummary['onboarding']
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
  task_counts: {
    DRAFT: number
    PENDING: number
    IN_PROGRESS: number
    COMPLETED: number
    CANCELLED: number
  }
  pending_reinspection_task_count: number
  task_counts_visible: boolean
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
