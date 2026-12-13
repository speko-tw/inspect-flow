import { Button } from '../../../components'

/**
 * 精靈步驟 0～3 的操作列（取消、上一步、建立／套用、下一步），
 * 以及最後一步按鈕不能按時必附的原因說明。
 */
export function WizardActions({
  step,
  busy,
  createdId,
  existingAccount,
  createBlockReason,
  canCancel,
  onCancel,
  onBack,
  onCreate,
  onNext,
}: {
  step: number
  busy: boolean
  createdId: string
  existingAccount: boolean
  /** 建立按鈕不能按的原因；空字串表示可以按。 */
  createBlockReason: string
  canCancel: boolean
  onCancel: () => void
  onBack: () => void
  onCreate: () => void
  onNext: () => void
}) {
  return (
    <>
      {step <= 3 && (
        <div className="wizard-actions">
          {canCancel && !createdId && (
            <Button disabled={busy} onClick={onCancel}>
              取消
            </Button>
          )}
          {step > 0 && (
            <Button disabled={busy || Boolean(createdId)} onClick={onBack}>
              上一步
            </Button>
          )}
          {step === 3 && !createdId && (
            <Button
              disabled={Boolean(createBlockReason)}
              aria-describedby={
                createBlockReason ? 'wizard-create-block-reason' : undefined
              }
              onClick={onCreate}
              variant="primary"
            >
              {existingAccount ? '套用職務' : '建立帳號'}
            </Button>
          )}
          {step < 3 && (
            <Button
              disabled={busy || Boolean(createdId)}
              onClick={onNext}
              variant="primary"
            >
              下一步
            </Button>
          )}
        </div>
      )}
      {step === 3 && createBlockReason && (
        <p id="wizard-create-block-reason" role="status">
          {createBlockReason}
        </p>
      )}
    </>
  )
}
