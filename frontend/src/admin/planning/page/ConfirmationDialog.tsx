import type { Ref } from 'react'
import { ConfirmBox } from '../../../ui/ConfirmBox'
import type { ConfirmationRequest, PlanningAct } from './planningTypes'
import type { PlanningFeedback } from './usePlanningFeedback'

/**
 * 通用的操作確認框（派出、恢復、刪除草稿、封存／取消封存）。
 * 拆出來是因為這些操作共用同一個 modal，標題、說明與成功提示都由
 * `confirmation` 帶入；唯讀時不能確認，錯誤顯示在對話框內。
 *
 * @param readOnly 唯讀時停用確認鈕。
 * @param headingRef 對話框標題的 ref，開啟時主頁把焦點放在這裡。
 * @param onClose 關閉對話框。
 */
export function ConfirmationDialog({
  confirmation,
  busy,
  readOnly,
  act,
  feedback,
  headingRef,
  onClose,
}: {
  confirmation: ConfirmationRequest
  busy: boolean
  readOnly: boolean
  act: PlanningAct
  feedback: PlanningFeedback
  headingRef: Ref<HTMLHeadingElement>
  onClose: () => void
}) {
  const { error, errorContext, errorMessage } = feedback
  return (
    <ConfirmBox
      busy={busy}
      confirmDisabled={readOnly}
      confirmLabel={confirmation.confirmLabel}
      headingRef={headingRef}
      initialFocus="none"
      modal
      onCancel={onClose}
      onConfirm={() => act(confirmation.action, confirmation.success)}
      role="dialog"
      title={confirmation.title}
      variant={confirmation.danger ? 'danger' : 'neutral'}
    >
      {confirmation.details}
      {error && errorContext === 'dialog' && (
        <p ref={errorMessage} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
    </ConfirmBox>
  )
}
