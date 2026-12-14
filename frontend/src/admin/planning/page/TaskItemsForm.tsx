import type { FormEvent } from 'react'
import { RequiredMark } from '../../../ui/Form'
import { blockImeEnter } from '../../../ui/submitGuard'
import type { ProjectItemData } from '../../projectItems/api'
import type { InspectionTask } from '../api'
import { TASK_ITEMS_BINDINGS, TASK_ITEMS_CODE_FIELDS } from './planningFields'
import { describedBy, taskTitle, tasksForItem } from './planningHelpers'
import type {
  ItemsDraft,
  PlanningAct,
  PlanningPageClient,
} from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'
import { DiscardChangesBox } from './DiscardChangesBox'

/** IP-R24：項目文字與停用標記共用容器，窄螢幕不拆成兩個 flex 欄。 */
function ItemChoiceLabel({ item }: { item: ProjectItemData }) {
  return (
    <span className="planning-item-label">
      {item.instruction
        ? [item.title, item.instruction].join(' — ')
        : item.title}
      {item.is_active === false && (
        <span className="planning-inactive-label">（已停用）</span>
      )}
    </span>
  )
}

/**
 * 修改草稿任務查核項目的表單。
 * 拆出來是因為項目勾選有一組獨有的停用項目規則（IP-R24）：停用項目
 * 只在原本就勾著時才列出，取消勾選後不能再加回。
 *
 * @param draft 目前編輯中的任務與勾選的項目 id。
 * @param items 專案的全部查核項目（含停用）。
 * @param planTasks 本計畫的任務，用來標示「本計畫已有 N 筆任務」。
 */
export function TaskItemsForm({
  draft,
  onChange,
  items,
  planTasks,
  busy,
  client,
  act,
  feedback,
  onCancel,
  confirming = false,
  discarding = false,
  onKeepEditing = () => {},
  onDiscard = () => {},
}: {
  draft: ItemsDraft
  onChange: (draft: ItemsDraft) => void
  items: ProjectItemData[]
  planTasks: InspectionTask[]
  busy: boolean
  client: PlanningPageClient
  act: PlanningAct
  feedback: PlanningFeedback
  onCancel: () => void
  confirming?: boolean
  discarding?: boolean
  onKeepEditing?: () => void
  onDiscard?: () => void
}) {
  const {
    error,
    errorContext,
    errorMessage,
    hasFieldError,
    fieldErrorId,
    fieldErrorText,
    clearFieldError,
    rejectBlank,
  } = feedback
  const task = draft.task
  async function updateTaskItems(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (confirming || discarding) return
    if (rejectBlank('edit-task-items', draft.itemIds.length === 0)) {
      return
    }
    await act(
      () =>
        client.updateTaskItems(draft.task.id, {
          item_ids: draft.itemIds,
        }),
      { area: 'tasks', text: '已更新草稿任務的查核項目。' },
      'items',
      TASK_ITEMS_BINDINGS,
      TASK_ITEMS_CODE_FIELDS,
    )
  }
  return (
    <form
      onKeyDown={blockImeEnter}
      aria-labelledby="planning-heading"
      data-error-context="items"
      noValidate
      onSubmit={(event) => void updateTaskItems(event)}
    >
      <fieldset
        aria-describedby={describedBy(
          `task-${task.id}-items-hint`,
          hasFieldError('edit-task-items') && fieldErrorId('edit-task-items'),
        )}
        aria-required="true"
        aria-invalid={hasFieldError('edit-task-items')}
        data-field="edit-task-items"
        tabIndex={-1}
      >
        <legend>
          選擇一筆以上查核項目 <RequiredMark />
        </legend>
        <p className="field-hint" id={`task-${task.id}-items-hint`}>
          至少選擇一筆查核項目。
        </p>
        {/* IP-R24：草稿選單只額外呈現原本就選著的
        停用項目，不讓使用者把它換成其他停用項目。 */}
        {items
          .filter(
            (item) =>
              item.is_active !== false || draft.itemIds.includes(item.id),
          )
          .map((item) => {
            const existingTasks = tasksForItem(planTasks, item.id).filter(
              (existing) => existing.id !== task.id,
            )
            const selected = draft.itemIds.includes(item.id)
            const inactiveNoteId = [
              'task',
              task.id,
              'item',
              item.id,
              'inactive-note',
            ].join('-')
            return (
              <div className="planning-task-item-choice" key={item.id}>
                <label>
                  <input
                    aria-describedby={
                      item.is_active === false ? inactiveNoteId : undefined
                    }
                    checked={selected}
                    onChange={(event) => {
                      // 取消勾選的停用項目會從清單消失，
                      // 先把焦點移到選單群組，避免掉到 body。
                      if (!event.target.checked && item.is_active === false) {
                        event.currentTarget.closest('fieldset')?.focus({
                          preventScroll: true,
                        })
                      }
                      const selectedIds = draft.itemIds
                      onChange({
                        ...draft,
                        itemIds: event.target.checked
                          ? [...selectedIds, item.id]
                          : selectedIds.filter((id) => id !== item.id),
                      })
                      clearFieldError('edit-task-items')
                    }}
                    type="checkbox"
                    value={item.id}
                  />
                  <ItemChoiceLabel item={item} />
                </label>
                {item.is_active === false && (
                  <p id={inactiveNoteId}>取消勾選後無法再加回。</p>
                )}
                {existingTasks.length > 0 && (
                  <details>
                    <summary style={{ minHeight: 44 }}>
                      本計畫已有 {existingTasks.length} 筆任務
                    </summary>
                    <ul>
                      {existingTasks.map((existing) => (
                        <li key={existing.id}>
                          {taskTitle(existing) || '未命名任務'}
                          {existing.zone
                            ? ['（', existing.zone.name, '）'].join('')
                            : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )
          })}
      </fieldset>
      {fieldErrorText('edit-task-items')}
      {error && errorContext === 'items' && (
        <p ref={errorMessage} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
      {discarding && (
        <DiscardChangesBox
          message="修改內容尚未儲存；捨棄後無法復原。"
          onKeepEditing={onKeepEditing}
          onDiscard={onDiscard}
        />
      )}
      <PlanningFormActions
        onCancel={onCancel}
        submitLabel="儲存查核項目"
        loadingText="儲存中…"
        busy={busy}
        confirming={confirming || discarding}
      />
    </form>
  )
}
