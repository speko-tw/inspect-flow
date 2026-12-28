import { BottomBar } from '../../components'
import { BackLink } from '../../layout/BackLink'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { UnsavedLeaveBox } from '../../ui/navigation'

import { FormError, RequiredMark } from '../../ui/Form'

import MemberRoleFields from './MemberRoleFields'
import { RoleAssignmentSummary } from './RoleAssignmentSummary'

import { personLabel } from './api'

import type { ProjectDetailPageModel } from './ProjectDetailPageModel'

/** 成員角色編輯畫面；沿用頁面模型的權限與送出規則。 */
export function renderMemberEdit(model: ProjectDetailPageModel) {
  const {
    memberListPath,
    navigate,
    projectId,
    returnTo,
    shellProjectCode,
    isAdmin,
    projectState,
    rolesState,
    manualReloadProject,
    manualReloadRequest,
    busy,
    editing,
    setEditing,
    reasonRef,
    editManagerRef,
    leaveGuard,
    editRolesRef,
    editHeadingRef,
    submitEdit,
    cancelEdit,
    formKeyDown,
    roles,
    reload,
    alertFor,
  } = model
  if (!editing) return null
  return (
    <section
      className="project-members-page"
      aria-labelledby="project-heading"
    >
      <BackLink to={memberListPath}>返回成員清單</BackLink>
      <h2 id="project-heading" ref={editHeadingRef} tabIndex={-1}>
        修改「{personLabel(editing.member)}」的角色
      </h2>
      <UnsavedLeaveBox guard={leaveGuard} />
      <form
        className="member-edit-view"
        noValidate
        onKeyDown={formKeyDown(cancelEdit)}
        onSubmit={submitEdit}
      >
        {rolesState.status === 'failed' ? (
          <div className="member-load-error">
            <Notice
              variant="error"
              autoReveal={manualReloadProject === projectId}
              requestKey={manualReloadRequest}
              id="member-roles-load-error"
            >
              無法載入角色：{rolesState.message}
            </Notice>
            <button className="btn" onClick={() => reload(true)} type="button">
              重新載入
            </button>
          </div>
        ) : (
          <MemberRoleFields
            error={editing.error}
            firstRef={editRolesRef}
            onChange={(next) =>
              setEditing((current) =>
                current
                  ? {
                      ...current,
                      roleId: next,
                      error: '',
                      confirmManager: false,
                      confirmManagerError: '',
                    }
                  : current,
              )
            }
            roles={roles}
            selected={editing.roleId}
          />
        )}
        <RoleAssignmentSummary
          mode="change"
          projectName={
            projectState.status === 'ready'
              ? projectState.data.project_code
              : (shellProjectCode ?? '')
          }
          role={roles.find((role) => role.id === editing.roleId)}
        />
        {roles.find((role) => role.id === editing.roleId)?.role_key ===
          'manager' && (
          <label className="member-manager-confirm">
            <input
              aria-describedby={
                editing.confirmManagerError ? 'edit-manager-error' : undefined
              }
              aria-invalid={editing.confirmManagerError ? true : undefined}
              checked={editing.confirmManager}
              ref={editManagerRef}
              onChange={(event) =>
                setEditing({
                  ...editing,
                  confirmManager: event.target.checked,
                  confirmManagerError: '',
                })
              }
              type="checkbox"
            />
            我確認要指派專案經理角色。
          </label>
        )}
        <FormError id="edit-manager-error">
          {editing.confirmManagerError}
        </FormError>
        {isAdmin &&
          editing.member.role_id === 'manager' &&
          editing.roleId !== 'manager' && (
            <div>
              <label htmlFor="member-demote-reason">
                降級原因
                <RequiredMark />
              </label>
              <input
                aria-describedby={
                  editing.reasonError
                    ? 'member-demote-reason-error'
                    : undefined
                }
                aria-invalid={editing.reasonError ? true : undefined}
                id="member-demote-reason"
                maxLength={500}
                onChange={(event) =>
                  setEditing((current) =>
                    current
                      ? {
                          ...current,
                          reason: event.target.value,
                          reasonError: '',
                        }
                      : current,
                  )
                }
                ref={reasonRef}
                required
                value={editing.reason}
              />
              <p className="field-hint">
                降級專案經理會寫入稽核紀錄；專案仍須保有另一位經理。
              </p>
              {editing.reasonError && (
                <p className="field-error" id="member-demote-reason-error">
                  {editing.reasonError}
                </p>
              )}
            </div>
          )}
        <p className="field-hint">儲存後馬上生效。</p>
        {alertFor('edit')}
        {editing.confirmDiscard ? (
          <ConfirmBox
            cancelLabel="繼續編輯"
            confirmLabel="捨棄變更"
            label="捨棄確認"
            onCancel={() =>
              setEditing((current) =>
                current ? { ...current, confirmDiscard: false } : current,
              )
            }
            onConfirm={() =>
              leaveGuard.allowNavigation(() => {
                setEditing(null)
                navigate(returnTo)
              })
            }
            variant="danger"
          >
            <p>角色還沒儲存，要捨棄這次的修改嗎？</p>
          </ConfirmBox>
        ) : (
          <BottomBar aria-label="成員表單操作" desktopSticky>
            <button
              className="btn"
              disabled={busy}
              onClick={cancelEdit}
              type="button"
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              aria-label="儲存角色"
              aria-busy={busy}
              aria-describedby={
                rolesState.status !== 'ready'
                  ? 'member-roles-load-error'
                  : undefined
              }
              disabled={busy || rolesState.status !== 'ready'}
              type="submit"
            >
              {busy ? '正在儲存角色…' : '儲存角色'}
            </button>
          </BottomBar>
        )}
      </form>
    </section>
  )
}
