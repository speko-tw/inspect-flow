import { ConfirmBox } from '../../ui/ConfirmBox'
import { FormField } from '../../components'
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
      variant="neutral"
    >
      {/* 一句話講後果：看不到這個專案、紀錄保留、未完成的單要改派；可以再加回來。 */}
      <p>
        {`把「${personLabel(member)}」移出專案？他會看不到這個專案，` +
          '他做過的紀錄會保留；名下未完成的查驗單要改派給別人。' +
          '之後可以再加入。'}
      </p>
      {isAdmin && member.role_id === 'manager' && (
        <FormField
          label="移出原因"
          id="member-remove-reason"
          required
          error={removeReasonError || undefined}
        >
          {(control) => (
            <input
              {...control}
              maxLength={500}
              onChange={(event) => {
                setRemoveReason(event.target.value)
                setRemoveReasonError('')
              }}
              ref={removeReasonRef}
              required
              value={removeReason}
            />
          )}
        </FormField>
      )}
      {alertFor('remove')}
    </ConfirmBox>
  )
}
