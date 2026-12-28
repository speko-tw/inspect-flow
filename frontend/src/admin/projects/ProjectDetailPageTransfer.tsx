import { ROLE_LABELS } from '../../terms'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'

import { managementErrorMessage } from '../api'

import { RequiredMark } from '../../ui/Form'

import { personLabel, transferProjectManager } from './api'

import { assignmentError } from './ProjectDetailPageHelpers'
import type { ProjectDetailPageModel } from './ProjectDetailPageModel'

/** 成員經理轉移畫面；沿用頁面模型的權限與送出規則。 */
export function renderMemberTransfer(model: ProjectDetailPageModel) {
  const {
    navigate,
    projectId,
    currentUser,
    isAdmin,
    busy,
    setBusy,
    guard,
    setNotice,
    transferTarget,
    setTransferTarget,
    transferRole,
    setTransferRole,
    transferLeave,
    setTransferLeave,
    transferReason,
    setTransferReason,
    transferSource,
    setTransferSource,
    transferExpanded,
    setTransferExpanded,
    confirmTransfer,
    setConfirmTransfer,
    transferError,
    setTransferError,
    reload,
    managers,
    transferSourceMember,
    transferCandidates,
    transferTargetMember,
    transferDisabledReason,
  } = model
  return (
    <section className="member-manager-transfer" aria-label="轉移專案經理">
      <button
        className="btn btn-danger-outline"
        type="button"
        aria-expanded={transferExpanded}
        aria-controls="manager-transfer-form"
        onClick={() => {
          setTransferExpanded((expanded) => !expanded)
          setConfirmTransfer(false)
          if (transferExpanded) setTransferError('')
        }}
      >
        {transferExpanded ? '收起轉移表單' : '轉移專案經理'}
      </button>
      {transferExpanded && (
        <div id="manager-transfer-form" className="member-transfer-fields">
          <p className="member-transfer-intro">
            把專案經理的責任交給另一位成員。原經理可以改任其他角色，或退出專案。
          </p>
          <label>
            目前的專案經理
            <select
              disabled={busy}
              value={transferSource}
              onChange={(event) => {
                setConfirmTransfer(false)
                setTransferSource(event.target.value)
              }}
            >
              <option value="">選擇目前的專案經理</option>
              {managers
                .filter(
                  (member) => isAdmin || member.user_id === currentUser.id,
                )
                .map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {personLabel(member)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            新的專案經理
            <select
              disabled={busy}
              value={transferTarget}
              onChange={(event) => {
                setConfirmTransfer(false)
                setTransferTarget(event.target.value)
              }}
            >
              <option value="">選擇接任成員</option>
              {transferCandidates.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {personLabel(member)}
                </option>
              ))}
            </select>
          </label>
          <label>
            原經理之後的角色
            <select
              disabled={busy}
              value={transferLeave ? 'leave' : transferRole}
              onChange={(event) => {
                setConfirmTransfer(false)
                setTransferLeave(event.target.value === 'leave')
                if (event.target.value !== 'leave')
                  setTransferRole(event.target.value)
              }}
            >
              <option value="engineer">{`改為${ROLE_LABELS.engineer}`}</option>
              <option value="inspector">{`改為${ROLE_LABELS.inspector}`}</option>
              <option value="viewer">{`改為${ROLE_LABELS.viewer}`}</option>
              <option value="leave">退出專案</option>
            </select>
          </label>
          {isAdmin && transferSource && transferSource !== currentUser.id && (
            <label>
              代為轉移的原因 <RequiredMark />
              <textarea
                disabled={busy}
                maxLength={500}
                value={transferReason}
                onChange={(event) => {
                  setConfirmTransfer(false)
                  setTransferReason(event.target.value)
                }}
              />
            </label>
          )}
          {transferError && (
            <Notice variant="error" autoReveal>
              {transferError}
            </Notice>
          )}
          {!confirmTransfer ? (
            <>
              <button
                className="btn btn-danger-outline"
                aria-describedby="transfer-disabled-reason"
                disabled={!!transferDisabledReason}
                type="button"
                onClick={() => {
                  setTransferError('')
                  setConfirmTransfer(true)
                }}
              >
                轉移專案經理
              </button>
              {transferDisabledReason && (
                <p className="field-hint" id="transfer-disabled-reason">
                  {transferDisabledReason}
                </p>
              )}
            </>
          ) : transferSourceMember && transferTargetMember ? (
            <ConfirmBox
              busy={busy}
              variant="danger"
              confirmLabel="確認轉移"
              cancelLabel="返回修改"
              onCancel={() => setConfirmTransfer(false)}
              onConfirm={async () => {
                setTransferError('')
                if (!transferSourceMember || !transferTarget) return
                if (
                  isAdmin &&
                  transferSource !== currentUser.id &&
                  !transferReason.trim()
                ) {
                  setTransferError('請填寫代為轉移的原因。')
                  setConfirmTransfer(false)
                  return
                }
                if (!guard.enter()) return
                setBusy(true)
                try {
                  await transferProjectManager(projectId, transferTarget, {
                    fromUserId: isAdmin ? transferSource : undefined,
                    previousManagerRole: transferRole,
                    leaveProject: transferLeave,
                    reason: transferReason.trim() || undefined,
                  })
                  setTransferError('')
                  setNotice(
                    `已把專案經理交給「${personLabel(transferTargetMember)}」。`,
                  )
                  setTransferTarget('')
                  setTransferReason('')
                  setConfirmTransfer(false)
                  if (!isAdmin && transferLeave) {
                    navigate('/projects', {
                      state: { notice: '已轉移專案經理，您已退出專案。' },
                    })
                  } else {
                    reload()
                  }
                } catch (caught) {
                  setTransferError(
                    assignmentError(caught) ?? managementErrorMessage(caught),
                  )
                } finally {
                  guard.leave()
                  setBusy(false)
                }
              }}
              label="轉移經理確認"
            >
              <p>
                新的專案經理：
                {personLabel(transferTargetMember)}
              </p>
              <p>原經理：{personLabel(transferSourceMember)}</p>
              <p>
                {transferLeave
                  ? '原經理將退出專案。'
                  : `原經理將改為${
                      {
                        engineer: ROLE_LABELS.engineer,
                        inspector: ROLE_LABELS.inspector,
                        viewer: ROLE_LABELS.viewer,
                      }[transferRole] ?? ROLE_LABELS.engineer
                    }。`}
              </p>
              {transferReason && <p>代為轉移的原因：{transferReason}</p>}
            </ConfirmBox>
          ) : null}
        </div>
      )}
    </section>
  )
}
