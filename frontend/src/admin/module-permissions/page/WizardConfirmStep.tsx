import { Button } from '../../../components'
import type { Company } from '../../api'
import type { Project } from '../../projects/api'
import type { Role } from '../../roles/api'
import TemporaryPassword from '../../TemporaryPassword'
import {
  PROFILE_ACCESS,
  PROFILE_OPTIONS,
  profileRoleLabel,
  type Profile,
} from './moduleProfiles'

/**
 * 新增帳號精靈第四步：建立（或套用）前的白話確認，列出「可以做／
 * 不能做」。帳號已建立但後續步驟失敗時（createdId 有值），改顯示
 * 進度、臨時密碼與重試按鈕，保留一次性密碼不遺失。
 */
export function WizardConfirmStep({
  profile,
  existingAccount,
  displayName,
  username,
  name,
  email,
  companies,
  companyId,
  projects,
  projectId,
  roles,
  creatorRoleId,
  createdId,
  busy,
  partial,
  temporaryPassword,
  onRetry,
}: {
  profile: Profile
  existingAccount: boolean
  /** 確認句裡的對象名稱；沒有姓名時由主頁帶入「新同仁」。 */
  displayName: string
  username: string
  name: string
  email: string
  companies: Company[]
  companyId: string
  projects: Project[]
  projectId: string
  roles: Role[]
  creatorRoleId: string
  createdId: string
  busy: boolean
  partial: string
  temporaryPassword: string
  onRetry: () => void
}) {
  const profileLabel = PROFILE_OPTIONS.find(
    (item) => item.id === profile,
  )?.label
  return (
    <div>
      <h3>{existingAccount ? '套用前確認' : '新增前確認'}</h3>
      <p>
        {displayName}
        將新增為「
        {profileLabel}
        」人員。
      </p>
      {!existingAccount && (
        <div className="wizard-confirmation">
          <p>帳號名稱：{username}</p>
          <p>姓名：{name}</p>
          <p>電子郵件：{email}</p>
          <p>
            公司：
            {companies.find((item) => item.id === companyId)?.name ||
              '未連結公司'}
          </p>
          <p>
            職務：
            {profileLabel}
          </p>
          {profile !== 'manager' && (
            <p>
              加入專案：
              {projects.find((item) => item.id === projectId)?.name ||
                '稍後再加入'}
            </p>
          )}
        </div>
      )}
      <section aria-label="可以做">
        <h4>可以做</h4>
        <ul>
          {PROFILE_ACCESS[profile].can.map((item) => (
            <li key={item}>{item}</li>
          ))}
          {projectId && profile !== 'manager' && (
            <li>
              在「
              {projects.find((item) => item.id === projectId)?.name}
              」擁有「
              {profileRoleLabel(roles, profile, creatorRoleId)}
              」角色
            </li>
          )}
        </ul>
      </section>
      <section aria-label="不能做">
        <h4>不能做</h4>
        <ul>
          {PROFILE_ACCESS[profile].cannot.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>
      {!projectId && (profile === 'field' || profile === 'external') && (
        <p role="note">加入專案前看不到任何任務。</p>
      )}
      {projectId && profile !== 'manager' && (
        <p className="field-hint">
          預設專案角色「{profileRoleLabel(roles, profile, creatorRoleId)}」。
        </p>
      )}
      {createdId && (
        <>
          {busy ? (
            <p role="status">正在完成…</p>
          ) : (
            <>
              <p role="status">
                {partial} 請確認已新增的人員資料，並完成尚未成功的步驟。
              </p>
              {temporaryPassword && (
                <>
                  <p>臨時密碼只會顯示這一次；離開後無法再查看。</p>
                  <TemporaryPassword password={temporaryPassword} />
                </>
              )}
              <Button onClick={onRetry}>重試未完成的步驟</Button>
            </>
          )}
        </>
      )}
    </div>
  )
}
