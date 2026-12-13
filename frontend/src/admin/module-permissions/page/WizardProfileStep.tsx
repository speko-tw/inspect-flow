import { Notice } from '../../../ui/Notice'
import {
  PROFILE_ACCESS,
  PROFILE_OPTIONS,
  type Profile,
} from './moduleProfiles'

/**
 * 新增帳號精靈第二步：以職務起手，每個選項附白話說明與「可做」清單。
 * 帳號建立後選項鎖定（locked）。
 *
 * 職務有 5 個且各帶說明，超過 UDS-R34 單選按鈕組的 4 個上限；
 * 但改成下拉會看不到「可做」預覽，所以維持單選清單，
 * 選中以 ✓、2px 主色框與粗體表示（樣式在 ModulePermissionsPage.css）。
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
      className="wizard-profile-group"
    >
      <legend>選擇職務</legend>
      {profileError && (
        <Notice variant="error" id="wizard-profile-error">
          {profileError}
        </Notice>
      )}
      {PROFILE_OPTIONS.map((option) => (
        <label className="wizard-profile-option" key={option.id}>
          <input
            checked={profile === option.id}
            disabled={locked}
            name="profile"
            type="radio"
            onChange={() => onSelect(option.id)}
          />
          <span className="wizard-profile-text">
            <strong>{option.label}</strong>
            <span>{option.summary}</span>
            <small>可做：{PROFILE_ACCESS[option.id].can.join('、')}</small>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
