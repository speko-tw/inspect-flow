import type { ReportDetail } from './api'

/**
 * 沒有收錄的不符合：產生前、重開草稿、出新版與核發確認共用。
 * 依後端目前的判定與已存勾選計算，不靠點擊當下的狀態；只提醒、
 * 不阻擋，報告成品也不印這段文字（RPT-R03）。
 */
export function OmittedNonconforming({
  issues,
}: {
  issues: ReportDetail['selection_issues']
}) {
  const omitted = (issues ?? []).filter(
    (issue) => issue.kind === 'nonconforming_omitted',
  )
  if (!omitted.length) return null
  return (
    <div className="notice notice-warning report-warning" role="note">
      <p>
        另有 {omitted.reduce((sum, issue) => sum + issue.count, 0)}{' '}
        個不符合沒有收錄在這份報告：
      </p>
      <ul>
        {omitted.map((issue) => (
          <li key={issue.item_id}>{issue.message}</li>
        ))}
      </ul>
    </div>
  )
}
