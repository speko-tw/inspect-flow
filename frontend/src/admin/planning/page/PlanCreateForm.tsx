import type { FormEvent } from 'react'
import { RequiredMark } from '../../../ui/Form'
import { blockImeEnter } from '../../../ui/submitGuard'
import { describedBy } from './planningHelpers'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'
import { UnsavedLeaveBox } from '../../../ui/navigation'
import type { UnsavedNavigationGuard } from '../../../ui/navigation'

/**
 * 新增查核計畫表單（名稱必填、預定查完日選填）。
 * 拆出來是因為它只需要兩個欄位值與共用的回饋控制；送出流程需要
 * 導頁與離頁防護，所以交給主頁的 `onSubmit` 處理。
 */
export function PlanCreateForm({
  planName,
  planDate,
  onPlanNameChange,
  onPlanDateChange,
  busy,
  feedback,
  onSubmit,
  onCancel,
  confirming = false,
  leaveGuard,
}: {
  planName: string
  planDate: string
  onPlanNameChange: (value: string) => void
  onPlanDateChange: (value: string) => void
  busy: boolean
  feedback: PlanningFeedback
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onCancel: () => void
  confirming?: boolean
  leaveGuard: UnsavedNavigationGuard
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
    <form
      onKeyDown={blockImeEnter}
      data-error-context="plan-create"
      noValidate
      onSubmit={(event) => {
        if (confirming) {
          event.preventDefault()
          return
        }
        onSubmit(event)
      }}
    >
      <label>
        <span className="required-label">
          計畫名稱 <RequiredMark />
        </span>
        <input
          aria-describedby={describedBy(
            'plan-name-hint',
            hasFieldError('plan-name') && fieldErrorId('plan-name'),
          )}
          aria-invalid={hasFieldError('plan-name')}
          maxLength={128}
          onChange={(event) => {
            onPlanNameChange(event.target.value)
            clearFieldError('plan-name')
          }}
          data-field="plan-name"
          aria-required="true"
          required
          value={planName}
        />
      </label>
      <span className="field-hint" id="plan-name-hint">
        必填，最多 128 字。
      </span>
      {fieldErrorText('plan-name')}
      <label>
        預定查完日（選填）
        <input
          type="date"
          data-field="plan-date"
          value={planDate}
          aria-invalid={hasFieldError('plan-date')}
          aria-describedby={describedBy(
            'plan-date-hint',
            hasFieldError('plan-date') && fieldErrorId('plan-date'),
          )}
          onChange={(event) => {
            onPlanDateChange(event.target.value)
            clearFieldError('plan-date')
          }}
        />
      </label>
      <p className="field-hint" id="plan-date-hint">
        留空表示未設日期，不會被視為逾期。逾期通知只在每日彙整信寄出，
        不會因建立計畫立即寄信。
      </p>
      {fieldErrorText('plan-date')}
      {error && errorContext === 'plan-create' && (
        <p
          className="field-error"
          id="plan-name-error"
          ref={errorMessage}
          role="alert"
          tabIndex={-1}
        >
          {error}
        </p>
      )}
      <UnsavedLeaveBox guard={leaveGuard} />
      <PlanningFormActions
        onCancel={onCancel}
        submitLabel="新增查核計畫"
        loadingText="新增中…"
        busy={busy}
        confirming={confirming}
      />
    </form>
  )
}
