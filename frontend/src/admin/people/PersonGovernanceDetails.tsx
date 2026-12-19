import { useEffect, useState } from 'react'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { canManagePeople } from '../../routes'
import { UserManagementBadges } from './UserManagementBadges'
import { Notice } from '../../ui/Notice'
import {
  ManagementApiError,
  getUserManagementRights,
  getUserParticipatingProjects,
  managementErrorMessage,
  setUserManagementRights,
  type User,
  type UserManagementRights,
} from '../api'

const grantDescriptions = [
  {
    key: 'people',
    title: '人員與公司管理',
    can: '新增、修改、停用、重新啟用、刪除一般人員；新增、修改、停用、啟用、刪除公司。',
    cannot:
      '不能查看系統管理員、重設臨時密碼、變更系統管理員身分或查看專案內容；具管理權的人需由系統管理員恢復。',
  },
  {
    key: 'all_projects',
    title: '跨專案管理',
    can: '使用「全部專案」；新增、結案、封存、恢復、移出專案；替沒有專案經理的專案指定經理。',
    cannot: '看不到照片、查核結果或報告，也不能把自己加入別人的專案。',
    // 授權判斷要到權限切換（P3，v0.7.6）才生效；目前只記錄勾選。
    note: '下一版起生效，目前只記錄。',
  },
  {
    key: 'templates',
    title: '範本管理',
    can: '新增、修改、刪除範本；審核範本建議；匯入 Excel 範本；管理報告樣板。',
    cannot: '看不到專案內容，也不會取得人員管理權。',
    note: '下一版起生效，目前只記錄。',
  },
] as const

