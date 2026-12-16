import { RequiredMark } from '../../../ui/Form'
import { blockImeEnter } from '../../../ui/submitGuard'
import {
  TASK_RENAME_BINDINGS,
  TASK_RENAME_CODE_FIELDS,
} from './planningFields'
import type {
  NameDraft,
  PlanningAct,
  PlanningPageClient,
} from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'
import { DiscardChangesBox } from './DiscardChangesBox'

/**
 * 修改任務名稱表單。
 * 拆出來是因為名稱表單只有一個欄位，送出時要把後端的名稱長度錯誤
 * 對回 `task-rename` 欄位；放在一起才看得出這組對應。
 *
 * @param draft 目前編輯中的任務與名稱。
 * @param onCancel 取消；有變更時由主頁先跳出捨棄確認。
 */
export function TaskNameForm({
  draft,
  onChange,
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
  draft: NameDraft
  onChange: (draft: NameDraft) => void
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
  return (
    <form
      onKeyDown={blockImeEnter}
      data-error-context="task-rename"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (confirming || discarding) return
        if (rejectBlank('task-rename', !draft.name.trim())) {
          return
        }
        void act(
          () =>
            client.updateTaskName(task.id, {
              name: draft.name,
            }),
          {
            area: 'tasks',
            text: '已更新任務名稱。',
          },
          'task-rename',
          TASK_RENAME_BINDINGS,
          TASK_RENAME_CODE_FIELDS,
        )
      }}
    >
      <label>
        <span className="required-label">
          任務名稱 <RequiredMark />
        </span>
        <input
          autoFocus
          aria-describedby={
            hasFieldError('task-rename')
              ? fieldErrorId('task-rename')
              : undefined
          }
          aria-invalid={hasFieldError('task-rename')}
          data-field="task-rename"
          maxLength={128}
          onChange={(event) => {
            onChange({
              ...draft,
              name: event.target.value,
            })
            clearFieldError('task-rename')
          }}
          aria-required="true"
          required
          value={draft.name}
        />
      </label>
      {fieldErrorText('task-rename')}
      {discarding && (
        <DiscardChangesBox
          message="修改內容尚未儲存；捨棄後無法復原。"
          onKeepEditing={onKeepEditing}
          onDiscard={onDiscard}
        />
      )}
      <PlanningFormActions
        onCancel={onCancel}
        submitLabel="儲存名稱"
        loadingText="儲存中…"
        busy={busy}
        confirming={confirming || discarding}
      />
      {error && errorContext === 'task-rename' && (
        <p ref={errorMessage} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
    </form>
  )
}
