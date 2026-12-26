import { useEffect, useState } from 'react'

import {
  Badge,
  BadgeRow,
  Button,
  EmptyState,
  InfoRow,
  keepTogether,
} from '../../../components'
import { deficienciesApi, sheetsApi } from '../../../sheets'
import type { DeficiencyOut, SheetDetail, SheetEvent } from '../../../sheets'
import {
  formatInspectionStandard,
  NUMERIC_CONDITIONS,
  type NumericCondition,
} from '../../../ui/inspectionStandard'
import { sheetError } from '../resources'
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
}: {
  sheet: SheetDetail
  tab: string
}) {
  const [events, setEvents] = useState<SheetEvent[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [deficiencies, setDeficiencies] = useState<DeficiencyOut[] | null>(
    null,
  )
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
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
          if (active) setError(sheetError(e))
        })
    if (tab === 'deficiencies')
      void deficienciesApi
        .list(sheet.id)
        .then((page) => {
          if (active) setDeficiencies(page.items)
        })
        .catch((e: unknown) => {
          if (active) setError(sheetError(e))
        })
    return () => {
      active = false
    }
  }, [tab, sheet.id, retry])
  async function more() {
    try {
      const page = await sheetsApi.events(sheet.id, { cursor })
      setEvents((old) => [...(old ?? []), ...page.items])
      setCursor(page.next_cursor)
    } catch (e) {
      setError(sheetError(e))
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
                  {new Date(e.occurred_at).toLocaleString('zh-TW')}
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
          {cursor && <Button onClick={() => void more()}>載入更多紀錄</Button>}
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
  // T34 共用處置分頁合併後，在此接入並沿用單張查驗單的權限。
  if (tab === 'deficiencies')
    return deficiencies ? (
      <>
        <h2>缺失與處置</h2>
        {!deficiencies.length && (
          <p>
            {sheet.status === 'COMPLETED'
              ? '沒有缺失。'
              : '完成查驗後，不符合的項目會在這裡登記處置。'}
          </p>
        )}
        {deficiencies
          .toSorted(
            (a, b) =>
              Number(a.state === 'IMPROVED') -
                Number(b.state === 'IMPROVED') ||
              (sheet.points.find((p) => p.point_id === a.point_id)?.sequence ??
                0) -
                (sheet.points.find((p) => p.point_id === b.point_id)
                  ?.sequence ?? 0) ||
              a.seq - b.seq,
          )
          .map((d) => (
            <section className="sheet-point" key={d.id}>
              <h3>
                {sheet.points.find((p) => p.point_id === d.point_id)?.title}
                （第 {d.seq} 處）
              </h3>
              <BadgeRow>
                <Badge>
                  {d.severity === 'SEVERE'
                    ? '嚴重'
                    : d.severity === 'MINOR'
                      ? '輕微'
                      : '一般'}
                </Badge>
                <Badge>
                  {d.state === 'OPEN'
                    ? '待處理'
                    : d.state === 'IMPROVING'
                      ? '改善中'
                      : '已改善'}
                </Badge>
              </BadgeRow>
              {d.place_note && <p>{d.place_note}</p>}
              <p>{d.description}</p>
              {d.follow_ups.map((f) => (
                <p key={f.id}>
                  {f.created_at.slice(0, 10)} {f.note}（{f.photos.length}{' '}
                  張改善照片）
                </p>
              ))}
            </section>
          ))}
      </>
    ) : (
      <EmptyState kind="loading" subject="缺失" />
    )
  return (
    <>
      <h2>檢查項目</h2>
      {sheet.points.map((p) => (
        <section key={p.point_id} className="sheet-point">
          <h3>
            {p.sequence}. {p.title}
          </h3>
          {p.instruction && <p>{p.instruction}</p>}
          <p>
            標準：
            {formatInspectionStandard({
              text_standard: p.text_standard,
              numeric_standard:
                p.numeric_standard &&
                NUMERIC_CONDITIONS.includes(p.numeric_standard.condition)
                  ? {
                      ...p.numeric_standard,
                      condition: p.numeric_standard
                        .condition as NumericCondition,
                      range_form:
                        p.numeric_standard.range_form === 'interval'
                          ? 'interval'
                          : 'tolerance',
                    }
                  : null,
              measurement_fields: p.measurement_fields.map((f) => ({
                id: f.field_id,
                unit: f.unit,
              })),
            })}
          </p>
          {p.result?.measurements.map((measurement) => {
            const field = p.measurement_fields.find(
              (candidate) => candidate.field_id === measurement.field_id,
            )
            const unit = measurement.unit ?? field?.unit
            return (
              <InfoRow
                key={measurement.field_id}
                label={`實測・${field?.name ?? '實測值'}`}
                value={keepTogether(
                  `${measurement.value}${unit ? ' ' + unit : ''}`,
                )}
              />
            )
          })}
          <BadgeRow>
            <Badge>
              {p.needs_refill
                ? '待重填'
                : p.result?.outcome === 'PASS'
                  ? '符合'
                  : p.result?.outcome === 'FAIL'
                    ? '不符合'
                    : p.result?.outcome === 'NA'
                      ? '不適用'
                      : '未填'}
            </Badge>
            {p.result?.outcome === 'FAIL' && p.result.severity && (
              <Badge>
                {p.result.severity === 'SEVERE'
                  ? '嚴重'
                  : p.result.severity === 'MINOR'
                    ? '輕微'
                    : '一般'}
              </Badge>
            )}
          </BadgeRow>
          {p.result?.outcome === 'NA' && (
            <p>
              {p.result.na_kind === 'NONE' ? '無此項目' : '應查但無法量測'}
              {p.result.na_reason && `：${p.result.na_reason}`}
            </p>
          )}
          {p.draft && <p>有暫存內容，還沒填齊。</p>}
          <p>
            照片 {p.photo_count} 張；至少 {p.min_photos} 張
          </p>
          {p.result?.comment && <p>{p.result.comment}</p>}
        </section>
      ))}
    </>
  )
}