/** 顯示 P2 全域管理權與系統管理員可讀的專案角色摘要。 */
export function PersonGovernanceDetails({
  user,
  projectsRevision = 0,
  onDirtyChange,
}: {
  user: User
  projectsRevision?: number
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { user: viewer } = useCurrentUser()
  const [rightsResult, setRightsResult] = useState<{
    userId: string
    rights?: UserManagementRights
    error?: string
  } | null>(null)
  const [projectResult, setProjectResult] = useState<{
    key: string
    items?: Awaited<ReturnType<typeof getUserParticipatingProjects>>
    error?: string
  } | null>(null)
  const [error, setError] = useState('')
  const [savedNotice, setSavedNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [projectReload, setProjectReload] = useState(0)
  const [rightsReload, setRightsReload] = useState(0)
  const [savedRightsResult, setSavedRightsResult] = useState<{
    userId: string
    rights: UserManagementRights
  } | null>(null)
  const rights =
    rightsResult?.userId === user.id ? rightsResult.rights : undefined
  const savedRights =
    savedRightsResult?.userId === user.id
      ? savedRightsResult.rights
      : undefined
  const rightsLoadError =
    rightsResult?.userId === user.id ? rightsResult.error : undefined
  const projectKey = `${user.id}:${projectReload}:${projectsRevision}`
  const projects =
    projectResult?.key === projectKey ? (projectResult.items ?? []) : []
  const projectError =
    projectResult?.key === projectKey ? projectResult.error : undefined
  const projectLoading = viewer.is_admin && projectResult?.key !== projectKey

  useEffect(() => {
    if (!viewer.is_admin) return
    let active = true
    void getUserManagementRights(user.id)
      .then((response) => {
        if (active) {
          setRightsResult({
            userId: user.id,
            rights: response.management_rights,
          })
          setSavedRightsResult({
            userId: user.id,
            rights: response.management_rights,
          })
        }
      })
      .catch((caught: unknown) => {
        if (active)
          setRightsResult({
            userId: user.id,
            error: managementErrorMessage(caught),
          })
      })
    return () => {
      active = false
    }
  }, [rightsReload, user.id, viewer.is_admin])

  useEffect(() => {
    if (!viewer.is_admin) return
    let active = true
    void getUserParticipatingProjects(user.id)
      .then((items) => {
        if (active) setProjectResult({ key: projectKey, items })
      })
      .catch((caught: unknown) => {
        if (active)
          setProjectResult({
            key: projectKey,
            error: managementErrorMessage(caught),
          })
      })
    return () => {
      active = false
    }
  }, [user.id, viewer.is_admin, projectKey])

  async function saveRights() {
    if (!rights || !viewer.is_admin || viewer.id === user.id) return
    setBusy(true)
    setError('')
    try {
      const updated = await setUserManagementRights(user.id, rights)
      setRightsResult({ userId: user.id, rights: updated.management_rights })
      setSavedRightsResult({
        userId: user.id,
        rights: updated.management_rights,
      })
      setSavedNotice('管理權已儲存。')
      onDirtyChange?.(false)
    } catch (caught) {
      setSavedNotice('')
      setError(
        caught instanceof ManagementApiError && caught.status === 403
          ? '只有系統管理員可以授予或收回管理權。'
          : managementErrorMessage(caught),
      )
    } finally {
      setBusy(false)
    }
  }

  function reloadRights() {
    setRightsResult({ userId: user.id })
    setRightsReload((value) => value + 1)
  }

  return (
    <>
      <section
        aria-labelledby="management-rights-heading"
        className="person-detail-card person-governance-section"
      >
        <h2 id="management-rights-heading">管理權</h2>
        <p>
          管理權只允許執行特定管理工作，不會授予專案照片、查核結果或報告的讀取權。
        </p>
        {user.is_admin ? (
          <p>
            系統管理員擁有所有管理權，只有系統管理員可以管理其他人的管理權。
          </p>
        ) : !viewer.is_admin && canManagePeople(viewer) ? (
          <UserManagementBadges
            isAdmin={false}
            rights={user.management_rights}
          />
        ) : !viewer.is_admin ? (
          <p>只有系統管理員可以授予或收回管理權。</p>
        ) : viewer.id === user.id ? (
          <p>你不能授予或收回自己的管理權。</p>
        ) : rights ? (
          <fieldset
            className="person-governance-grants"
            disabled={busy || viewer.id === user.id}
          >
            <legend>全域管理權</legend>
            {grantDescriptions.map((grant) => (
              <label key={grant.key}>
                <input
                  checked={rights[grant.key]}
                  onChange={(event) => {
                    const value = event.target.checked
                    const updatedRights = {
                      ...rights,
                      [grant.key]: value,
                    }
                    onDirtyChange?.(
                      Boolean(
                        savedRights &&
                        (updatedRights.people !== savedRights.people ||
                          updatedRights.all_projects !==
                            savedRights.all_projects ||
                          updatedRights.templates !== savedRights.templates),
                      ),
                    )
                    setError('')
                    setSavedNotice('')
                    setRightsResult((current) =>
                      current?.userId === user.id && current.rights
                        ? {
                            ...current,
                            rights: updatedRights,
                          }
                        : current,
                    )
                  }}
                  type="checkbox"
                />
                <div className="person-governance-grant-copy">
                  <strong>{grant.title}</strong>
                  <span>能做：{grant.can}</span>
                  <span>不能做：{grant.cannot}</span>
                  {'note' in grant && <span>{grant.note}</span>}
                </div>
              </label>
            ))}
            {viewer.is_admin && viewer.id !== user.id && (
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void saveRights()}
                type="button"
              >
                儲存管理權
              </button>
            )}
          </fieldset>
        ) : !error && !rightsLoadError ? (
          <p role="status">載入管理權…</p>
        ) : null}
        {rightsLoadError && (
          <>
            <Notice variant="error">{rightsLoadError}</Notice>
            <button onClick={reloadRights} type="button">
              重新載入管理權
            </button>
          </>
        )}
        {error && <Notice variant="error">{error}</Notice>}
        {savedNotice && <Notice>{savedNotice}</Notice>}
      </section>
      {viewer.is_admin && (
        <section
          aria-labelledby="participating-projects-heading"
          className="person-detail-card person-governance-section"
        >
          <h2 id="participating-projects-heading">參與專案與角色</h2>
          {projectError ? (
            <>
              <Notice variant="error">{projectError}</Notice>
              <button
                onClick={() => setProjectReload((value) => value + 1)}
                type="button"
              >
                重新載入參與專案
              </button>
            </>
          ) : projectLoading ? (
            <p role="status">載入參與專案…</p>
          ) : projects.length ? (
            <ul>
              {projects.map((project) => (
                <li key={project.id}>
                  {project.project_code}／{project.name}：
                  {project.roles.map((role) => role.name).join('、') ||
                    '未設定角色'}
                </li>
              ))}
            </ul>
          ) : (
            <p>尚未加入專案。</p>
          )}
        </section>
      )}
    </>
  )
}
