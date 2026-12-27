import { useEffect, useRef, useState } from 'react'

import { Button, EmptyState } from '../../../components'
import { sheetsApi } from '../../../sheets'
import type { SheetDetail, SheetEvent } from '../../../sheets'
import { OfficeDeficiencies } from './OfficeDeficiencies'
import type { ProjectLifecycleState } from '../../../projects/lifecycle'
import SheetItems from './SheetItems'
import { formatSheetDate } from './sheetDate'
import { readError } from '../resources'
import { STATUS_LABELS, TYPE_LABELS } from '../sheetFacts'

const EVENT_LABELS: Record<string, string> = {
  'inspection_task.created': '開查驗單',
  'inspection_task.assigned': '改派',
  'inspection_task.dispatched': '派出',
  'inspection_task.started': '開始填寫',
  'inspection_task.completed': '完成查驗',
  'inspection_task.cancelled': '作廢查驗單',
  'inspection_task.restored': '恢復查驗單',
  'inspection_task.basics_corrected': '更正基本資料',
  'inspection_task.updated': '修改內容',
}

/** 事件摘要只轉譯已知顯示值，不把內部狀態碼直接顯示給現場。 */
function summaryValue(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(value)) {
    return formatSheetDate(value)
  }
  return (
    STATUS_LABELS[value as keyof typeof STATUS_LABELS] ??
    TYPE_LABELS[value as keyof typeof TYPE_LABELS] ??
    value
  )
}

/** 僅載入目前分頁，避免查閱者讀取需要較高權限的紀錄。 */
export default function SheetPanel({
  sheet,
  tab,
  lifecycle = 'ACTIVE',
  userId = '',
  revealFirstOpen,
  onChanged,
}: {
  sheet: SheetDetail
  tab: string
  lifecycle?: ProjectLifecycleState
  userId?: string
  /** 從頁首「處理缺失」進來：缺失分頁要捲到第一筆還沒改善的。 */
  revealFirstOpen?: boolean
  /** 缺失登記後，單頁的狀態與張數跟著更新。 */
  onChanged?: () => void
}) {
  const [events, setEvents] = useState<SheetEvent[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  // 載入更多紀錄的請求序號：重新載入或換分頁後，舊回應的成功與失敗都不採用。
  const moreRequest = useRef(0)
  const scope = `${sheet.id}:${tab}:${retry}`
  const [moreFor, setMoreFor] = useState<string | null>(null)
  const moreBusy = moreFor === scope
  useEffect(() => {
    let active = true
    moreRequest.current += 1
    if (tab === 'log')
      void sheetsApi
        .events(sheet.id)
        .then((page) => {
          if (active) {
            setEvents(page.items)
            setCursor(page.next_cursor)
          }
        })
        .catch((e: unknown) => {
          if (active) setError(readError(e, '紀錄'))
        })
    return () => {
      active = false
    }
  }, [tab, sheet.id, retry])
  async function more() {
    const request = ++moreRequest.current
    setMoreFor(scope)
    try {
      const page = await sheetsApi.events(sheet.id, { cursor })
      if (request !== moreRequest.current) return
      setEvents((old) => [...(old ?? []), ...page.items])
      setCursor(page.next_cursor)
    } catch (e) {
      if (request === moreRequest.current) setError(readError(e, '紀錄'))
    } finally {
      if (request === moreRequest.current) setMoreFor(null)
    }
  }
  if (error)
    return (
      <EmptyState
        kind="error"
        subject="內容"
        description={error}
        action={{
          label: '重新載入',
          onClick: () => {
            setError('')
            setRetry((n) => n + 1)
          },
        }}
      />
    )
  if (tab === 'log')
    return events ? (
      events.length ? (
        <>
          <ol className="sheet-events">
            {events.map((e) => (
              <li key={e.id}>
                <time dateTime={e.occurred_at}>
                  {formatSheetDate(e.occurred_at)}
                </time>{' '}
                {e.actor.name_zh || '未記錄操作者'}：
                {EVENT_LABELS[e.event_type] ?? '更新查驗單'}。
                {Object.values(e.summary)
                  .filter((v): v is string => typeof v === 'string')
                  .map(summaryValue)
                  .join('／') || '已更新查驗單'}
              </li>
            ))}
          </ol>
          {cursor && (
            <Button loading={moreBusy} onClick={() => void more()}>
              載入更多紀錄
            </Button>
          )}
        </>
      ) : (
        <p>還沒有紀錄。</p>
      )
    ) : (
      <EmptyState kind="loading" subject="紀錄" />
    )
  // T33 共用照片／單項更正分頁合併後，在此接入；不另建編修流程。
  if (tab === 'photos') {
    const total = sheet.points.reduce((n, p) => n + p.photo_count, 0)
    return (
      <>
        <h2>照片</h2>
        {total ? (
          <>
            <p>各項目照片數</p>
            {sheet.points
              .filter((p) => p.photo_count)
              .map((p) => (
                <p key={p.point_id}>
                  {p.title}：{p.photo_count} 張
                </p>
              ))}
          </>
        ) : (
          <p>目前沒有項目照片。</p>
        )}
      </>
    )
  }
  // 內業與現場共用同一個處置分頁（規格：缺失與處置分頁、「登記處置」對話框）。
  if (tab === 'deficiencies')
    return (
      <OfficeDeficiencies
        sheet={{
          id: sheet.id,
          name: sheet.name,
          inspection_type: sheet.inspection_type,
          status: sheet.status,
          project_lifecycle_state: lifecycle,
          points: sheet.points,
        }}
        userId={userId}
        revealFirstOpen={revealFirstOpen}
        onChanged={onChanged}
      />
    )
  return <SheetItems points={sheet.points} />
}
