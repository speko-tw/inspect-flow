import { ConfirmBox } from '../../ui/ConfirmBox'
import { RequiredMark } from '../../ui/Form'
import { personLabel, type ProjectMember } from './api'
import type { ProjectDetailPageModel } from './ProjectDetailPageModel'

/** 移出確認使用整列明細，避免說明與原因欄擠壓名冊欄寬。 */
export function renderMemberRemoval(
  model: ProjectDetailPageModel,
  member: ProjectMember,
) {
  const {
    busy,
    isAdmin,
    setRemoving,
    setRemoveReason,
    setRemoveReasonError,
    confirmRemove,
    removeReasonError,
    removeReasonRef,
    removeReason,
    alertFor,
  } = model
  return (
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
      <p>移出後他就看不到這個專案；他做過的紀錄會保留。</p>
      <p>名下若有未完成的查驗單，移出後要改派給別人。</p>
      {isAdmin && member.role_id === 'manager' && (
        <div>
          <label htmlFor="member-remove-reason">
            移出原因
            <RequiredMark />
          </label>
          <input
            aria-describedby={
              removeReasonError ? 'member-remove-reason-error' : undefined
            }
            aria-invalid={removeReasonError ? true : undefined}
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
            <p className="field-error" id="member-remove-reason-error">
              {removeReasonError}
            </p>
          )}
        </div>
      )}
      {alertFor('remove')}
    </ConfirmBox>
  )
}
