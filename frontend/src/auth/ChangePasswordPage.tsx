// 變更密碼頁（AUT-R38）：目前密碼、新密碼、再輸入一次新密碼三個
// 欄位。兩次新密碼不同時不送出 API，只顯示不一致的訊息；送出後依
// AUT-R34 的錯誤碼分別顯示不同訊息。前端不自行檢查新密碼長度——
// 長度規則（AUT-R04）由後端的 `auth.password_invalid` 錯誤碼回
// 報，前端只負責顯示對應訊息；訊息裡的上下限數字集中成常數
// （見下方 `PASSWORD_MIN_LENGTH`、`PASSWORD_MAX_LENGTH`），
// 不在別處另外硬寫規則，避免兩處各自維護、互相不同步。
//
// 成功後導回原路徑並帶「密碼已變更。」提示（`RequireAuth` 導向這裡時放進
// `location.state.from`；沒有時導向 `/`，由 `HomeRedirect` 依身分
// 決定去管理頁或現場頁，並把提示轉給落點頁）；不必在這裡重新查詢目
// 前使用者——導回的路由用不同的 `RequireAuth` key（見 `App.tsx`），
// 會重新掛載並自行查詢，讀到的 `must_change_password` 自然是最新
// 的。
//
// 頁面也放了 `LogoutButton`：臨時密碼帳號被導到本頁後，若不想現
// 在改密碼，仍可登出（AUT-R30、AUT-R33 允許登出）。

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { useLocation, useNavigate } from 'react-router'

import { BackLink } from '../layout/BackLink'
import { ApiError, changePassword } from './api'
import AuthLayout from './AuthLayout'
import { SettingsSuggestionsSection } from '../admin/templates/suggestions'
import { SettingsFields, SettingsSection } from './SettingsSection'
import './SettingsPage.css'
import AppearanceSettings from './AppearanceSettings'
import AccountEmailSection from './AccountEmailSection'
import MailPasswordChange from './MailPasswordChange'
import MailTestSection from './MailTestSection'
import OverdueMailSettings from './OverdueMailSettings'
import { PersonalContactsSettings } from './PersonalContactsSettings'
import { PAGE_TITLES } from '../layout/navigationLabels'
import { ROUTES } from '../routes'
import { UnsavedLeaveBox } from '../ui/navigation'
import * as navigationGuard from '../ui/navigation'
import { useDeploymentProfile } from '../deployment/useDeploymentProfile'
import { landingLabel, landingPath } from './landing'
import LogoutButton from './LogoutButton'
import { isSafeRedirectPath } from './safeRedirect'
import { useCurrentUser } from './useCurrentUser'
import {
  BottomBar,
  FormErrorSummary,
  FormField,
  FormGroup,
} from '../components'
import { HttpTimeoutError, outageErrorMessage } from '../http'
import { Notice } from '../ui/Notice'
import { Form, FormError, FormSubmitButton } from '../ui/Form'

// AUT-R04：新密碼長度必須介於 8～128 個字元（含兩端），以 Unicode
// code point 計算；集中成常數只為了組出下面的錯誤訊息，前端不會
// 拿這兩個數字自行檢查長度。
const PASSWORD_MIN_LENGTH = 8
const PASSWORD_MAX_LENGTH = 128

const PASSWORD_RULE_TEXT =
  `新密碼長度為 ${PASSWORD_MIN_LENGTH}～${PASSWORD_MAX_LENGTH} 個字元，` +
  '不限大小寫、數字或符號，請使用不同於目前密碼的密碼。'
const MISMATCH_MESSAGE = '新密碼與確認密碼不一致。請重新輸入新密碼。'
const CURRENT_PASSWORD_INCORRECT_MESSAGE =
  '目前密碼錯誤。請確認目前密碼後再試一次。'
const PASSWORD_INVALID_MESSAGE =
  `新密碼長度不符合規定。請設定 ${PASSWORD_MIN_LENGTH}～` +
  `${PASSWORD_MAX_LENGTH} 個字元後再試一次。`
const PASSWORD_UNCHANGED_MESSAGE = '新密碼與目前密碼相同。請改用不同的新密碼。'
const PERMISSION_DENIED_MESSAGE = '此帳號沒有變更密碼的權限。請洽系統管理員。'
const GENERIC_ERROR_MESSAGE = '變更密碼失敗。請稍後再試，或聯絡系統管理員。'
// 成功後帶到落點頁的提示（router state `notice`；工作台與管理頁
// 都會顯示）。
const SUCCESS_NOTICE = '密碼已變更。'

