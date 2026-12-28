import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Button } from '../../components'
import { ROUTES, routePath } from '../../routes'
import type { OverdueSheetItem } from '../../sheets'
import { Notice } from '../../ui/Notice'
import { projectDate } from '../projects/projectPresentation'
import { STATUS_LABELS } from '../sheets/sheetFacts'
import { listOverdueSheets } from './overdueSheetsApi'
import './OverduePlans.css'

interface Loaded {
  items: OverdueSheetItem[]
  next: string | null
}

/**
 * 查核逾期明細：以查驗單為單位（SHT-R01 撤回計畫層後的版本），逾期最久的在
 * 前，載入更多用游標，失敗可重試、已讀到的不消失。連到該單；看不到專案內頁的
 * 人（只有跨專案管理權）改連概況版的單頁，不導向沒有權限的頁面。
 */
export function OverduePlans({
  projectId,
  canOpen = true,
}: {
  projectId?: string
  /** 能不能進專案內頁；不能的人連到概況版的單頁。 */
  canOpen?: boolean
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [interacted, setInteracted] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    listOverdueSheets(projectId)
      .then((page) => {
        if (!active) return
        setLoaded({ items: page.items, next: page.next_cursor })
        setFailed(false)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [projectId, retry])

  async function loadMore() {
    if (!loaded?.next || busy) return
    setInteracted(true)
    setBusy(true)
    setFailed(false)
    try {
      const page = await listOverdueSheets(projectId, loaded.next)
      setLoaded({
        items: [...loaded.items, ...page.items],
        next: page.next_cursor,
      })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  function sheetPath(item: OverdueSheetItem): string {
    return routePath(
      canOpen ? ROUTES.projectProgressTask : ROUTES.dashboardTask,
      {
        projectId: item.project_id,
        sheetId: item.sheet_id,
      },
    )
  }

  return (
    <section className="dashboard-overdue" aria-labelledby="overdue-heading">
      <h2 id="overdue-heading">查核逾期</h2>
      {!loaded && !failed && <p role="status">正在載入查核逾期…</p>}
      {loaded && (
        <>
          {loaded.items.length === 0 ? (
            // 沒有逾期時只說一次，不另外列「0 張」的口徑說明。
            <p>目前沒有逾期的查驗單。</p>
          ) : (
            <>
              <p>
                逾期查驗單 <strong>{loaded.items.length}</strong> 張
                {loaded.next ? '以上' : ''}
                ；以臺灣日期判定，預定完成日已過、還沒
                完成的（待填、進行中）才算；草稿不算。
              </p>
              <ul className="dashboard-overdue-list">
                {loaded.items.map((item) => (
                  <li key={item.sheet_id}>
                    <h3>
                      <Link to={sheetPath(item)}>{item.name}</Link>
                    </h3>
                    <dl>
                      <div>
                        <dt>預定完成日</dt>
                        <dd>{projectDate(item.due_date)}</dd>
                      </div>
                      <div>
                        <dt>逾期天數</dt>
                        <dd>{item.overdue_days} 天</dd>
                      </div>
                      <div>
                        <dt>狀態</dt>
                        <dd>{STATUS_LABELS[item.status]}</dd>
                      </div>
                      <div>
                        <dt>派給</dt>
                        <dd>{item.assignee_name ?? '還沒派人'}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </>
          )}
          {loaded.next && (
            <Button
              aria-busy={busy}
              disabled={busy}
              onClick={() => void loadMore()}
            >
              {busy ? '正在載入…' : '載入更多逾期查驗單'}
            </Button>
          )}
        </>
      )}
      {failed && (
        <Notice variant="error" autoReveal={interacted}>
          <p>查核逾期載入失敗，請重新載入。</p>
          <Button
            onClick={() => {
              setInteracted(true)
              setFailed(false)
              if (loaded) void loadMore()
              else setRetry((value) => value + 1)
            }}
          >
            重新載入查核逾期
          </Button>
        </Notice>
      )}
    </section>
  )
}
