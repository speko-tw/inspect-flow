import { useEffect, useState } from 'react'

import { projectDate } from '../projects/projectPresentation'
import { EmptyState } from '../../components'
import { Notice } from '../../ui/Notice'
import { listOverduePlans, type OverduePlanPage } from './api'
import './OverduePlans.css'

/** ADM-R57：同範圍顯示查核逾期，明細不導向未授權的計畫頁。 */
export function OverduePlans({ projectId }: { projectId?: string }) {
  const [page, setPage] = useState<OverduePlanPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [interacted, setInteracted] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    listOverduePlans(projectId)
      .then((result) => {
        if (active) setPage(result)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [projectId, retry])

  async function loadMore() {
    if (!page?.next_cursor || busy) return
    setInteracted(true)
    setBusy(true)
    setFailed(false)
    try {
      const result = await listOverduePlans(projectId, page.next_cursor)
      setPage({ ...result, items: [...page.items, ...result.items] })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="dashboard-overdue" aria-labelledby="overdue-heading">
      <h2 id="overdue-heading">查核逾期</h2>
      {!page && !failed && <p role="status">正在載入查核逾期…</p>}
      {page && (
        <>
          <p>
            逾期計畫 <strong>{page.overdue_count}</strong> 個；{' '}
            <span className="badge badge-warning">
              未設日期 <strong>{page.undated_count}</strong> 個
            </span>
          </p>
          <p>
            以臺灣 {projectDate(page.as_of_date)}{' '}
            判定，未完成件數包含未派出任務。
          </p>
          <details>
            <summary>展開逾期明細</summary>
            {page.items.length === 0 ? (
              <EmptyState
                kind="empty"
                subject="查核逾期計畫"
                description="目前可查看的計畫都沒有逾期。"
              />
            ) : (
              <ul className="dashboard-overdue-list">
                {page.items.map((plan) => (
                  <li key={plan.plan_id}>
                    <h3>{plan.name}</h3>
                    <dl>
                      <div>
                        <dt>預定查完日</dt>
                        <dd>{projectDate(plan.planned_completion_date)}</dd>
                      </div>
                      <div>
                        <dt>逾期天數</dt>
                        <dd>{plan.overdue_days} 天</dd>
                      </div>
                      <div>
                        <dt>未完成件數</dt>
                        <dd>{plan.unfinished_task_count} 件</dd>
                      </div>
                      <div>
                        <dt>改期次數</dt>
                        <dd>{plan.reschedule_count} 次</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
            {page.next_cursor && (
              <button
                type="button"
                className="btn"
                aria-busy={busy}
                disabled={busy}
                onClick={() => void loadMore()}
              >
                {busy ? '正在載入…' : '載入更多逾期計畫'}
              </button>
            )}
          </details>
        </>
      )}
      {failed && (
        <Notice variant="error" autoReveal={interacted}>
          <p>查核逾期載入失敗，請重新載入。</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setInteracted(true)
              setFailed(false)
              if (page) void loadMore()
              else setRetry((value) => value + 1)
            }}
          >
            重新載入查核逾期
          </button>
        </Notice>
      )}
    </section>
  )
}
