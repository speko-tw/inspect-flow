import { FormField } from '../../../components'
import { Notice } from '../../../ui/Notice'
import {
  PROFILE_ACCESS,
  PROFILE_OPTIONS,
  type Profile,
} from './moduleProfiles'

/**
 * 新增帳號精靈第二步：以職務起手，用下拉選職務（UDS-R34：單選超過
 * 4 個改下拉），所選職務的白話說明與「可做」清單顯示在下拉下方，
 * 換選項就跟著換；還沒選時顯示提示。帳號建立後選項鎖定（locked）。
 */
export function WizardProfileStep({
  profile,
  profileError,
  locked,
  onSelect,
}: {
  profile: Profile | null
  profileError: string
  locked: boolean
  onSelect: (profile: Profile) => void
}) {
  const selected = PROFILE_OPTIONS.find((option) => option.id === profile)
  return (
    <>
      <FormField id="wizard-profile" label="選擇職務" required>
        {(control) => (
          <select
            {...control}
            aria-describedby={[
              control['aria-describedby'],
              profileError && 'wizard-profile-error',
              'wizard-profile-preview',
            ]
              .filter(Boolean)
              .join(' ')}
            aria-invalid={profileError ? true : undefined}
            aria-required="true"
            disabled={locked}
            required
            value={profile ?? ''}
            onChange={(event) => {
              const next = PROFILE_OPTIONS.find(
                (option) => option.id === event.target.value,
              )
              if (next) onSelect(next.id)
            }}
          >
            <option value="">請選擇職務</option>
            {PROFILE_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </FormField>
      {profileError && (
        <Notice variant="error" id="wizard-profile-error">
          {profileError}
        </Notice>
      )}
      <div
        aria-live="polite"
        className="wizard-profile-preview"
        id="wizard-profile-preview"
      >
        {selected ? (
          <>
            <strong>{selected.label}</strong>
            <span>{selected.summary}</span>
            <small>可做：{PROFILE_ACCESS[selected.id].can.join('、')}</small>
          </>
        ) : (
          <span>選好職務後，這裡會說明他可以做什麼。</span>
        )}
      </div>
    </>
  )
}
