import type { MouseEvent } from 'react'
import type { InspectionTask } from '../api'
import { dispatchBlockers } from './planningHelpers'
import type { EditSection } from './planningTypes'

/**
 * 草稿任務「派出前還需要什麼」的說明與欄位捷徑。
 * 拆出來是因為它在任務詳情裡出現兩次（可修改時放在操作列上方、唯讀時
 * 放在資訊區），兩處共用同一份判斷（ADM-R28、IP-R10）。
 *
 * 派出鈕的描述只包含原因與欄位捷徑，不包含額外的權限提示。
 *
 * @param assigneeShortcut 是否用捷徑取代下排的指派入口，避免去重後無法指派。
 * @param onShortcut 點擊欄位捷徑；主頁負責清除舊提示、登記觸發按鈕並導頁。
 * @param onOpenItems 點擊「選擇查核項目」直接開啟項目編輯。
 */
export function DispatchBlockers({
  task,
  canModify,
  canDispatchTask,
  canAssignTask,
  canManageTask,
  assigneeShortcut,
  onShortcut,
  onOpenItems,
}: {
  task: InspectionTask
  canModify: boolean
  canDispatchTask: boolean
  canAssignTask: boolean
  canManageTask: boolean
  assigneeShortcut: boolean
  onShortcut: (
    event: MouseEvent<HTMLButtonElement>,
    task: InspectionTask,
    section: EditSection,
    label: string,
  ) => void
  onOpenItems: (task: InspectionTask) => void
}) {
  if (task.status !== 'DRAFT') return null
  const blockers = dispatchBlockers(task)
  if (!Object.values(blockers).some(Boolean)) return null
  if (canModify && canDispatchTask) {
    const reasons = [
      {
        blocked: blockers.unassigned,
        label: '指定建議指派人',
        allowed: assigneeShortcut,
        section: 'assignee' as const,
      },
      {
        blocked: blockers.noLocation,
        label: '填寫地點',
        allowed: canManageTask,
        section: 'location' as const,
      },
      {
        blocked: blockers.noItems,
        label: '選擇查核項目',
        allowed: canManageTask,
        section: 'items' as const,
      },
    ].filter((reason) => reason.blocked)
    return (
      <>
        <p id={`dispatch-needs-${task.id}`}>
          派出前還需要：
          {reasons.map((reason, index) => (
            <span key={reason.label}>
              {index > 0 && '、'}
              {reason.allowed ? (
                <button
                  onClick={(event) =>
                    onShortcut(event, task, reason.section, reason.label)
                  }
                  type="button"
                >
                  {reason.label}
                </button>
              ) : (
                reason.label
              )}
            </span>
          ))}
        </p>
        {blockers.unassigned && !canAssignTask && (
          <p>請洽有指派權限的專案管理者</p>
        )}
      </>
    )
  }
  return (
    <ul
      aria-label="派出前需要處理的項目"
      className="task-dispatch-blockers"
      // Safari 在隱藏項目符號時需要明示清單語意。
      role="list"
      style={{ listStyle: 'none' }}
    >
      {blockers.unassigned && <li>尚未指派建議指派人。</li>}
      {blockers.noLocation && (
        <li>
          {canModify && canManageTask ? '尚未填寫地點：' : '尚未填寫地點。'}
          {canModify && canManageTask && (
            <button
              onClick={(event) =>
                onShortcut(event, task, 'location', '填寫地點')
              }
              type="button"
            >
              填寫地點
            </button>
          )}
        </li>
      )}
      {blockers.noItems && (
        <li>
          {canModify && canManageTask
            ? '尚未選擇查核項目：請直接修改這筆草稿的查核項目。'
            : '尚未選擇查核項目。'}
          {canModify && canManageTask && task.status === 'DRAFT' && (
            <button onClick={() => onOpenItems(task)} type="button">
              選擇查核項目
            </button>
          )}
        </li>
      )}
    </ul>
  )
}
