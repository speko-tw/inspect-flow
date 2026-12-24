import type { FormEvent } from 'react'
import { RequiredMark } from '../../../ui/Form'
import { blockImeEnter } from '../../../ui/submitGuard'
import type { ProjectItemData } from '../../projectItems/api'
import type { InspectionTask, ProjectZone, SuggestedAssignee } from '../api'
import { DiscardChangesBox } from './DiscardChangesBox'
import { describedBy, taskTitle, tasksForItem } from './planningHelpers'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'
import { OptionButtons } from './OptionButtons'
import type { TaskCreateDraft } from './useTaskCreateDraft'

/**
 * 新增草稿任務表單：名稱、查核項目、分區、補充地點與建議指派人。
 * 拆出來是因為它是規劃頁最大的一張表單，且欄位值全在
 * {@link TaskCreateDraft}；建立與取消會導頁與重設草稿，所以交給主頁的
 * `onSubmit`、`onCancel` 處理，這裡只負責呈現與欄位輸入。
 *
 * @param suggestedName 使用者還沒碰名稱欄前顯示的預設名稱。
 * @param planTasks 本計畫的任務，用來標示每個項目已被幾筆任務使用。
 * @param discarding 是否正在確認「捨棄變更」。
 * @param onRetry 重試讀取成員名單。
 */
