import { Link } from 'react-router'

import { EmptyState, DataTable } from '../../components'

import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'

import { RequiredMark } from '../../ui/Form'

import RoleCapabilityBadge from './RoleCapabilityBadge'

import { personLabel, type ProjectMember } from './api'
import './ProjectMembers.css'
import './ProjectCards.css'

import {
  memberAccountPath,
  memberEditPath,
  memberEditLabel,
  memberRemoveLabel,
  isDeletedMember,
} from './ProjectDetailPageHelpers'
import type { ProjectDetailPageModel } from './ProjectDetailPageModel'

/** 成員名冊與批次操作畫面；沿用頁面模型的權限與送出規則。 */
export function renderMemberList(model: ProjectDetailPageModel) {
  const {
    memberListPath,
    projectId,
    projectListReturnTo,
    currentUser,
    isAdmin,
    membersState,
    manualReloadProject,
    manualReloadRequest,
    busy,
    memberRows,
    highlightedMemberId,
    batchRoleError,
    batchRoleErrorRef,
    batchRoleNotice,
    batchRoleNoticeRef,
    selectedMemberIds,
    setSelectedMemberIds,
    batchRoleId,
    setBatchRoleId,
    batchConfirmManager,
    setBatchConfirmManager,
    removeReasonRef,
    removeReason,
    setRemoveReason,
    removeReasonError,
    setRemoveReasonError,
    removing,
    setRemoving,
    canManage,
    clearMessages,
    submitBatchRole,
    confirmRemove,
    members,
    roles,
    reload,
    alertFor,
    rolesReady,
  } = model
  return (
    <>
      <h3>成員列表</h3>
      {batchRoleNotice && (
        <p
          ref={batchRoleNoticeRef}
          className="notice-success"
          role="status"
          tabIndex={-1}
        >
          {batchRoleNotice}
        </p>
      )}
      {membersState.status === 'ready' &&
        members.length > 0 &&
        canManage &&
        selectedMemberIds.length > 0 &&
        rolesReady && (
          <section aria-label="批次角色操作" className="member-batch-roles">
            <p>已選取 {selectedMemberIds.length} 位成員。</p>
            <label>
              批次角色 <RequiredMark />
              <select
                required
                aria-required="true"
                disabled={busy}
                onChange={(event) => {
                  setBatchConfirmManager(false)
                  setBatchRoleId(event.target.value)
                }}
                value={batchRoleId}
              >
                <option value="">選擇角色</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </select>
            </label>
            {roles.find((role) => role.id === batchRoleId)?.role_key ===
              'manager' && (
              <label className="member-manager-confirm">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={batchConfirmManager}
                  onChange={(event) =>
                    setBatchConfirmManager(event.target.checked)
                  }
                />
                我確認要將選取成員指派為專案經理
              </label>
            )}
            <button
              aria-busy={busy}
              aria-describedby={!batchRoleId ? 'batch-role-help' : undefined}
              disabled={busy || !batchRoleId || selectedMemberIds.length === 0}
              onClick={() => void submitBatchRole()}
              type="button"
            >
              {busy ? '正在更新角色…' : '批次指派角色'}
            </button>
            {!batchRoleId && (
              <p className="field-hint" id="batch-role-help">
                請先選擇要指派的角色。
              </p>
            )}
            {batchRoleError && (
              <p ref={batchRoleErrorRef} role="alert" tabIndex={-1}>
                {batchRoleError}
              </p>
            )}
          </section>
        )}
      {membersState.status === 'failed' ? (
        <div className="member-load-error">
          <Notice
            variant="error"
            autoReveal={manualReloadProject === projectId}
            requestKey={manualReloadRequest}
          >
            無法載入成員列表：{membersState.message}
          </Notice>
          <button onClick={() => reload(true)} type="button">
            重新載入
          </button>
        </div>
      ) : members.length === 0 ? (
        <EmptyState
          kind="empty"
          subject="成員"
          description="使用上方「加入成員」加入第一位成員。"
        />
      ) : (
        <DataTable
          className="project-member-table"
          label="專案成員"
          rows={members}
          rowKey={(member) => member.id}
          rowClassName={(member) =>
            member.is_effectively_active
              ? 'member-row'
              : 'member-row member-card-inactive'
          }
          rowRef={(member, element) => {
            if (element) memberRows.current.set(member.user_id, element)
            else memberRows.current.delete(member.user_id)
          }}
          rowStyle={(member) =>
            highlightedMemberId === member.user_id
              ? { backgroundColor: 'var(--success-bg)' }
              : undefined
          }
          columns={[
            {
              key: 'member',
              label: '成員',
              render: (member) => (
                <div className="member-card-main">
                  {isDeletedMember(member) ? (
                    <span>已刪除人員</span>
                  ) : (
                    <>
                      {canManage && (
                        <label className="member-batch-select">
                          <input
                            aria-label={`選取 ${personLabel(member)}，加入批次角色操作`}
                            checked={selectedMemberIds.includes(
                              member.user_id,
                            )}
                            disabled={
                              busy ||
                              !member.is_active ||
                              (!isAdmin && member.role_id === 'manager') ||
                              member.user_id === currentUser.id
                            }
                            aria-describedby={
                              !member.is_active
                                ? `inactive-member-${member.id}`
                                : undefined
                            }
                            onChange={(event) => {
                              // UDS-R33：對象一變就撤銷舊確認，避免沿用危險操作。
                              setBatchConfirmManager(false)
                              setSelectedMemberIds((current) =>
                                event.target.checked
                                  ? [...current, member.user_id]
                                  : current.filter(
                                      (id) => id !== member.user_id,
                                    ),
                              )
                            }}
                            type="checkbox"
                            value={member.user_id}
                          />
                          選取以批次修改角色
                        </label>
                      )}
                      {!member.is_active && (
                        <p
                          className="field-hint"
                          id={`inactive-member-${member.id}`}
                        >
                          此帳號已停用，不能批次修改角色。
                        </p>
                      )}
                      <p className="member-card-name">
                        {isAdmin ? (
                          <Link to={memberAccountPath(member)}>
                            {member.name_zh ?? member.username}
                          </Link>
                        ) : (
                          (member.name_zh ?? member.username)
                        )}
                        {!member.is_active ? (
                          <span>（已停用）</span>
                        ) : !member.is_effectively_active ? (
                          <span>（已到期）</span>
                        ) : null}
                      </p>
                      <p className="field-hint">
                        {[
                          member.name_zh ? member.username : null,
                          member.company_name ?? '尚未填寫公司資料',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </>
                  )}
                </div>
              ),
            },
            {
              key: 'roles',
              label: '角色',
              render: (member) => (
                <p className="member-card-roles">
                  {isDeletedMember(member) ? null : member.role_id === null ? (
                    <span className="member-warning">
                      尚未指派角色，請修改角色
                    </span>
                  ) : (
                    <>
                      <span>{member.role_name}</span>{' '}
                      <RoleCapabilityBadge roleKey={member.role_id} />
                    </>
                  )}
                </p>
              ),
            },
            ...(canManage
              ? [
                  {
                    key: 'actions' as const,
                    label: '操作',
                    render: (member: ProjectMember) =>
                      isDeletedMember(member) ? null : (
                        <>
                          {canManage && (
                            <div className="member-card-actions">
                              {!isAdmin &&
                                member.role_id === 'manager' &&
                                member.user_id !== currentUser.id && (
                                  <p className="field-hint">
                                    請使用「轉移專案經理」調整經理。
                                  </p>
                                )}
                              <Link
                                className="btn btn-secondary"
                                aria-label={memberEditLabel(member)}
                                aria-describedby={
                                  member.user_id === currentUser.id
                                    ? `self-role-warning-${member.id}`
                                    : undefined
                                }
                                aria-disabled={
                                  (!isAdmin &&
                                    member.role_id === 'manager' &&
                                    member.user_id !== currentUser.id) ||
                                  removing?.id === member.id ||
                                  busy ||
                                  !rolesReady ||
                                  member.user_id === currentUser.id
                                }
                                tabIndex={
                                  !isAdmin &&
                                  member.role_id === 'manager' &&
                                  member.user_id !== currentUser.id
                                    ? -1
                                    : removing?.id === member.id ||
                                        busy ||
                                        !rolesReady ||
                                        member.user_id === currentUser.id
                                      ? -1
                                      : undefined
                                }
                                onClick={(event) => {
                                  if (
                                    (!isAdmin &&
                                      member.role_id === 'manager' &&
                                      member.user_id !== currentUser.id) ||
                                    removing?.id === member.id ||
                                    busy ||
                                    !rolesReady ||
                                    member.user_id === currentUser.id
                                  ) {
                                    event.preventDefault()
                                  } else {
                                    clearMessages()
                                    setRemoving(null)
                                  }
                                }}
                                to={memberEditPath(memberListPath, member)}
                                state={{
                                  returnTo: memberListPath,
                                  projectListReturnTo,
                                }}
                              >
                                修改角色
                              </Link>
                              <button
                                aria-label={memberRemoveLabel(member)}
                                className="btn-danger-outline"
                                disabled={
                                  (!isAdmin &&
                                    member.role_id === 'manager' &&
                                    member.user_id !== currentUser.id) ||
                                  removing?.id === member.id ||
                                  busy ||
                                  member.user_id === currentUser.id
                                }
                                onClick={() => {
                                  clearMessages()
                                  setRemoveReason('')
                                  setRemoveReasonError('')
                                  setRemoving(member)
                                }}
                                type="button"
                              >
                                移出專案
                              </button>
                            </div>
                          )}

                          {removing?.id === member.id && (
                            <ConfirmBox
                              busy={busy}
                              confirmLabel="確認移出"
                              label="移出確認"
                              onCancel={() => {
                                setRemoving(null)
                                setRemoveReason('')
                                setRemoveReasonError('')
                              }}
                              onConfirm={confirmRemove}
                              variant="danger"
                            >
                              <p>
                                {`要把「${personLabel(member)}」移出專案嗎？` +
                                  '移出後這個人在本專案的角色會一併移除；' +
                                  '不影響他在其他專案的角色。'}
                              </p>
                              {isAdmin && member.role_id === 'manager' && (
                                <div>
                                  <label htmlFor="member-remove-reason">
                                    移出原因
                                    <RequiredMark />
                                  </label>
                                  <input
                                    aria-describedby={
                                      removeReasonError
                                        ? 'member-remove-reason-error'
                                        : undefined
                                    }
                                    aria-invalid={
                                      removeReasonError ? true : undefined
                                    }
                                    id="member-remove-reason"
                                    maxLength={500}
                                    onChange={(event) => {
                                      setRemoveReason(event.target.value)
                                      setRemoveReasonError('')
                                    }}
                                    ref={removeReasonRef}
                                    required
                                    value={removeReason}
                                  />
                                  {removeReasonError && (
                                    <p
                                      className="field-error"
                                      id="member-remove-reason-error"
                                    >
                                      {removeReasonError}
                                    </p>
                                  )}
                                </div>
                              )}
                              {alertFor('remove')}
                            </ConfirmBox>
                          )}
                          {canManage && member.user_id === currentUser.id && (
                            <p
                              className="field-hint"
                              style={{ flexBasis: '100%', margin: 0 }}
                              id={`self-role-warning-${member.id}`}
                            >
                              不能修改自己的角色或把自己移出專案。
                            </p>
                          )}
                        </>
                      ),
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  )
}
