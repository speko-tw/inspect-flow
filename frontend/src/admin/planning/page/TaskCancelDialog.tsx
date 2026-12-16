import type { Ref } from 'react'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import { RequiredMark } from '../../../ui/Form'
import type { InspectionTask } from '../api'
import { TASK_CANCEL_BINDINGS } from './planningFields'
import { describedBy } from './planningHelpers'
import type { PlanningAct, PlanningPageClient } from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'

/**
 * 取消任務的對話框：必填取消原因，送出後任務會保留、之後可恢復。
 * 拆出來是因為它是獨立的 modal，有自己的焦點標題與錯誤落點
 * （`dialog` 區域），與頁面上的表單互不干擾。
 *
 * @param headingRef 對話框標題的 ref，開啟時主頁把焦點放在這裡。
 * @param onClose 關閉對話框並清掉已輸入的原因。
 */
export function TaskCancelDialog({
  task,
  reason,
  onReasonChange,
  busy,
  client,
  act,
  feedback,
  headingRef,
  onClose,
}: {
  task: InspectionTask
  reason: string
  onReasonChange: (value: string) => void
  busy: boolean
  client: PlanningPageClient
  act: PlanningAct
  feedback: PlanningFeedback
  headingRef: Ref<HTMLHeadingElement>
  onClose: () => void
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
  return (
    <ConfirmBox
      asForm
      busy={busy}
      confirmDisabled={!reason.trim()}
      confirmLabel="取消任務"
      headingRef={headingRef}
      initialFocus="none"
      modal
      onCancel={onClose}
      onConfirm={() =>
        act(
          () => client.cancelTask(task.id, reason),
          { area: 'tasks', text: '已取消任務，之後可以恢復。' },
          'dialog',
          TASK_CANCEL_BINDINGS,
        )
      }
      role="dialog"
      title={`取消任務「${task.name}」`}
      variant="danger"
    >
      <p>
        將取消「{task.name}
        」；任務資料會保留，之後可以恢復到取消前狀態。
      </p>
      {error && errorContext === 'dialog' && (
        <p ref={errorMessage} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
      <label>
        <span className="required-label">
          取消原因 <RequiredMark />
        </span>
        <textarea
          aria-describedby={describedBy(
            'cancel-reason-hint',
            hasFieldError('cancel-reason') && fieldErrorId('cancel-reason'),
          )}
          aria-invalid={hasFieldError('cancel-reason')}
          onChange={(event) => {
            onReasonChange(event.target.value)
            clearFieldError('cancel-reason')
          }}
          data-field="cancel-reason"
          required
          value={reason}
        />
      </label>
      {fieldErrorText('cancel-reason')}
      <span className="field-hint" id="cancel-reason-hint">
        必填，寫下取消這個任務的原因。
      </span>
    </ConfirmBox>
  )
}
