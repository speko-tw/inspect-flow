import { Notice } from '../../ui/Notice'
import './OverduePlans.css'

/** T26 換上逾期查驗單前，停用已撤回的逾期計畫請求。 */
export function OverduePlans({ projectId }: { projectId?: string }) {
  return (
    <section
      key={projectId}
      className="dashboard-overdue"
      aria-labelledby="overdue-heading"
    >
      <h2 id="overdue-heading">查核逾期</h2>
      <Notice variant="info">逾期查驗單明細製作中。</Notice>
    </section>
  )
}
