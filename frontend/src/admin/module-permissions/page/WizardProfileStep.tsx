import { Notice } from '../../../ui/Notice'
import {
  PROFILE_ACCESS,
  PROFILE_OPTIONS,
  type Profile,
} from './moduleProfiles'

/**
 * 新增帳號精靈第二步：以職務起手，每個選項附白話說明與「可做」清單。
 * 帳號建立後選項鎖定（locked）。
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
  return (
    <fieldset
      aria-describedby={profileError ? 'wizard-profile-error' : undefined}
    >
      <legend>選擇職務</legend>
      {profileError && (
        <Notice variant="error" id="wizard-profile-error">
          {profileError}
        </Notice>
      )}
      {PROFILE_OPTIONS.map((option) => (
        <label
          key={option.id}
          style={{
            display: 'grid',
            gridTemplateColumns: 'auto minmax(0, 1fr)',
            gap: 'var(--space-2)',
            padding: 'var(--space-3)',
            border: '1px solid var(--color-border-control)',
            borderRadius: 'var(--radius-control)',
          }}
        >
          <input
            checked={profile === option.id}
            disabled={locked}
            name="profile"
            type="radio"
            onChange={() => onSelect(option.id)}
          />
          <span>
            <strong>{option.label}</strong>
            <br />
            {option.summary}
            <br />
            <small>可做：{PROFILE_ACCESS[option.id].can.join('、')}</small>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