export function TaskCreateForm({
  draft,
  suggestedName,
  items,
  loading,
  planTasks,
  zones,
  zonesDenied,
  members,
  membersUnavailable,
  membersFailure,
  membersFailureText,
  retryingMembers,
  onRetry,
  busy,
  feedback,
  onSubmit,
  onCancel,
  discarding,
  onKeepEditing,
  onDiscard,
  confirming = false,
}: {
  draft: TaskCreateDraft
  suggestedName: string
  items: ProjectItemData[]
  loading: boolean
  planTasks: InspectionTask[]
  zones: ProjectZone[]
  zonesDenied: boolean
  members: SuggestedAssignee[]
  membersUnavailable: boolean
  membersFailure: 'forbidden' | 'temporary' | null
  membersFailureText: string
  retryingMembers: boolean
  onRetry: (button: HTMLButtonElement, field: string) => void
  busy: boolean
  feedback: PlanningFeedback
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onCancel: () => void
  discarding: boolean
  onKeepEditing: () => void
  onDiscard: () => void
  confirming?: boolean
}) {
  const {
    error,
    errorContext,
    errorMessage,
    hasFieldError,
    fieldErrorId,
    fieldErrorText,
    clearFieldError,
  } = feedback
  const {
    taskItems,
    removedTaskItems,
    taskName,
    setTaskName,
    taskNameTouched,
    setTaskNameTouched,
    taskZoneId,
    setTaskZoneId,
    taskLocation,
    setTaskLocation,
    assigneeId,
    setAssigneeId,
    toggleItem,
  } = draft
  return (
    <form
      id="task-creation-form"
      onKeyDown={blockImeEnter}
      data-error-context="task"
      noValidate
      onSubmit={(event) => {
        if (confirming || discarding) {
          event.preventDefault()
          return
        }
        onSubmit(event)
      }}
    >
      <label>
        <span className="required-label">
          任務名稱 <RequiredMark />
        </span>
        <input
          aria-describedby={
            hasFieldError('task-name') ? fieldErrorId('task-name') : undefined
          }
          aria-invalid={hasFieldError('task-name')}
          data-field="task-name"
          maxLength={128}
          onChange={(event) => {
            setTaskName(event.target.value)
            setTaskNameTouched(true)
            clearFieldError('task-name')
          }}
          aria-required="true"
          required
          value={taskNameTouched ? taskName : suggestedName}
        />
      </label>
      {fieldErrorText('task-name')}
      <fieldset
        aria-describedby={describedBy(
          'task-items-hint',
          hasFieldError('task-items') && fieldErrorId('task-items'),
        )}
        aria-required="true"
        aria-invalid={hasFieldError('task-items')}
        data-field="task-items"
        tabIndex={-1}
      >
        <legend>
          選擇一筆以上查核項目 <RequiredMark />
        </legend>
        <p className="field-hint" id="task-items-hint">
          至少選擇一筆查核項目。一次可以勾選多個項目，交給同一個人一起查。
        </p>
        {removedTaskItems.length > 0 && (
          <p role="status">
            已移除剛停用的項目：{removedTaskItems.join('、')}
          </p>
        )}
        {/* IP-R24：新增任務不得選入停用項目，清單只列啟用者。 */}
        {!loading &&
          items.length > 0 &&
          !items.some((item) => item.is_active !== false) && (
            <p className="field-hint">
              目前沒有啟用的查核項目，請先到專案查核項目新增或恢復。
            </p>
          )}
        {!loading && items.length === 0 && (
          <p className="field-hint">
            這個專案還沒有查核項目，請先到專案查核項目新增。
          </p>
        )}
        {items
          .filter((item) => item.is_active !== false)
          .map((item) => {
            const existingTasks = tasksForItem(planTasks, item.id)
            const selected = taskItems.includes(item.id)
            return (
              <div key={item.id}>
                <label>
                  <input
                    checked={selected}
                    onChange={(event) => {
                      toggleItem(item.id, event.target.checked)
                      clearFieldError('task-items')
                    }}
                    type="checkbox"
                    value={item.id}
                  />
                  {item.instruction
                    ? [item.title, item.instruction].join(' — ')
                    : item.title}
                </label>
                {/* IP-R02 允許同項目建立多筆任務，所以只標示已有
                    幾筆、不擋選擇，讓使用者自己避開重複任務。 */}
                {existingTasks.length > 0 && (
                  <details>
                    <summary style={{ minHeight: 44 }}>
                      本計畫已有 {existingTasks.length} 筆任務
                    </summary>
                    <ul>
                      {existingTasks.map((task) => (
                        <li key={task.id}>
                          {taskTitle(task) || '未命名任務'}
                          {task.zone ? `（${task.zone.name}）` : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {selected && existingTasks.length > 0 && (
                  <p className="field-hint">
                    此項目已在本計畫任務中使用；仍可新增另一筆查核任務。
                  </p>
                )}
              </div>
            )
          })}
      </fieldset>
      {fieldErrorText('task-items')}
      {zones.length > 0 && !zonesDenied && (
        <div>
          {zones.length <= 4 ? (
            <OptionButtons
              name="task-zone"
              label="任務分區"
              value={taskZoneId}
              options={zones.map((zone) => ({
                value: zone.id,
                label: zone.name,
              }))}
              required
              describedBy={describedBy(
                'task-zone-hint',
                hasFieldError('task-zone') && fieldErrorId('task-zone'),
              )}
              invalid={hasFieldError('task-zone')}
              onChange={(value) => {
                setTaskZoneId(value)
                clearFieldError('task-zone')
              }}
            />
          ) : (
            <label>
              <span className="required-label">
                任務分區 <RequiredMark />
              </span>
              <select
                aria-describedby={describedBy(
                  'task-zone-hint',
                  hasFieldError('task-zone') && fieldErrorId('task-zone'),
                )}
                aria-invalid={hasFieldError('task-zone')}
                onChange={(event) => {
                  setTaskZoneId(event.target.value)
                  clearFieldError('task-zone')
                }}
                data-field="task-zone"
                aria-required="true"
                required
                value={taskZoneId}
              >
                <option value="">請選擇分區</option>
                {zones.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="field-hint" id="task-zone-hint">
            必填，從專案分區中選一個。
          </span>
          {fieldErrorText('task-zone')}
        </div>
      )}
      {error && errorContext === 'task' && (
        <p ref={errorMessage} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
      <label>
        補充地點
        <input
          aria-describedby={
            hasFieldError('task-location')
              ? fieldErrorId('task-location')
              : undefined
          }
          aria-invalid={hasFieldError('task-location')}
          maxLength={256}
          onChange={(event) => {
            setTaskLocation(event.target.value)
            clearFieldError('task-location')
          }}
          data-field="task-location"
          value={taskLocation}
        />
      </label>
      {fieldErrorText('task-location')}
      {membersUnavailable || members.length + 1 > 4 ? (
        <label>
          建議指派人
          <select
            aria-describedby={
              [
                hasFieldError('task-assignee')
                  ? fieldErrorId('task-assignee')
                  : '',
                membersUnavailable ? 'assignee-list-unavailable-create' : '',
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            aria-invalid={hasFieldError('task-assignee')}
            onChange={(event) => {
              setAssigneeId(event.target.value)
              clearFieldError('task-assignee')
            }}
            disabled={membersUnavailable}
            data-field="task-assignee"
            value={assigneeId}
          >
            <option value="">不指定</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name_zh ?? member.username}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <OptionButtons
          name="task-assignee"
          label="建議指派人"
          value={assigneeId}
          options={[
            { value: '', label: '不指定' },
            ...members.map((member) => ({
              value: member.id,
              label: member.name_zh ?? member.username,
            })),
          ]}
          describedBy={
            hasFieldError('task-assignee')
              ? fieldErrorId('task-assignee')
              : undefined
          }
          invalid={hasFieldError('task-assignee')}
          onChange={(value) => {
            setAssigneeId(value)
            clearFieldError('task-assignee')
          }}
        />
      )}
      <p className="field-hint" id="task-assignee-hint">
        派出任務前要先指定建議指派人，但那只是建議，不限制誰能查核；實際由開始查核的人留下紀錄。
      </p>
      {membersUnavailable && (
        <p
          className="assignee-list-unavailable"
          id="assignee-list-unavailable-create"
          tabIndex={-1}
        >
          {membersFailureText}
        </p>
      )}
      {membersFailure === 'temporary' && (
        <button
          disabled={retryingMembers}
          onClick={(event) => onRetry(event.currentTarget, 'task-assignee')}
          type="button"
        >
          {retryingMembers ? '重新載入中…' : '重新載入'}
        </button>
      )}
      {fieldErrorText('task-assignee')}
      {discarding && (
        <DiscardChangesBox
          message="新增任務內容尚未儲存；捨棄後無法復原。"
          onKeepEditing={onKeepEditing}
          onDiscard={onDiscard}
        />
      )}
      <PlanningFormActions
        onCancel={onCancel}
        submitLabel="新增草稿查核任務"
        loadingText="新增中…"
        busy={busy}
        confirming={discarding || confirming}
      />
    </form>
  )
}
