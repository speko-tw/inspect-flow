import { useId, useRef, useState, type FormEvent } from 'react'

import { Button } from '../../components/Button'
import { Notice } from '../../ui/Notice'
import {
  ManagementApiError,
  managementErrorMessage,
  request,
  type User,
} from '../api'

type UserDeleteImpact = {
  referenced_project_count: number
  incomplete_assignment_count: number
  sole_project_manager: boolean
  visible_projects: Array<{ id: string; name: string }>
}

type DeleteUserResponse = {
  id: string
  deleted: true
  permanently_disabled: true
  display_name: '已刪除人員'
  physically_deleted: boolean
}

type PendingUserAction = 'deactivate' | 'activate' | 'reset'

function lifecycleErrorMessage(
  error: unknown,
  impact?: UserDeleteImpact | null,
): string {
  if (
    error instanceof ManagementApiError &&
    (error.code === 'user.delete_blocked' ||
      error.code === 'user.last_admin') &&
    error.details &&
    typeof error.details === 'object' &&
    !Array.isArray(error.details) &&
    'reason' in error.details
  ) {
    const reasons: Record<string, string> = {
      cannot_delete_self: '不能刪除自己的帳號。',
      already_deleted: '此人員已刪除，請重新載入清單。',
      built_in_account: '系統內建帳號不能刪除。',
      last_active_admin: '不能刪除最後一位啟用中的系統管理員。',
      sole_project_manager:
        '此人員是至少一個專案的唯一專案經理，請先移交專案經理。',
    }
    const reason = error.details.reason
    if (typeof reason === 'string' && reasons[reason]) return reasons[reason]
  }
  if (
    error instanceof ManagementApiError &&
    error.code === 'user.delete_blocked'
  ) {
    if (error.fields?.some((field) => field.path === '/is_active'))
      return '帳號尚未停用，請先停用後再刪除。'
    if (error.fields?.some((field) => field.path === '/confirmation_name'))
      return '帳號名稱不符，請輸入完整帳號名稱（username）。'
    if (impact?.sole_project_manager)
      return '無法刪除：至少有一個專案仍需要這位人員擔任專案經理。'
  }
  return managementErrorMessage(error)
}

