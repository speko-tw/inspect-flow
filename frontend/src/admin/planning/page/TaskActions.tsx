import type { MouseEvent, Ref } from 'react'
import { Link } from 'react-router'
import { ROUTES, routePath } from '../../../routes'
import { inactiveAssigneeNotice } from '../../../ui/SuggestedAssignee'
import type { InspectionTask } from '../api'
import {
  dispatchBlockers,
  draftTaskSummary,
  taskItemsSummary,
} from './planningHelpers'
import type { PlanningPermissions } from './planningPermissions'
import type { ConfirmationRequest, PlanningPageClient } from './planningTypes'
import { Button } from '../../../components/Button'

// ADM-R28：列出分區與指派資訊，並讓改名後仍能辨認任務項目。
function dispatchConfirmation(task: InspectionTask) {
  return (
    <>
      <ul>
        <li>任務：{task.name}</li>
        <li>查核項目：{taskItemsSummary(task)}</li>
        <li>分區：{task.zone?.name ?? '未設定分區'}</li>
        <li>
          建議指派人：
          {task.assignee?.name_zh ?? task.assignee?.username ?? '未指派'}
        </li>
      </ul>
      <p>派出後現場即可查看</p>
    </>
  )
}

/**
 * 任務詳情的操作列：派出、修改建議指派／地點／項目／名稱、取消、
 * 恢復與刪除草稿。拆出來是因為按鈕的顯示條件（任務狀態加上六個權限
 * 旗標）自成一組規則，與資訊區、修改表單分開才容易對照。
 *
 * 需要確認的操作（派出、恢復、刪除）直接在這裡組確認框內容並交給
 * `confirm`；需要登記觸發按鈕或導頁的操作則交給主頁的 `on*` 處理。
 *
 * @param assigneeShortcut 派出阻擋捷徑已取代下排指派入口時為 true。
 * @param nameEditing 修改名稱表單開著時，派出鈕不搶主要按鈕樣式。
 * @param itemsTriggerRef 「修改查核項目」鈕的 ref，關閉表單時還焦點用。
 */
