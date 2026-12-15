import { Link, useNavigate } from 'react-router'
import { DataTable } from '../../../components/DataTable'
import type { DataColumn } from '../../../components/DataTable'
import { EmptyState } from '../../../components/EmptyState'
import { StatusBadge } from '../../../ui/Badge'
import type { InspectionPlan } from '../api'

/** 計畫清單以表格呈現；窄螢幕由 DataTable 保留欄名轉為列卡。 */
export function PlanList({
  base,
  plans,
  canCreatePlan,
}: {
  base: string
  plans: InspectionPlan[]
  canCreatePlan: boolean
}) {
  const navigate = useNavigate()
  const columns: DataColumn<InspectionPlan>[] = [
    {
      key: 'name',
      label: '計畫名稱',
      render: (plan) => (
        <Link
          className="planning-plan-link"
          to={`${base}/${encodeURIComponent(plan.id)}`}
        >
          {plan.name}
        </Link>
      ),
    },
    {
      key: 'status',
      label: '狀態',
      render: (plan) => <StatusBadge status={plan.status} />,
    },
    {
      key: 'completion-date',
      label: '預定查完日',
      render: (plan) => plan.planned_completion_date ?? '未設日期',
    },
  ]

  if (plans.length === 0) {
    return (
      <div className="plan-list">
        <EmptyState
          kind="empty"
          subject="計畫"
          description="新增查核計畫後，就能新增查核任務與安排查核工作。"
          action={
            canCreatePlan
              ? {
                  label: '新增查核計畫',
                  onClick: () => navigate(`${base}/new`),
                }
              : undefined
          }
        />
      </div>
    )
  }

  return (
    <div className="plan-list">
      {canCreatePlan && (
        <Link className="btn btn-primary" to={`${base}/new`}>
          新增查核計畫
        </Link>
      )}
      <DataTable
        label="查核計畫"
        rows={plans}
        columns={columns}
        rowKey={(plan) => plan.id}
        className="planning-plan-table"
      />
    </div>
  )
}
