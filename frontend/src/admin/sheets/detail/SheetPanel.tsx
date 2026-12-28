import type { UnsavedNavigationGuard } from '../../../ui/navigation'
import { useEffect, useRef, useState } from 'react'

import { Button, EmptyState, SegmentedFilter } from '../../../components'
import { sheetsApi } from '../../../sheets'
import type { SheetDetail, SheetEvent } from '../../../sheets'
import { OfficeDeficiencies } from './OfficeDeficiencies'
import type { ProjectLifecycleState } from '../../../projects/lifecycle'
import { SheetPointCorrection } from '../../../field/evidence/SheetPointCorrection'
import SheetItems from './SheetItems'
import { PointCorrections, VoidedResults } from './PointHistory'
import { useSheetHistory } from './resultHistory'
import {
  FILTER_LABELS,
  failFirst,
  matches,
  MIN_POINTS_FOR_FILTER,
  useOpenDeficiencyPoints,
  type ItemFilter,
} from './itemFilter'
import { SheetPhotos } from './SheetPhotos'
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

/** 單項更正讀目前整張單用的版本：內業走專案單頁 API，不需要現場查核權。 */
const loadSheet = (id: string) => sheetsApi.get(id)

/** 僅載入目前分頁，避免查閱者讀取需要較高權限的紀錄。 */
export default function SheetPanel({
  sheet,
  tab,
  lifecycle = 'ACTIVE',
  userId = '',
  permissions = [],
  revealFirstOpen,
  onChanged,
  navigationGuard,
  onPhotoDirtyChange,
}: {
  sheet: SheetDetail
  tab: string
  lifecycle?: ProjectLifecycleState
  userId?: string
  /** 這個專案的有效權限碼；照片分頁依它決定唯讀或可編修。 */
  permissions?: readonly string[]
  /** 從頁首「處理缺失」進來：缺失分頁要捲到第一筆還沒改善的。 */
  revealFirstOpen?: boolean
  /** 缺失登記後，單頁的狀態與張數跟著更新。 */
  onChanged?: () => void | Promise<void>
  /** 照片編修沿用單頁的離頁保護。 */
  navigationGuard?: UnsavedNavigationGuard
  onPhotoDirtyChange?: (dirty: boolean) => void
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
  // 完成後的單項更正（SHT-R47：只改實測值、備註、不適用原因；判定與嚴重度不可改）。
  const [correcting, setCorrecting] = useState<string | null>(null)
  const [historyVersion, setHistoryVersion] = useState(0)
  const canCorrect =
    permissions.includes('inspection_task.correct') &&
    sheet.status === 'COMPLETED' &&
    lifecycle === 'ACTIVE'
  // 項目多時才給篩選（全部／不符合／不適用／待改善），預設不符合排前面。
  const [itemFilter, setItemFilter] = useState<ItemFilter>('all')
  const filterable = sheet.points.length >= MIN_POINTS_FOR_FILTER
  const openPoints = useOpenDeficiencyPoints(
    sheet.id,
    filterable &&
      tab === '' &&
      sheet.status === 'COMPLETED' &&
      sheet.deficiency.open > 0,
  )
  const history = useSheetHistory(
    sheet.id,
    permissions.includes('inspection_result.read_history') && tab === '',
    historyVersion,
  )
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
  // 完整照片檢視，依角色唯讀或可編修；查閱人員也看得到（P05）。
  if (tab === 'photos')
    return (
      <SheetPhotos
        navigationGuard={navigationGuard}
        onPhotoDirtyChange={onPhotoDirtyChange}
        sheet={sheet}
        lifecycle={lifecycle}
        permissions={permissions}
      />
    )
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
  const shown = filterable
    ? failFirst(sheet.points).filter((p) => matches(p, itemFilter, openPoints))
    : sheet.points
  const correctingPoint = sheet.points.find((p) => p.point_id === correcting)
  return (
    <>
      {filterable && (
        <SegmentedFilter
          label="檢查項目篩選"
          value={itemFilter}
          onChange={setItemFilter}
          options={(Object.keys(FILTER_LABELS) as ItemFilter[]).map(
            (value) => ({
              value,
              label: FILTER_LABELS[value],
              count: sheet.points.filter((p) => matches(p, value, openPoints))
                .length,
            }),
          )}
        />
      )}
      {shown.length === 0 ? (
        <>
          <h2>檢查項目</h2>
          <p>沒有符合「{FILTER_LABELS[itemFilter]}」的檢查項目。</p>
        </>
      ) : (
        <SheetItems
          points={shown}
          pointDetail={(point) => (
            <PointCorrections point={point} history={history.history} />
          )}
          pointExtras={(point) => (
            <>
              {canCorrect && point.result && !point.needs_refill && (
                <div className="sheet-item-actions">
                  <Button
                    variant="secondary"
                    aria-label={`更正第 ${point.sequence} 項：${point.title}`}
                    onClick={() => setCorrecting(point.point_id)}
                  >
                    更正這一項
                  </Button>
                </div>
              )}
            </>
          )}
        />
      )}
      <VoidedResults
        points={sheet.points}
        history={history.history}
        failed={Boolean(history.failure)}
        onRetry={history.reload}
      />
      {correctingPoint?.result && (
        <SheetPointCorrection
          sheetId={sheet.id}
          sheetName={sheet.name}
          reportNumbers={sheet.report_refs.map((report) => report.number)}
          point={correctingPoint}
          loadSheet={loadSheet}
          onCancel={() => setCorrecting(null)}
          onSaved={() => {
            setCorrecting(null)
            setHistoryVersion((n) => n + 1)
            onChanged?.()
          }}
        />
      )}
    </>
  )
}
