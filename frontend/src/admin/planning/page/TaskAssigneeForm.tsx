import type { MouseEvent } from 'react'
import { blockImeEnter } from '../../../ui/submitGuard'
import type { SuggestedAssignee } from '../api'
import {
  TASK_ASSIGNEE_BINDINGS,
  TASK_ASSIGNEE_CODE_FIELDS,
} from './planningFields'
import type {
  AssigneeDraft,
  PlanningAct,
  PlanningPageClient,
} from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'
import { DiscardChangesBox } from './DiscardChangesBox'
import { OptionButtons } from './OptionButtons'

/**
 * 修改（或第一次指定）建議指派人的表單。
 * 拆出來是因為成員名單可能讀取失敗：此時下拉停用、顯示原因並提供
 * 重試，這組降級行為只屬於這張表單與新增任務表單。
 *
 * @param members 可選的專案成員。
 * @param membersUnavailable 名單讀取失敗，下拉改為停用。
 * @param membersFailureText 名單失敗時要顯示的說明。
 * @param onRetry 重試讀取名單；主頁會在重試後把焦點還給下拉或說明。
 */
export function TaskAssigneeForm({
  draft,
  onChange,
  members,
  membersUnavailable,
  membersFailure,
  membersFailureText,
  retryingMembers,
  onRetry,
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
  draft: AssigneeDraft
  onChange: (draft: AssigneeDraft) => void
  members: SuggestedAssignee[]
  membersUnavailable: boolean
  membersFailure: 'forbidden' | 'temporary' | null
  membersFailureText: string
  retryingMembers: boolean
  onRetry: (button: HTMLButtonElement, field: string) => void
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
  } = feedback
  const task = draft.task
  return (
    <form
      onKeyDown={blockImeEnter}
      aria-labelledby="planning-heading"
      data-error-context="assignee"
      onSubmit={(event) => {
        event.preventDefault()
        if (confirming || discarding) return
        void act(
          () => client.setSuggestedAssignee(task.id, draft.assigneeId || null),
          {
            area: 'tasks',
            text: draft.task.assignee_id
              ? '已更新建議指派。'
              : '已指定建議指派人。',
          },
          'assignee',
          TASK_ASSIGNEE_BINDINGS,
          TASK_ASSIGNEE_CODE_FIELDS,
        )
      }}
    >
      {membersUnavailable || members.length + 1 > 4 ? (
        <label>
          建議指派人
          <select
            autoFocus
            aria-describedby={
              [
                hasFieldError('suggested-assignee')
                  ? fieldErrorId('suggested-assignee')
                  : '',
                membersUnavailable
                  ? 'assignee-list-unavailable-' + task.id
                  : '',
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            aria-invalid={hasFieldError('suggested-assignee')}
            onChange={(event) => {
              onChange({
                ...draft,
                assigneeId: event.target.value,
              })
              clearFieldError('suggested-assignee')
            }}
            disabled={membersUnavailable}
            data-field="suggested-assignee"
            value={draft.assigneeId}
          >
            <option value="">不指定</option>
            {membersUnavailable &&
              draft.assigneeId &&
              !members.some((member) => member.id === draft.assigneeId) && (
                <option value={draft.assigneeId}>
                  {draft.task.assignee?.name_zh ??
                    draft.task.assignee?.username ??
                    '既有指派'}
                </option>
              )}
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name_zh ?? member.username}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <OptionButtons
          name="suggested-assignee"
          label="建議指派人"
          value={draft.assigneeId}
          options={[
            { value: '', label: '不指定' },
            ...members.map((member) => ({
              value: member.id,
              label: member.name_zh ?? member.username,
            })),
          ]}
          autoFocus
          describedBy={
            hasFieldError('suggested-assignee')
              ? fieldErrorId('suggested-assignee')
              : undefined
          }
          invalid={hasFieldError('suggested-assignee')}
          onChange={(value) => {
            onChange({ ...draft, assigneeId: value })
            clearFieldError('suggested-assignee')
          }}
        />
      )}
      {membersUnavailable && (
        <p
          className="assignee-list-unavailable"
          id={'assignee-list-unavailable-' + task.id}
          tabIndex={-1}
        >
          {membersFailureText}
        </p>
      )}
      {membersFailure === 'temporary' && (
        <button
          disabled={retryingMembers}
          onClick={(event: MouseEvent<HTMLButtonElement>) =>
            onRetry(event.currentTarget, 'suggested-assignee')
          }
          type="button"
        >
          {retryingMembers ? '重新載入中…' : '重新載入'}
        </button>
      )}
      {fieldErrorText('suggested-assignee')}
      {error && errorContext === 'assignee' && (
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
        submitLabel={
          draft.task.assignee_id ? '修改建議指派' : '指定建議指派人'
        }
        loadingText="儲存中…"
        busy={busy}
        confirming={confirming || discarding}
      />
    </form>
  )
}
