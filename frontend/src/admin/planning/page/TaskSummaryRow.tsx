import { Link } from 'react-router'
import type { InspectionTask } from '../api'

/** UDS-R33：任務名稱是清單的逐筆入口，其餘欄位由 DataTable 提供。 */
export function TaskSummaryRow({
  task,
  to,
}: {
  task: InspectionTask
  to: string
}) {
  return (
    <Link
      className="planning-task-name-link"
      to={to}
      aria-label={task.name}
      aria-describedby={`task-${task.id}-summary`}
    >
      <span className="planning-task-name">{task.name}</span>
    </Link>
  )
}
