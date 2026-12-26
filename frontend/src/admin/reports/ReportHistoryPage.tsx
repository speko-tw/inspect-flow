import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { Badge } from '../../ui/Badge'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { HttpError } from '../../http'
import { Notice } from '../../ui/Notice'
import { reportStatusPresentation } from './format'
import {
  fetchReportEvents,
  getReport,
  reportLetter,
  reportHistory,
  voidReportEvent,
  previewDownloadUrl,
  type ReportEvent,
  type ReportVersion,
} from './api'
import './ReportHistoryPage.css'

type Audience = ReportEvent['audience']
type EventPage = { items: ReportEvent[]; next_cursor: string | null }

const EVENT_NAMES: Record<string, string> = {
  SENT: '已送出',
  OWNER_ACCEPTED: '業主接受',
  OWNER_REJECTED: '業主不接受',
  PAPER_RETURNED: '紙本退回',
  EVENT_VOIDED: '作廢登記',
  CREATED: '建立報告',
  REVISION_STARTED: '開始更正',
  REVISION_CANCELLED: '取消草稿',
  ISSUED: '核發報告',
}

function taipeiTime(value: string): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value))
}

function compactTaipeiTime(value: string): string {
  return taipeiTime(value).replace(/^\d{4}\//, '')
}

function deniedError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === 403,
  )
}

function orderedEvents(events: ReportEvent[]): ReportEvent[] {
  const voids = new Map<string, ReportEvent>()
  for (const event of events) {
    if (event.kind === 'EVENT_VOIDED' && event.void_of_event_id) {
      voids.set(event.void_of_event_id, event)
    }
  }
  const ordered: ReportEvent[] = []
  for (const event of events) {
    if (event.kind === 'EVENT_VOIDED') continue
    ordered.push(event)
    const voidEvent = voids.get(event.id)
    if (voidEvent) ordered.push(voidEvent)
  }
  for (const event of events) {
    if (event.kind === 'EVENT_VOIDED' && !event.void_of_event_id) {
      ordered.push(event)
    }
  }
  for (const event of events) {
    if (
      event.kind === 'EVENT_VOIDED' &&
      event.void_of_event_id &&
      !events.some((candidate) => candidate.id === event.void_of_event_id)
    ) {
      ordered.push(event)
    }
  }
  return ordered
}

