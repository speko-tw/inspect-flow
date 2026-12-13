import { RequiredMark } from '../../../ui/Form'
import { blockImeEnter } from '../../../ui/submitGuard'
import type { ProjectZone } from '../api'
import {
  TASK_LOCATION_BINDINGS,
  TASK_LOCATION_CODE_FIELDS,
} from './planningFields'
import { describedBy } from './planningHelpers'
import type {
  LocationDraft,
  PlanningAct,
  PlanningPageClient,
} from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'
import { PlanningFormActions } from './PlanningFormActions'

/**
 * 修改任務地點表單（分區加補充地點）。
 * 拆出來是因為分區欄位的必填規則取決於專案有沒有分區、是否無權讀取
 * 分區，這些條件與送出時的欄位檢查要放在一起看。
 *
 * @param draft 目前編輯中的任務與地點。
 * @param zones 專案分區；空陣列代表專案沒有分區。
 * @param zonesDenied 沒有權限讀取分區時，分區欄位不顯示也不必填。
 */
export function TaskLocationForm({
  draft,
  onChange,
  zones,
  zonesDenied,
  busy,
  client,
  act,
  feedback,
  onCancel,
}: {
  draft: LocationDraft
  onChange: (draft: LocationDraft) => void
  zones: ProjectZone[]
  zonesDenied: boolean
  busy: boolean
  client: PlanningPageClient
  act: PlanningAct
  feedback: PlanningFeedback
  onCancel: () => void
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
      aria-labelledby="planning-heading"
      data-error-context="location"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (
          rejectBlank(
            'location-zone',
            zones.length > 0 && !zonesDenied && !draft.zoneId,
          )
        ) {
          return
        }
        const text = draft.locationText
        void act(
          () =>
            client.updateLocation(task.id, {
              zone_id: zones.length ? draft.zoneId || null : null,
              location_text: text.trim() || null,
            }),
          {
            area: 'tasks',
            text: '已更新任務地點。',
          },
          'location',
          TASK_LOCATION_BINDINGS,
          TASK_LOCATION_CODE_FIELDS,
        )
      }}
    >
      {zones.length > 0 && !zonesDenied && (
        <div>
          <label>
            <span className="required-label">
              分區 <RequiredMark />
            </span>
            <select
              autoFocus
              aria-describedby={describedBy(
                'location-zone-hint',
                hasFieldError('location-zone') &&
                  fieldErrorId('location-zone'),
              )}
              aria-invalid={hasFieldError('location-zone')}
              onChange={(event) => {
                onChange({
                  ...draft,
                  zoneId: event.target.value,
                })
                clearFieldError('location-zone')
              }}
              data-field="location-zone"
              aria-required="true"
              required
              value={draft.zoneId}
            >
              <option value="">請選擇分區</option>
              {zones.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.name}
                </option>
              ))}
            </select>
          </label>
          <span className="field-hint" id="location-zone-hint">
            必填，從專案分區中選一個。
          </span>
          {fieldErrorText('location-zone')}
        </div>
      )}
      <label>
        補充地點
        <input
          autoFocus={zones.length === 0 || zonesDenied}
          aria-describedby={
            hasFieldError('location-text')
              ? fieldErrorId('location-text')
              : undefined
          }
          aria-invalid={hasFieldError('location-text')}
          maxLength={256}
          onChange={(event) => {
            onChange({
              ...draft,
              locationText: event.target.value,
            })
            clearFieldError('location-text')
          }}
          data-field="location-text"
          value={draft.locationText}
        />
      </label>
      {fieldErrorText('location-text')}
      <PlanningFormActions
        onCancel={onCancel}
        submitLabel="儲存地點"
        loadingText="儲存中…"
        busy={busy}
      />
      {error && errorContext === 'location' && (
        <p ref={errorMessage} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
    </form>
  )
}
