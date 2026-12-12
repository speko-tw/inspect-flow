import { Link } from 'react-router'
import { inactiveAssigneeNotice } from '../../../ui/SuggestedAssignee'
import { StatusBadge } from '../../../ui/Badge'
import { TaskResultSummary } from '../../results/ResultBadges'
import type { InspectionTask } from '../api'
import { taskItemsSummary } from './planningHelpers'

/**
 * 計畫詳情裡的一列任務摘要：名稱、狀態、結果摘要、項目、地點與
 * 建議指派人，整列是進入任務詳情的連結。
 * 拆出來是因為摘要列是純呈現，與任務詳情頁的修改表單完全分開。
 * 外層的 `li`、`article` 由主頁保留，進入任務詳情時 DOM 節點才會沿用，
 * 不會因為換成別的元件而整列重建（焦點與測試參照都依賴這點）。
 *
 * @param to 任務詳情網址。
 * @param planArchived 計畫是否已封存，影響停用指派人的提示文字。
 */
export function TaskSummaryRow({
  task,
  to,
  planArchived,
}: {
  task: InspectionTask
  to: string
  planArchived: boolean
}) {
  return (
    <Link
      className="planning-task-row"
      to={to}
      aria-label={task.name}
      aria-describedby={[
        `task-${task.id}-state`,
        `task-${task.id}-summary`,
      ].join(' ')}
    >
      <h4>
        <span className="planning-task-name">{task.name}</span>{' '}
        <span id={`task-${task.id}-state`}>
          <StatusBadge parenthesized status={task.status} />
        </span>
      </h4>
      <TaskResultSummary task={task} />
      <p className="planning-task-summary" id={`task-${task.id}-summary`}>
        {taskItemsSummary(task)}｜
        {task.zone?.name ?? task.location_text ?? '未填地點'}
        ｜建議指派：
        {task.assignee?.name_zh ?? task.assignee?.username ?? '未指派'}
        {task.assignee?.is_active === false && (
          <span>
            {inactiveAssigneeNotice(task.status, planArchived).includes(
              '請改派',
            )
              ? '（已停用，請改派）'
              : '（已停用）'}
          </span>
        )}
      </p>
    </Link>
  )
}