export function TaskActions({
  task,
  planArchived,
  busy,
  client,
  can,
  assigneeShortcut,
  nameEditing,
  itemsTriggerRef,
  confirm,
  onEditAssignee,
  onEditLocation,
  onEditItems,
  onEditName,
  onCancelTask,
}: {
  task: InspectionTask
  planArchived: boolean
  busy: boolean
  client: PlanningPageClient
  can: Pick<
    PlanningPermissions,
    | 'canDispatchTask'
    | 'canAssignTask'
    | 'canManageTask'
    | 'canCancelTask'
    | 'canDeleteTask'
  >
  assigneeShortcut: boolean
  nameEditing: boolean
  itemsTriggerRef: Ref<HTMLButtonElement>
  confirm: (options: ConfirmationRequest) => void
  onEditAssignee: (
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
  onEditLocation: (
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
  onEditItems: (task: InspectionTask) => void
  onEditName: (
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
  onCancelTask: (
    task: InspectionTask,
    event: MouseEvent<HTMLButtonElement>,
  ) => void
}) {
  const {
    canDispatchTask,
    canAssignTask,
    canManageTask,
    canCancelTask,
    canDeleteTask,
  } = can
  return (
    <div className="planning-task-actions">
      <div className="named-row-actions">
        {task.status === 'DRAFT' && canDispatchTask && (
          <Button
            variant={nameEditing ? 'secondary' : 'primary'}
            aria-describedby={
              Object.values(dispatchBlockers(task)).some(Boolean)
                ? `dispatch-needs-${task.id}`
                : undefined
            }
            disabled={
              busy || Object.values(dispatchBlockers(task)).some(Boolean)
            }
            onClick={() =>
              confirm({
                title: '派出這個任務？',
                confirmLabel: '確認派出',
                action: () => client.dispatchTask(task.id),
                success: {
                  area: 'tasks',
                  text: '已派出任務，現場可以查看了。',
                },
                details: dispatchConfirmation(task),
              })
            }
            type="button"
          >
            派出任務
          </Button>
        )}
        {['DRAFT', 'PENDING', 'IN_PROGRESS'].includes(task.status) && (
          <>
            {canAssignTask && !assigneeShortcut && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={(event) => onEditAssignee(task, event)}
                type="button"
              >
                {task.assignee ? '修改建議指派' : '指定建議指派人'}
                {task.assignee?.is_active === false
                  ? inactiveAssigneeNotice(task.status, planArchived)
                  : ''}
              </Button>
            )}
            {canManageTask && (
              <Button
                variant={nameEditing ? 'tertiary' : 'secondary'}
                disabled={busy}
                onClick={(event) => onEditLocation(task, event)}
                type="button"
              >
                修改地點
              </Button>
            )}
            {canManageTask && task.status === 'DRAFT' && (
              <Button
                variant="tertiary"
                disabled={busy}
                onClick={() => onEditItems(task)}
                ref={itemsTriggerRef}
                type="button"
              >
                修改查核項目
              </Button>
            )}
            {canManageTask && (
              <Button
                variant="tertiary"
                disabled={busy}
                onClick={(event) => onEditName(task, event)}
                type="button"
              >
                修改名稱
              </Button>
            )}
          </>
        )}
        {task.status === 'CANCELLED' && canCancelTask && (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              confirm({
                title: '恢復這個任務？',
                confirmLabel: '確認恢復',
                details: <p>任務將恢復至取消前狀態。</p>,
                action: () => client.restoreTask(task.id),
                success: {
                  area: 'tasks',
                  text: '已恢復任務。',
                },
              })
            }
            type="button"
          >
            恢復任務
          </Button>
        )}
      </div>
      {((['PENDING', 'IN_PROGRESS'].includes(task.status) && canCancelTask) ||
        (task.status === 'DRAFT' && canDeleteTask)) && (
        <div className="planning-danger-actions" aria-label="危險操作">
          {['PENDING', 'IN_PROGRESS'].includes(task.status) &&
            canCancelTask && (
              <Button
                variant="destructiveOutline"
                disabled={busy}
                onClick={(event) => onCancelTask(task, event)}
                type="button"
              >
                取消任務
              </Button>
            )}
          {task.status === 'DRAFT' && canDeleteTask && (
            <Button
              variant="destructiveOutline"
              disabled={busy}
              onClick={() =>
                confirm({
                  title: '刪除這個草稿？',
                  confirmLabel: '確認刪除',
                  action: () => client.deleteDraftTask(task.id),
                  success: {
                    area: 'tasks',
                    text: '已刪除草稿任務。',
                  },
                  danger: true,
                  details: (
                    <p>
                      {`任務${draftTaskSummary(task)}。` + '刪除後無法復原。'}
                    </p>
                  ),
                })
              }
              type="button"
            >
              刪除草稿
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * #1267：已派出、本人有現場查核權限時，從內業任務頁直接進現場頁。
 * 兼內業與現場的人不必回到首頁找入口；草稿、已完成、已取消與封存
 * 計畫沒有可做的現場工作，所以不顯示。實際由誰開始查核由現場頁決定，
 * 這裡不依建議指派人過濾。
 */
export function FieldInspectLink({
  task,
  planArchived,
  canInspect,
}: {
  task: InspectionTask
  planArchived: boolean
  canInspect: boolean
}) {
  if (
    !canInspect ||
    planArchived ||
    !['PENDING', 'IN_PROGRESS'].includes(task.status)
  )
    return null
  return (
    <div className="planning-field-link">
      <Link
        className="btn btn-primary"
        to={routePath(ROUTES.fieldTask, { id: task.id })}
      >
        去現場查核
      </Link>
    </div>
  )
}
