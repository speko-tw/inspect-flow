import { useId } from 'react'
import { BottomBar } from '../../../components/BottomBar'
import { Button } from '../../../components/Button'

/** UDS-R24：表單依序放置退出與唯一主要操作，手機沿用安全區底部列。 */
export function PlanningFormActions({
  onCancel,
  submitLabel,
  loadingText,
  busy,
  confirming = false,
}: {
  onCancel: () => void
  submitLabel: string
  loadingText: string
  busy: boolean
  confirming?: boolean
}) {
  const confirmationHintId = useId()
  return (
    <>
      {confirming && (
        <p className="field-hint" id={confirmationHintId}>
          請先回答上方的確認
        </p>
      )}
      <BottomBar
        aria-label="表單操作"
        aria-describedby={confirming ? confirmationHintId : undefined}
        className="planning-form-actions"
        desktopSticky
      >
        <Button
          type="button"
          variant="secondary"
          onClick={onCancel}
          disabled={busy || confirming}
        >
          取消
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          loadingText={loadingText}
          disabled={confirming}
        >
          {submitLabel}
        </Button>
      </BottomBar>
    </>
  )
}