/** RPT-R36：呈現分頁的對外版次與內部更正紀錄。 */
export default function ReportHistoryPage() {
  const { projectId = '', reportId = '' } = useParams()
  const [pages, setPages] = useState<Record<Audience, EventPage>>({
    EXTERNAL: { items: [], next_cursor: null },
    INTERNAL: { items: [], next_cursor: null },
  })
  const [loading, setLoading] = useState<Record<Audience, boolean>>({
    EXTERNAL: true,
    INTERNAL: true,
  })
  const [errors, setErrors] = useState<Record<Audience, boolean>>({
    EXTERNAL: false,
    INTERNAL: false,
  })
  const [denied, setDenied] = useState(false)
  const [retry, setRetry] = useState(0)
  const epoch = useRef(0)
  const [report, setReport] = useState<Awaited<
    ReturnType<typeof getReport>
  > | null>(null)
  const [legacyVersions, setLegacyVersions] = useState<ReportVersion[]>([])
  const [voidTarget, setVoidTarget] = useState<ReportEvent | null>(null)
  const [voidNote, setVoidNote] = useState('')
  const [voidError, setVoidError] = useState('')

  useEffect(() => {
    const requestEpoch = ++epoch.current
    setPages({
      EXTERNAL: { items: [], next_cursor: null },
      INTERNAL: { items: [], next_cursor: null },
    })
    setLoading({ EXTERNAL: true, INTERNAL: true })
    setErrors({ EXTERNAL: false, INTERNAL: false })
    setDenied(false)
    setReport(null)
    setLegacyVersions([])
    getReport(projectId, reportId)
      .then((result) => {
        if (epoch.current === requestEpoch) setReport(result)
      })
      .catch((error: unknown) => {
        if (epoch.current === requestEpoch && deniedError(error))
          setDenied(true)
      })
    for (const audience of ['EXTERNAL', 'INTERNAL'] as const) {
      fetchReportEvents(projectId, reportId, { audience })
        .then((page) => {
          if (epoch.current === requestEpoch) {
            setPages((current) => ({ ...current, [audience]: page }))
          }
        })
        .catch((error: unknown) => {
          if (epoch.current !== requestEpoch) return
          if (
            audience === 'INTERNAL' &&
            error instanceof HttpError &&
            (error.status === 404 || error.status === 405)
          ) {
            reportHistory(projectId, reportId)
              .then((history) => {
                if (epoch.current === requestEpoch) {
                  setLegacyVersions(history.items)
                }
              })
              .catch(() => {
                if (epoch.current === requestEpoch) {
                  setErrors((current) => ({ ...current, INTERNAL: true }))
                }
              })
              .finally(() => {
                if (epoch.current === requestEpoch) {
                  setLoading((current) => ({ ...current, INTERNAL: false }))
                }
              })
            return
          }
          setErrors((current) => ({ ...current, [audience]: true }))
          if (deniedError(error)) setDenied(true)
        })
        .finally(() => {
          if (epoch.current === requestEpoch) {
            setLoading((current) => ({ ...current, [audience]: false }))
          }
        })
    }
    return () => {
      epoch.current += 1
    }
  }, [projectId, reportId, retry])

  async function loadMore(audience: Audience) {
    const requestEpoch = epoch.current
    const cursor = pages[audience].next_cursor
    if (!cursor || loading[audience]) return
    setLoading((current) => ({ ...current, [audience]: true }))
    setErrors((current) => ({ ...current, [audience]: false }))
    try {
      const page = await fetchReportEvents(projectId, reportId, {
        audience,
        cursor,
      })
      if (epoch.current !== requestEpoch) return
      setPages((current) => ({
        ...current,
        [audience]: {
          items: [...current[audience].items, ...page.items],
          next_cursor: page.next_cursor,
        },
      }))
    } catch (error: unknown) {
      if (epoch.current !== requestEpoch) return
      setErrors((current) => ({ ...current, [audience]: true }))
      if (deniedError(error)) setDenied(true)
    } finally {
      if (epoch.current === requestEpoch) {
        setLoading((current) => ({ ...current, [audience]: false }))
      }
    }
  }

  async function confirmVoid() {
    if (!voidTarget || !voidNote.trim()) {
      setVoidError('請填寫作廢原因。')
      return
    }
    setVoidError('')
    try {
      await voidReportEvent(
        projectId,
        voidTarget.report_id ?? reportId,
        voidTarget.id,
        voidNote.trim(),
      )
      setVoidTarget(null)
      setVoidNote('')
      setRetry((value) => value + 1)
    } catch (error: unknown) {
      if (
        error instanceof HttpError &&
        error.code === 'report.void_blocked_by_later_issue'
      ) {
        setVoidError('登記之後已核發了新的版本，不能作廢。')
      } else if (
        error instanceof HttpError &&
        error.code === 'report.void_blocked_by_dependents'
      ) {
        setVoidError('請先作廢依附的回覆或退回。')
      } else {
        setVoidError('作廢登記失敗，請重新載入後再試。')
      }
    }
  }

  function section(
    audience: Audience,
    title: string,
    subtitle: string,
    empty: string,
  ) {
    const page = pages[audience]
    return (
      <section className="report-history-card">
        <h2>{title}</h2>
        <p>{subtitle}</p>
        {errors[audience] && (
          <Notice variant="error">紀錄讀不到，請重新載入。</Notice>
        )}
        {page.items.length === 0 ? (
          loading[audience] ? (
            <p>正在讀取紀錄…</p>
          ) : errors[audience] ? null : (
            <p>{empty}</p>
          )
        ) : (
          <div
            className="report-history-events"
            role="table"
            aria-label={`${title}紀錄`}
          >
            <div className="report-history-table-head" role="row">
              <span role="columnheader">時間</span>
              <span role="columnheader">事件</span>
              <span role="columnheader">誰</span>
              <span role="columnheader">原因或業主意見</span>
              <span role="columnheader">檔案／操作</span>
            </div>
            <ol role="rowgroup">
              {orderedEvents(page.items).map((event) => (
                <li key={event.id} role="row">
                  <time data-label="時間" role="cell">
                    {taipeiTime(event.created_at)}
                  </time>
                  <div data-label="事件" role="cell">
                    <strong
                      className={event.voided ? 'report-history-voided' : ''}
                    >
                      {EVENT_NAMES[event.kind] ?? event.kind}
                    </strong>
                    {event.letter && <span>版次 {event.letter}</span>}
                    {event.send_no != null && (
                      <span>第 {event.send_no} 次送出</span>
                    )}
                    {audience === 'INTERNAL' && event.preview_no != null && (
                      <span>預覽 {event.preview_no}</span>
                    )}
                  </div>
                  <span data-label="誰" role="cell">
                    {event.actor_name ?? '—'}
                  </span>
                  <div
                    data-label="原因或業主意見"
                    role="cell"
                    className="report-history-note"
                  >
                    {event.voided && <span>已作廢</span>}
                    {event.kind === 'EVENT_VOIDED' &&
                      event.void_of_event_id && (
                        <p>作廢登記原因：{event.note ?? '未提供原因'}</p>
                      )}
                    {event.kind !== 'EVENT_VOIDED' && event.note && (
                      <p>{event.note}</p>
                    )}
                  </div>
                  <div
                    data-label="檔案／操作"
                    role="cell"
                    className="report-history-actions"
                  >
                    {event.file?.downloadable && event.file.name && (
                      <a
                        className="report-history-file"
                        href={previewDownloadUrl(
                          `/api/v1/projects/${projectId}/reports/` +
                            `${event.report_id ?? reportId}/issued.` +
                            (event.file.name.endsWith('.docx')
                              ? 'docx'
                              : 'pdf'),
                        )}
                        title={event.file.name}
                        aria-label={`看檔案：${event.file.name}`}
                      >
                        <span aria-hidden="true">↓</span>
                      </a>
                    )}
                    {report?.can_issue &&
                      audience === 'EXTERNAL' &&
                      [
                        'SENT',
                        'OWNER_ACCEPTED',
                        'OWNER_REJECTED',
                        'PAPER_RETURNED',
                      ].includes(event.kind) &&
                      !event.voided && (
                        <button
                          type="button"
                          onClick={() => {
                            setVoidTarget(event)
                            setVoidNote('')
                            setVoidError('')
                          }}
                          aria-label="作廢這筆登記"
                          title="作廢這筆登記"
                        >
                          ⊘
                        </button>
                      )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        {page.next_cursor && (
          <button
            type="button"
            disabled={loading[audience]}
            onClick={() => void loadMore(audience)}
          >
            載入更多
          </button>
        )}
      </section>
    )
  }

  if (denied)
    return (
      <main className="report-history-page">
        <Notice variant="error">你沒有查看這一頁的權限</Notice>
      </main>
    )

  const currentLetter =
    report?.current_revision_label ??
    report?.numbering?.letter ??
    (report ? reportLetter(report) : undefined)
  const summaryTime = report?.sent_on || report?.issued_at
  const statusPresentation = report ? reportStatusPresentation(report) : null

  return (
    <main className="report-history-page">
      <Link to={`/projects/${projectId}/reports/${reportId}`}>← 返回報告</Link>
      <div className="report-history-heading">
        <div>
          <h2>版次與更正紀錄</h2>
          <p>
            <span>{report?.name ?? '報告'}</span>（
            <bdi className="report-history-document-number">
              {report?.document_number ?? ''}
            </bdi>
            ）
          </p>
        </div>
        {statusPresentation && (
          <Badge variant={statusPresentation.variant}>
            {statusPresentation.label}
          </Badge>
        )}
      </div>
      {currentLetter && (
        <section className="report-history-card" aria-label="報告概要">
          <dl className="report-history-summary">
            <div>
              <dt>現行版次</dt>
              <dd>{currentLetter}</dd>
            </div>
            <div>
              <dt>送出次數</dt>
              <dd>
                {(report?.numbering?.send_no ?? report?.send_no)
                  ? `第 ${report?.numbering?.send_no ?? report?.send_no} 次送出`
                  : '還沒送出'}
              </dd>
            </div>
            <div>
              <dt>時間</dt>
              <dd>
                {summaryTime ? (
                  <time dateTime={summaryTime} title={taipeiTime(summaryTime)}>
                    <span className="report-history-time-full">
                      {taipeiTime(summaryTime)}
                    </span>
                    <span className="report-history-time-compact">
                      {compactTaipeiTime(summaryTime)}
                    </span>
                  </time>
                ) : (
                  '尚未核發'
                )}
              </dd>
            </div>
          </dl>
          {report?.has_working_revision && (
            <p className="report-history-working">
              新版編輯中：版次{' '}
              {report?.working?.letter ?? (report && reportLetter(report))}
              ，待核發
            </p>
          )}
        </section>
      )}
      {section(
        'EXTERNAL',
        '對外版次',
        '什麼時候送出、業主怎麼回覆。',
        '還沒有送給業主。',
      )}
      {legacyVersions.length > 0 ? (
        <section className="report-history-card">
          <h2>內部更正與送出次數</h2>
          <p>目前後端尚未提供新版事件紀錄；以下顯示既有版次歷史。</p>
          <ol>
            {legacyVersions.map((version) => (
              <li key={version.report_id}>
                <strong>
                  {version.letter} 版次・{version.lifecycle}
                </strong>
                {version.issued_by_name && (
                  <span>{version.issued_by_name}</span>
                )}
                {version.issued_at && (
                  <time>{taipeiTime(version.issued_at)}</time>
                )}
                {version.revision_note && <p>{version.revision_note}</p>}
                {version.file_names?.pdf && (
                  <a
                    className="report-history-file"
                    aria-label={`看檔案：${version.file_names.pdf}`}
                    title={version.file_names.pdf}
                    href={previewDownloadUrl(
                      `/api/v1/projects/${projectId}/reports/` +
                        `${version.report_id}/issued.pdf`,
                    )}
                  >
                    <span aria-hidden="true">↓</span>
                  </a>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : (
        section(
          'INTERNAL',
          '內部更正與送出次數',
          '預覽 1、2、3 只在這裡看得到。換掉的舊檔也留在這裡。',
          '還沒有紀錄。',
        )
      )}
      <p>
        紀錄只會增加，不會改掉；誤登記請作廢那筆登記，
        原事件會保留並標「已作廢」。業主看不到這一頁。
      </p>
      <p className="report-history-timezone">時間皆為台北時間</p>
      {(errors.EXTERNAL || errors.INTERNAL) && (
        <button type="button" onClick={() => setRetry((value) => value + 1)}>
          重新載入
        </button>
      )}
      {voidTarget && (
        <ConfirmBox
          title="作廢這筆登記？"
          confirmLabel="確認作廢"
          onCancel={() => setVoidTarget(null)}
          onConfirm={confirmVoid}
          asForm
          noValidate
          confirmDisabled={!voidNote.trim()}
        >
          <p>
            {EVENT_NAMES[voidTarget.kind] ?? voidTarget.kind}・
            {taipeiTime(voidTarget.created_at)}
          </p>
          <p>
            原事件會保留並標「已作廢」；送出次數與版次字母會重新計算，
            進行中的新版預覽需要重新產生。
          </p>
          <label>
            原因（必填）
            <textarea
              required
              maxLength={2000}
              value={voidNote}
              onChange={(event) => setVoidNote(event.target.value)}
            />
          </label>
          {voidError && <Notice variant="error">{voidError}</Notice>}
        </ConfirmBox>
      )}
    </main>
  )
}
