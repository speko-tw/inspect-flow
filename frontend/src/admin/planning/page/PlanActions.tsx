import type { InspectionPlan } from '../api'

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
    <>
      {canManagePlan && (
        <button
          disabled={busy || plan.status === 'ARCHIVED'}
          onClick={onRename}
          type="button"
        >
          修改計畫資料
        </button>
      )}{' '}
      {canToggleArchive && (
        <button
          className={
            plan.status !== 'ARCHIVED' ? 'btn-danger-outline' : undefined
          }
          disabled={busy}
          onClick={onToggleArchive}
          type="button"
        >
          {plan.status === 'ARCHIVED' ? '取消封存' : '封存計畫'}
        </button>
      )}
    </>
  )
}