const ERROR_MESSAGES_BY_CODE: Record<string, string> = {
  'auth.current_password_incorrect': CURRENT_PASSWORD_INCORRECT_MESSAGE,
  'auth.password_invalid': PASSWORD_INVALID_MESSAGE,
  'auth.password_unchanged': PASSWORD_UNCHANGED_MESSAGE,
  'auth.mail_confirmation_required':
    '此環境改用 Email 確認變更密碼。請重新整理頁面，依畫面步驟寄出確認連結。',
  'permission.denied': PERMISSION_DENIED_MESSAGE,
}

interface RedirectState {
  from?: unknown
  /** 郵件確認頁完成後帶回來的提示。 */
  notice?: unknown
}

export default function ChangePasswordPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useCurrentUser()
  const target = landingPath(user)
  const hasFeatureAccess = target !== ROUTES.welcome.path
  // AUT-R34、AUT-R59：郵件啟用（dry-run／on）時，一般帳號改密碼要先寄
  // 信確認；臨時密碼、off、內建 admin 仍用現密碼加新密碼的直接模式。
  // 旗標載入中或失敗一律視同 off，不擋住直接模式的退路。
  const { state: profileState } = useDeploymentProfile()
  const mailEnabled =
    profileState.status === 'ready' &&
    profileState.profile.auth.password_reset_enabled
  const simulated =
    profileState.status === 'ready' && profileState.profile.auth.mail_simulated
  const ordinaryAccount = !user.is_system && user.email !== null
  const [showPassword, setShowPassword] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const forced = user.must_change_password && !success
  const currentLabel = forced ? '臨時密碼' : '目前密碼'
  const currentIncorrect = forced
    ? '臨時密碼錯誤。請確認臨時密碼後再試一次。'
    : CURRENT_PASSWORD_INCORRECT_MESSAGE
  const [errorField, setErrorField] = useState<
    'current' | 'new' | 'confirmation' | 'form' | null
  >(null)
  const [errorAttempt, setErrorAttempt] = useState(0)
  const [serverError, setServerError] = useState(false)
  const focusSettingsAfterForcedSuccess = useRef(false)
  const [contactsDirty, setContactsDirty] = useState(false)
  const [emailDirty, setEmailDirty] = useState(false)
  const [mailPasswordDirty, setMailPasswordDirty] = useState(false)
  const reportEmailDirty = useCallback(
    (dirty: boolean) => setEmailDirty(dirty),
    [],
  )
  const reportMailPasswordDirty = useCallback(
    (dirty: boolean) => setMailPasswordDirty(dirty),
    [],
  )
  const reportContactsDirty = useCallback(
    (dirty: boolean) => setContactsDirty(dirty),
    [],
  )
  const leaveGuard = navigationGuard.useUnsavedNavigationGuard(
    Boolean(
      currentPassword ||
      newPassword ||
      confirmPassword ||
      contactsDirty ||
      emailDirty ||
      mailPasswordDirty,
    ),
  )

  useEffect(() => {
    if (!success || !focusSettingsAfterForcedSuccess.current) return
    document.getElementById('personal-settings-heading')?.focus()
    focusSettingsAfterForcedSuccess.current = false
  }, [success])

  useEffect(() => {
    if (!errorAttempt || !errorField || errorField === 'form') return
    const fieldIds = {
      current: 'change-password-current',
      new: 'change-password-new',
      confirmation: 'change-password-confirm',
    }
    document.getElementById(fieldIds[errorField])?.focus()
  }, [errorAttempt, errorField])

  /** UDS-R32：僅清除通過原驗證的當欄錯誤，後端結果留待再次送出。 */
  function revalidate(
    field: 'current' | 'new' | 'confirmation',
    value: string,
  ) {
    if (errorField !== field) return
    if (serverError) {
      setError((message) =>
        message?.includes('待驗證') ? message : `${message}（待驗證）`,
      )
      return
    }
    const valid =
      value !== '' && (field !== 'confirmation' || value === newPassword)
    if (valid) {
      setError(null)
      setErrorField(null)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (uncertain) return
    setError(null)
    setSuccess(null)
    setServerError(false)
    setErrorField(null)

    if (currentPassword === '') {
      setError(`${currentLabel}尚未填寫。請輸入${currentLabel}。`)
      setErrorField('current')
      setErrorAttempt((attempt) => attempt + 1)
      return
    }
    if (newPassword === '') {
      setError('新密碼尚未填寫。請輸入要設定的新密碼。')
      setErrorField('new')
      setErrorAttempt((attempt) => attempt + 1)
      return
    }
    if (confirmPassword === '') {
      setError('尚未確認新密碼。請再次輸入新密碼。')
      setErrorField('confirmation')
      setErrorAttempt((attempt) => attempt + 1)
      return
    }

    if (newPassword !== confirmPassword) {
      setError(MISMATCH_MESSAGE)
      setErrorField('confirmation')
      setErrorAttempt((attempt) => attempt + 1)
      return
    }

    try {
      await changePassword(currentPassword, newPassword)

      if (!hasFeatureAccess) {
        focusSettingsAfterForcedSuccess.current = forced
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        setShowPassword(false)
        setSuccess(SUCCESS_NOTICE)
        return
      }

      const state = location.state as RedirectState | null
      const from = state?.from
      leaveGuard.allowNavigation(() =>
        navigate(isSafeRedirectPath(from) ? from : '/', {
          replace: true,
          state: { notice: SUCCESS_NOTICE },
        }),
      )
    } catch (caught) {
      if (caught instanceof HttpTimeoutError) {
        setUncertain(true)
        setError(
          '還不確定密碼是否已變更，請勿再次送出。請用新分頁確認登入狀態，或聯絡系統管理員核對。',
        )
        setErrorField('form')
        return
      }
      setServerError(true)
      const code = caught instanceof ApiError ? caught.code : undefined
      // UDS-R40：代理維護（未儲存）或上游中斷（可能未完成）。
      const outage = outageErrorMessage(caught)
      setError(
        outage ??
          (code === 'auth.current_password_incorrect'
            ? currentIncorrect
            : code === 'auth.password_unchanged' && forced
              ? '新密碼與臨時密碼相同。請改用不同的新密碼。'
              : code !== undefined
                ? ERROR_MESSAGES_BY_CODE[code]
                : undefined) ??
          GENERIC_ERROR_MESSAGE,
      )
      if (code === 'auth.current_password_incorrect') {
        setErrorField('current')
      } else if (
        code === 'auth.password_invalid' ||
        code === 'auth.password_unchanged'
      ) {
        setErrorField('new')
      } else {
        setErrorField('form')
      }
      setErrorAttempt((attempt) => attempt + 1)
    }
  }

  const DirectPasswordFields = forced ? FormGroup : SettingsFields

  const directPasswordForm = (
    <Form
      onSubmit={handleSubmit}
      noValidate
      unexpectedErrorMessage={GENERIC_ERROR_MESSAGE}
    >
      <FormErrorSummary
        focusRequest={0}
        errors={
          error && errorField && errorField !== 'form'
            ? [
                {
                  fieldId:
                    errorField === 'current'
                      ? 'change-password-current'
                      : errorField === 'new'
                        ? 'change-password-new'
                        : 'change-password-confirm',
                  fieldLabel:
                    errorField === 'current'
                      ? currentLabel
                      : errorField === 'new'
                        ? '新密碼'
                        : '再輸入一次新密碼',
                  message: error,
                },
              ]
            : []
        }
      />
      <DirectPasswordFields
        title={forced ? '密碼資料' : '設定新密碼'}
        description={
          forced
            ? '請輸入臨時密碼，再設定自己的新密碼，完成後才能繼續使用。'
            : '請依序輸入目前與新密碼。'
        }
      >
        <FormField
          label={currentLabel}
          id="change-password-current"
          required
          error={errorField === 'current' ? (error ?? undefined) : undefined}
        >
          {(control) => (
            <input
              {...control}
              name="current-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              aria-required="true"
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value)
                revalidate('current', event.target.value)
              }}
            />
          )}
        </FormField>
        <FormField
          label="新密碼"
          id="change-password-new"
          required
          description={
            forced
              ? PASSWORD_RULE_TEXT.replace('目前密碼', '臨時密碼')
              : PASSWORD_RULE_TEXT
          }
          error={errorField === 'new' ? (error ?? undefined) : undefined}
        >
          {(control) => (
            <input
              {...control}
              name="new-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              aria-required="true"
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value)
                revalidate('new', event.target.value)
              }}
            />
          )}
        </FormField>
        <FormField
          label="再輸入一次新密碼"
          id="change-password-confirm"
          required
          error={
            errorField === 'confirmation' ? (error ?? undefined) : undefined
          }
        >
          {(control) => (
            <input
              {...control}
              name="confirm-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              aria-required="true"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value)
                revalidate('confirmation', event.target.value)
              }}
            />
          )}
        </FormField>
        <label className="settings-show-password">
          <input
            type="checkbox"
            checked={showPassword}
            onChange={(event) => setShowPassword(event.target.checked)}
          />
          顯示密碼
        </label>
      </DirectPasswordFields>
      {errorField === 'form' && error !== null ? (
        uncertain ? (
          <Notice variant="warning">{error}</Notice>
        ) : (
          <FormError focusRequest={errorAttempt} tabIndex={-1}>
            {error}
          </FormError>
        )
      ) : null}
      {success && !forced && <Notice>{success}</Notice>}
      {forced ? (
        <BottomBar desktopSticky>
          <FormSubmitButton className="btn-primary" disabled={uncertain}>
            變更密碼
          </FormSubmitButton>
        </BottomBar>
      ) : (
        <div className="personal-settings-direct-actions">
          <FormSubmitButton className="btn-primary" disabled={uncertain}>
            變更密碼
          </FormSubmitButton>
        </div>
      )}
    </Form>
  )

  const routeNotice =
    typeof (location.state as RedirectState | null)?.notice === 'string' ? (
      <Notice>{(location.state as RedirectState).notice as string}</Notice>
    ) : null

  const noAccessNotice = !hasFeatureAccess ? (
    <p className="notice-info settings-no-access" role="status">
      {/* 分成兩段語意完整的文字，讓窄螢幕優先在逗號處換行。 */}
      <span>你的帳號尚未開通任何功能，</span>
      <span>請洽系統管理員開通。</span>
    </p>
  ) : null

  if (forced) {
    return (
      <AuthLayout title="請先設定新密碼">
        {noAccessNotice}
        {routeNotice}
        {directPasswordForm}
        <UnsavedLeaveBox guard={leaveGuard} />
        <div className="settings-logout">
          <LogoutButton />
        </div>
      </AuthLayout>
    )
  }

  return (
    <section className="personal-settings-page">
      <div className="personal-settings-page__container">
        <header className="personal-settings-page__header">
          <BackLink to={target}>返回{landingLabel(target)}</BackLink>
          <h1 id="personal-settings-heading" tabIndex={-1}>
            {PAGE_TITLES.personalSettings}
          </h1>
          {hasFeatureAccess ? (
            <p className="personal-settings-page__lead">
              調整外觀、更新聯絡方式或變更密碼。
            </p>
          ) : null}
        </header>
        {noAccessNotice}
        {routeNotice}
        <div className="personal-settings-grid">
          <div className="personal-settings-column">
            {mailEnabled && ordinaryAccount ? (
              <SettingsSection>
                <div className="personal-settings-field-limit">
                  <AccountEmailSection
                    simulated={simulated}
                    onDirtyChange={reportEmailDirty}
                  />
                </div>
              </SettingsSection>
            ) : null}
            <SettingsSection>
              <h2 className="personal-settings-section-title">密碼</h2>
              <div className="personal-settings-field-limit">
                {profileState.status === 'loading' ? (
                  <p>載入中…</p>
                ) : mailEnabled && ordinaryAccount ? (
                  <MailPasswordChange
                    simulated={simulated}
                    onDirtyChange={reportMailPasswordDirty}
                  />
                ) : (
                  directPasswordForm
                )}
              </div>
            </SettingsSection>
            <SettingsSection>
              <PersonalContactsSettings onDirtyChange={reportContactsDirty} />
            </SettingsSection>
          </div>
          <aside aria-label="偏好設定" className="personal-settings-column">
            <SettingsSection>
              <h2 className="personal-settings-section-title">外觀</h2>
              <AppearanceSettings includeSuggestions={false} />
            </SettingsSection>
            <SettingsSection>
              <SettingsSuggestionsSection />
            </SettingsSection>
            <SettingsSection>
              <h2 className="personal-settings-section-title">逾期通知信</h2>
              <OverdueMailSettings />
            </SettingsSection>
            {user.is_admin ? (
              <SettingsSection>
                <h2 className="personal-settings-section-title">郵件測試</h2>
                <MailTestSection />
              </SettingsSection>
            ) : null}
          </aside>
        </div>
        <UnsavedLeaveBox guard={leaveGuard} />
        <div className="settings-logout">
          <LogoutButton />
        </div>
      </div>
    </section>
  )
}