/** DOM-AC101：集中呈現人員帳號生命週期與不可逆刪除操作。 */
export function PersonLifecycleActions({
  user,
  viewerId,
  isAdmin,
  canManagePeople,
  busy,
  onRequestAction,
  onDeleted,
}: {
  user: User
  viewerId: string
  isAdmin: boolean
  canManagePeople: boolean
  busy: boolean
  onRequestAction: (action: PendingUserAction) => void
  onDeleted: () => void
}) {
  const confirmationInputId = useId()
  const [expanded, setExpanded] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [busyDelete, setBusyDelete] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [confirmationError, setConfirmationError] = useState('')
  const [impact, setImpact] = useState<UserDeleteImpact | null>(null)
  const [impactLoading, setImpactLoading] = useState(false)
  const [impactError, setImpactError] = useState('')
  const impactRequestId = useRef(0)
  const deleteInFlight = useRef(false)
  const isSelf = user.id === viewerId
  const userTargetAllowed = !user.is_admin || isAdmin

  async function loadImpact() {
    const requestId = ++impactRequestId.current
    setImpact(null)
    setImpactLoading(true)
    setImpactError('')
    try {
      const result = await request<UserDeleteImpact>(
        `/users/${encodeURIComponent(user.id)}/delete-impact`,
      )
      if (requestId === impactRequestId.current) setImpact(result)
    } catch (caught) {
      if (requestId === impactRequestId.current)
        setImpactError(lifecycleErrorMessage(caught))
    } finally {
      if (requestId === impactRequestId.current) setImpactLoading(false)
    }
  }

  function openDelete() {
    setExpanded(true)
    setConfirmation('')
    setDeleteError('')
    setConfirmationError('')
    void loadImpact()
  }

  function cancelDelete() {
    impactRequestId.current += 1
    setExpanded(false)
    setConfirmation('')
    setDeleteError('')
    setConfirmationError('')
    setImpact(null)
    setImpactError('')
    setImpactLoading(false)
  }

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (
      !canManagePeople ||
      user.is_active ||
      isSelf ||
      confirmation !== user.username ||
      busyDelete ||
      deleteInFlight.current ||
      !impact
    )
      return
    deleteInFlight.current = true
    setBusyDelete(true)
    setDeleteError('')
    setConfirmationError('')
    try {
      const result = await request<DeleteUserResponse>(
        `/users/${encodeURIComponent(user.id)}`,
        {
          method: 'DELETE',
          body: JSON.stringify({ confirmation_name: confirmation }),
        },
      )
      if (result.deleted) onDeleted()
    } catch (caught) {
      const fieldError = lifecycleErrorMessage(caught, impact)
      if (
        caught instanceof ManagementApiError &&
        caught.code === 'user.delete_blocked' &&
        caught.fields?.some((field) => field.path === '/confirmation_name')
      ) {
        setConfirmationError(fieldError)
      } else {
        setDeleteError(fieldError)
      }
    } finally {
      deleteInFlight.current = false
      setBusyDelete(false)
    }
  }

  if (!canManagePeople || user.deleted_at) return null

  return (
    <section
      aria-label="危險操作"
      className="account-detail-actions person-lifecycle-card"
    >
      <h2>危險操作</h2>
      {!user.is_system && !isSelf && userTargetAllowed && (
        <div className="person-lifecycle-row">
          <div>
            <strong>{user.is_active ? '停用帳號' : '重新啟用帳號'}</strong>
            <p>
              {user.is_active
                ? '停用後，此人員將無法登入。'
                : '確認恢復需要重新選擇要還原的專案項目。'}
            </p>
          </div>
          <Button
            className={user.is_active ? 'btn-danger-outline' : undefined}
            disabled={busy || busyDelete}
            onClick={() =>
              onRequestAction(user.is_active ? 'deactivate' : 'activate')
            }
            type="button"
            variant={user.is_active ? 'danger' : 'secondary'}
          >
            {user.is_active ? '停用帳號' : '啟用帳號'}
          </Button>
        </div>
      )}
      {isAdmin &&
        !user.is_system &&
        !isSelf &&
        userTargetAllowed &&
        user.auth_source === 'local' && (
          <div className="person-lifecycle-row">
            <div>
              <strong>重設臨時密碼</strong>
              <p>會使目前密碼失效，並產生一組只顯示一次的新密碼。</p>
            </div>
            <Button
              disabled={busy || busyDelete}
              onClick={() => onRequestAction('reset')}
              type="button"
              variant="secondary"
            >
              {busy ? '正在重設臨時密碼…' : '重設臨時密碼'}
            </Button>
          </div>
        )}
      {canManagePeople &&
        !user.is_system &&
        !isSelf &&
        userTargetAllowed &&
        (user.is_active ? (
          <p className="field-hint">請先停用帳號，再進行永久刪除。</p>
        ) : !expanded ? (
          <Button
            disabled={busy || busyDelete}
            onClick={openDelete}
            type="button"
            variant="destructiveOutline"
          >
            刪除人員…
          </Button>
        ) : (
          <form onSubmit={(event) => void remove(event)}>
            <div>
              <strong>永久刪除人員</strong>
              <p>需先停用帳號，並輸入完整帳號名稱後才能刪除。</p>
            </div>
            <div aria-live="polite">
              {impactLoading && <p role="status">正在載入刪除影響…</p>}
              {impactError && (
                <>
                  <Notice variant="error">{impactError}</Notice>
                  <Button
                    disabled={busyDelete}
                    onClick={() => void loadImpact()}
                    type="button"
                    variant="secondary"
                  >
                    重試載入摘要
                  </Button>
                </>
              )}
              {impact && (
                <div aria-label="刪除影響摘要">
                  <p>引用專案：{impact.referenced_project_count}</p>
                  <p>未完成指派：{impact.incomplete_assignment_count}</p>
                  <p>
                    {impact.sole_project_manager
                      ? '刪除後至少有一個專案會沒有專案經理。'
                      : '不會使專案失去唯一專案經理。'}
                  </p>
                  {impact.visible_projects.length > 0 && (
                    <ul>
                      {impact.visible_projects.map((project) => (
                        <li key={project.id}>{project.name}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <label htmlFor={confirmationInputId}>
              輸入帳號名稱「{user.username}」以確認刪除
            </label>
            <input
              aria-describedby={
                confirmationError ? `${confirmationInputId}-error` : undefined
              }
              aria-invalid={Boolean(confirmationError)}
              autoComplete="off"
              id={confirmationInputId}
              onChange={(event) => {
                setConfirmation(event.target.value)
                setConfirmationError('')
              }}
              value={confirmation}
            />
            {confirmationError && (
              <p id={`${confirmationInputId}-error`} role="alert">
                {confirmationError}
              </p>
            )}
            {deleteError && <Notice variant="error">{deleteError}</Notice>}
            <Button
              disabled={
                busyDelete || confirmation !== user.username || !impact
              }
              type="submit"
              variant="dangerConfirm"
            >
              {busyDelete ? '正在刪除…' : '永久刪除人員'}
            </Button>
            <Button
              disabled={busyDelete}
              onClick={cancelDelete}
              type="button"
              variant="secondary"
            >
              取消刪除
            </Button>
          </form>
        ))}
    </section>
  )
}
