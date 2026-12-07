import { Badge, StatusBadge } from '../../ui/Badge'
import type { InspectionTask } from '../planning/api'
import type { Result } from './api'

/** CMV-AC33：「有缺失」一律用共用 statusBadge 的 HAS_DEFECTS。 */
export function TaskResultSummary({ task }: { task: InspectionTask }) {
  const counts = task as InspectionTask & {
    has_defects?: boolean
    defect_count?: number
    improved_count?: number
  }
  if (!counts.has_defects) return null
  return (
    <span className="admin-results-summary">
      <StatusBadge status="HAS_DEFECTS" /> 不符合 {counts.defect_count ?? 0}{' '}
      項，已改善 {counts.improved_count ?? 0}／{counts.defect_count ?? 0}
    </span>
  )
}

/** CMV-R02、R14：只有有效不符合結果顯示嚴重度與改善狀態。 */
export function ResultBadges({ result }: { result: Result | null }) {
  if (!result) return <Badge>待補查／未填</Badge>
  return (
    <span className="admin-results-badges">
      <Badge variant={result.outcome === 'FAIL' ? 'danger' : 'neutral'}>
        {{ PASS: '符合', FAIL: '不符合', NA: '不適用' }[result.outcome]}
      </Badge>
      {result.outcome === 'FAIL' && (
        <>
          <span
            className={
              'badge admin-results-severity-' +
              (result.severity === 'SEVERE' ? 'high' : 'low')
            }
          >
            嚴重度：
            {result.severity &&
              { MINOR: '輕微', MODERATE: '一般', SEVERE: '嚴重' }[
                result.severity
              ]}
          </span>
          <Badge
            variant={
              result.follow_up?.status === 'IMPROVED' ? 'success' : 'warning'
            }
          >
            {result.follow_up?.status === 'IMPROVED'
              ? '已改善 ✓'
              : result.follow_up?.status === 'NOT_IMPROVED'
                ? '改善中'
                : '待改善'}
          </Badge>
        </>
      )}
    </span>
  )
}
