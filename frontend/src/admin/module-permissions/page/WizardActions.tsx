import { BottomBar, Button } from '../../../components'

/** 精靈四個步驟的名稱；按鈕文字與步驟列共用，避免兩處不同步。 */
export const WIZARD_STEP_LABELS = ['帳號資料', '職務', '專案', '確認']

/**
 * 精靈步驟 0～3 的操作列（取消、上一步、新增／套用、下一步），
 * 以及最後一步按鈕不能按時必附的原因說明（UDS-R24、R27）。
 *
 * 配置依 UDS-R24 的精靈專用版型：電腦的取消與上一步靠左、前進靠右；
 * 手機是底部操作列 [上一步][下一步：步驟名]，第一步只有前進鈕，
 * 退出由頁首的「返回帳號清單」承擔，所以手機不放第三顆「取消」。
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
  const isLast = step === 3
  return (
    <>
      {/* 原因放在操作列上方，捲動時不會被 sticky 底列蓋住。 */}
      {isLast && createBlockReason && (
        <p
          className="wizard-block-reason"
          id="wizard-create-block-reason"
          role="status"
        >
          {createBlockReason}
        </p>
      )}
      {step <= 3 && (
        <BottomBar
          aria-label="精靈操作"
          className="wizard-bottom-bar"
          data-first-step={step === 0 ? 'true' : undefined}
        >
          <div className="wizard-exit">
            {canCancel && !createdId && (
              <Button
                className="wizard-cancel"
                disabled={busy}
                onClick={onCancel}
                type="button"
              >
                取消
              </Button>
            )}
            {step > 0 && (
              <Button
                disabled={busy || Boolean(createdId)}
                onClick={onBack}
                type="button"
              >
                上一步
              </Button>
            )}
          </div>
          <div className="wizard-forward">
            {isLast && !createdId && (
              <Button
                aria-describedby={
                  createBlockReason ? 'wizard-create-block-reason' : undefined
                }
                disabled={Boolean(createBlockReason) && !busy}
                loading={busy}
                loadingText={existingAccount ? '套用中…' : '新增中…'}
                onClick={onCreate}
                type="button"
                variant="primary"
              >
                {existingAccount ? '套用職務' : '新增帳號'}
              </Button>
            )}
            {!isLast && (
              <Button
                disabled={busy || Boolean(createdId)}
                onClick={onNext}
                type="button"
                variant="primary"
              >
                下一步：{WIZARD_STEP_LABELS[step + 1]}
              </Button>
            )}
          </div>
        </BottomBar>
      )}
    </>
  )
}
