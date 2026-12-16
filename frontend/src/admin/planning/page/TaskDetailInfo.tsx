import type { ReactNode, Ref } from 'react'
import { Link } from 'react-router'
import { StatusBadge } from '../../../ui/Badge'
import { inactiveAssigneeNotice } from '../../../ui/SuggestedAssignee'
import { TaskResultSummary } from '../../results/ResultBadges'
import type { InspectionTask } from '../api'
import { taskItemsSummary, taskTitle } from './planningHelpers'
import type { EditSection, PlanningView } from './planningTypes'

/**
 * 任務詳情與任務修改頁上方的資訊區：所屬計畫、標題、結果摘要、
 * 分區、補充地點、查核項目、建議指派與取消原因。
 * 拆出來是因為這一塊是純呈現；修改頁（task-edit）只顯示與正在修改的
 * 區段相關的那幾行，所以由 `editSection` 決定哪些行出現。
 *
 * @param readOnlyBlockers 唯讀時的派出阻擋說明，要夾在結果摘要與分區
 *   之間，所以由主頁傳入而不是在這裡組。
 * @param headingRef 任務標題的 ref，導頁完成後主頁用它定位焦點。
 */
export function TaskDetailInfo({
  task,
  view,
  editSection,
  planName,
  plannedCompletionDate,
  planPath,
  planArchived,
  headingRef,
  readOnlyBlockers,
}: {
  task: InspectionTask
  view: PlanningView
  editSection: EditSection
  planName: string
  plannedCompletionDate: string | null
  planPath: string
  planArchived: boolean
  headingRef: Ref<HTMLHeadingElement>
  readOnlyBlockers: ReactNode
}) {
  return (
    <>
      {view === 'task' && (
        <p className="planning-parent-plan">
          所屬計畫：
          <Link to={planPath}>{planName}</Link>
        </p>
      )}
      {view === 'task' && (
        <h2
          ref={headingRef}
          data-task-heading={task.id}
          id={`task-${task.id}-heading`}
          tabIndex={-1}
        >
          {taskTitle(task)} <StatusBadge parenthesized status={task.status} />
        </h2>
      )}
      {view === 'task' && <TaskResultSummary task={task} />}
      {view === 'task' && (
        <p>預定查完日：{plannedCompletionDate ?? '未設日期'}</p>
      )}
      {readOnlyBlockers}
      {(view === 'task' || editSection === 'location') && task.zone && (
        <p>分區：{task.zone.name}</p>
      )}
      {(view === 'task' || editSection === 'location') &&
        task.location_text && <p>補充地點：{task.location_text}</p>}
      {(view === 'task' || editSection === 'items') && (
        <p>查核項目：{taskItemsSummary(task)}</p>
      )}
      {(view === 'task' || editSection === 'assignee') &&
        task.status !== 'COMPLETED' && (
          <p>
            建議指派：
            {task.assignee?.name_zh ?? task.assignee?.username ?? '未指派'}
            {task.assignee?.is_active === false &&
              (inactiveAssigneeNotice(task.status, planArchived).includes(
                '請改派',
              ) ? (
                <strong className="field-error">（已停用，請改派）</strong>
              ) : (
                <span className="muted-text">（已停用）</span>
              ))}
          </p>
        )}
      {view === 'task' && task.status === 'COMPLETED' && (
        <p>完成者：{task.completed_by_user?.name_zh ?? '未記錄'}</p>
      )}
      {task.status === 'CANCELLED' && (
        <p>取消原因：{task.cancellation_reason}</p>
      )}
      {view === 'task' &&
        task.status !== 'DRAFT' &&
        task.status !== 'COMPLETED' && (
          <p className="notice notice-info">任務已派出，不能更換查核項目</p>
        )}
    </>
  )
}
