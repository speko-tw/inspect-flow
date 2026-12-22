import { RequiredMark } from '../../../ui/Form'
import { blockImeEnter } from '../../../ui/submitGuard'
import type { InspectionPlan } from '../api'
import { PLAN_RENAME_BINDINGS } from './planningFields'
import { describedBy } from './planningHelpers'
import type { PlanningAct, PlanningPageClient } from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'

/**
 * 修改計畫名稱與預定查完日的表單。
 * 拆出來是因為送出邏輯（空白檢查、只在日期變動時才帶日期欄位）
 * 與這張表單的欄位緊密相關，放在一起比留在主頁更好讀。
 */
export function PlanRenameForm({
  plan,
  name,
  date,
  onNameChange,
  onDateChange,
  busy,
  client,
  act,
  feedback,
  onCancel,
  confirming = false,
}: {
  plan: InspectionPlan
  name: string
  date: string
  onNameChange: (value: string) => void
  onDateChange: (value: string) => void
  busy: boolean
  client: PlanningPageClient
  act: PlanningAct
  feedback: PlanningFeedback
  onCancel: () => void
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
    rejectBlank,
  } = feedback
  return (
    <form
      onKeyDown={blockImeEnter}
      data-error-context="plan-rename"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (confirming) return
        if (rejectBlank('plan-rename', !name.trim())) {
          return
        }
        void act(
          () =>
            client.updatePlan(plan.id, {
              name,
              ...(date !== (plan.planned_completion_date ?? '')
                ? {
                    planned_completion_date: date || null,
                  }
                : {}),
            }),
          { area: 'plan-detail', text: '已更新計畫資料。' },
          'plan-rename',
          PLAN_RENAME_BINDINGS,
        )
      }}
    >
      <label>
        <span className="required-label">
          計畫名稱 <RequiredMark />
        </span>
        <input
          aria-describedby={describedBy(
            'updated-plan-name-hint',
            hasFieldError('plan-rename') && fieldErrorId('plan-rename'),
          )}
          aria-invalid={hasFieldError('plan-rename')}
          maxLength={128}
          onChange={(event) => {
            onNameChange(event.target.value)
            clearFieldError('plan-rename')
          }}
          data-field="plan-rename"
          aria-required="true"
          required
          value={name}
        />
      </label>
      <span className="field-hint" id="updated-plan-name-hint">
        必填，最多 128 字。
      </span>
      {fieldErrorText('plan-rename')}
      <label>
        預定查完日（選填）
        <input
          type="date"
          data-field="plan-date-update"
          value={date}
          aria-invalid={hasFieldError('plan-date-update')}
          aria-describedby={describedBy(
            'updated-plan-date-hint',
            hasFieldError('plan-date-update') &&
              fieldErrorId('plan-date-update'),
          )}
          onChange={(event) => {
            onDateChange(event.target.value)
            clearFieldError('plan-date-update')
          }}
        />
      </label>
      <p className="field-hint" id="updated-plan-date-hint">
        清空表示未設日期；改期會留下紀錄，不會立即寄信。逾期通知只在每日彙整信寄出。
      </p>
      {fieldErrorText('plan-date-update')}
      {error && errorContext === 'plan-rename' && (
        <p
          className="field-error"
          id="updated-plan-name-error"
          ref={errorMessage}
          role="alert"
          tabIndex={-1}
        >
          {error}
        </p>
      )}
      <PlanningFormActions
        onCancel={onCancel}
        submitLabel="儲存計畫資料"
        loadingText="儲存中…"
        busy={busy}
        confirming={confirming}
      />
    </form>
  )
}
