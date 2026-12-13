import { BottomBar } from '../../../components/BottomBar'
import { Button } from '../../../components/Button'

/** UDS-R24：表單依序放置退出與唯一主要操作，手機沿用安全區底部列。 */
export function PlanningFormActions({
  onCancel,
  submitLabel,
  loadingText,
  busy,
}: {
  onCancel: () => void
  submitLabel: string
  loadingText: string
  busy: boolean
}) {
  return (
    <BottomBar aria-label="表單操作" className="planning-form-actions">
      <Button
        type="button"
        variant="secondary"
        onClick={onCancel}
        disabled={busy}
      >
        取消
      </Button>
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        loadingText={loadingText}
      >
        {submitLabel}
      </Button>
    </BottomBar>
  )
}
