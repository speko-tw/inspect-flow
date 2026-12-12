import { Link } from 'react-router'
import { StatusBadge } from '../../../ui/Badge'
import type { InspectionPlan } from '../api'

/**
 * 計畫清單：建立計畫入口加上每個計畫的連結與狀態。
 * 拆出來是因為清單只依計畫資料與一個權限旗標，與表單、任務無關。
 *
 * @param base 規劃頁根網址，用來組出每個計畫的詳情連結。
 * @param canCreatePlan 有建立權限才顯示「建立計畫」入口。
 */
export function PlanList({
  base,
  plans,
  canCreatePlan,
}: {
  base: string
  plans: InspectionPlan[]
  canCreatePlan: boolean
}) {
  return (
    <>
      {canCreatePlan && (
        <Link className="btn btn-primary" to={`${base}/new`}>
          建立計畫
        </Link>
      )}
      {plans.length === 0 ? <p>目前沒有計畫。</p> : null}
      <ul className="plan-list">
        {plans.map((plan) => (
          <li key={plan.id}>
            <Link
              className="btn planning-plan-link"
              to={`${base}/${encodeURIComponent(plan.id)}`}
            >
              {plan.name}
              <StatusBadge parenthesized status={plan.status} />
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
