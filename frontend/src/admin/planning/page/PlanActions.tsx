import type { InspectionPlan } from '../api'
import { Button } from '../../../components/Button'

/**
 * 計畫詳情上的兩個操作：修改計畫資料、封存或取消封存。
 * 拆出來是因為兩顆按鈕只依計畫狀態與兩個權限旗標；實際的狀態變更
 * 與確認框由主頁處理，這裡只負責呈現與觸發。
 */
export function PlanActions({
  plan,
  busy,
  canManagePlan,
  canToggleArchive,
  onRename,
  onToggleArchive,
}: {
  plan: InspectionPlan
  busy: boolean
  canManagePlan: boolean
  canToggleArchive: boolean
  onRename: () => void
  onToggleArchive: () => void
}) {
  return (
    <div className="planning-plan-actions">
      {canManagePlan && (
        <Button
          variant="secondary"
          disabled={busy || plan.status === 'ARCHIVED'}
          onClick={onRename}
          type="button"
        >
          修改計畫資料
        </Button>
      )}
      {canToggleArchive && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={onToggleArchive}
          type="button"
        >
          {plan.status === 'ARCHIVED' ? '取消封存' : '封存計畫'}
        </Button>
      )}
    </div>
  )
}
