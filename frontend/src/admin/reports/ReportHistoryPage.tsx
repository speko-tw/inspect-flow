import {
  useProjectBreadcrumbLabel,
  useReportPrintCountChange,
} from '../projectHome/ProjectSectionShell'
import { getWorkflowSummary } from '../projectHome/api'
import { PageHeader } from '../../components/PageHeader'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { Card, DataTable, Button, NoBreak, RowActions } from '../../components'
import { Badge } from '../../ui/Badge'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { HttpError } from '../../http'
import { Notice } from '../../ui/Notice'
import { reportStatusPresentation, statusLabel } from './format'
import {
  fetchReportEvents,
  getReport,
  isReportViewer,
  reportLetter,
  reportHistory,
  nextReportLetter,
  voidReportEvent,
  previewDownloadUrl,
  type ReportEvent,
  type ReportVersion,
} from './api'
import { DeliveryModal } from './delivery/DeliveryModal'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { deliveryError, deliveryWriteFailure } from './delivery/types'
import { deliveryDeadline } from './delivery/ReportDeliverySection'
import './ReportHistoryPage.css'

type Audience = ReportEvent['audience']
type EventPage = { items: ReportEvent[]; next_cursor: string | null }
type VersionSendState = Pick<ReportVersion, 'sent_on' | 'lifecycle'>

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
  PRINT_READY: '標示可列印',
  SUPERSEDED: '已被新的那一份取代',
}

function taipeiTime(value: string): string {
  // 日曆日期沒有時刻，不可套時區補成 08:00。
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.replaceAll('-', '/')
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
  return (
    <ReportHistoryContent
      key={`${projectId}/${reportId}`}
      projectId={projectId}
      reportId={reportId}
    />
  )
}

/** 路由換報告時重新建立狀態，避免先呈現上一份的資料。 */
function ReportHistoryContent({
  projectId,
  reportId,
}: {
  projectId: string
  reportId: string
}) {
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
  const [reportLoadError, setReportLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const publishPrintCount = useReportPrintCountChange()
  useEffect(() => {
    let active = true
    getWorkflowSummary(projectId)
      .then((summary) => {
        if (active) publishPrintCount(summary.reports?.print_ready)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [projectId, retry, publishPrintCount])
  const epoch = useRef(0)
  const [report, setReport] = useState<Awaited<
    ReturnType<typeof getReport>
  > | null>(null)
  useProjectBreadcrumbLabel(
    report ? report.name?.trim() || report.document_number : '版次與更正紀錄',
  )
  const [legacyVersions, setLegacyVersions] = useState<ReportVersion[]>([])
  const [versionSendStates, setVersionSendStates] = useState<
    Record<string, VersionSendState>
  >({})
  const [voidTarget, setVoidTarget] = useState<ReportEvent | null>(null)
  const [voidNote, setVoidNote] = useState('')
  const [voidError, setVoidError] = useState('')
  const [voidBlocked, setVoidBlocked] = useState(false)
  const [voidSaved, setVoidSaved] = useState(false)
  const [voidBusy, setVoidBusy] = useState(false)
  const voidLock = useRef(false)
  const leave = useUnsavedNavigationGuard(
    Boolean(voidTarget && voidNote) || voidBusy,
  )

  useEffect(() => {
    const requestEpoch = ++epoch.current
    let historyRequest: ReturnType<typeof reportHistory> | null = null
    const loadVersionHistory = () => {
      historyRequest ??= reportHistory(projectId, reportId)
      return historyRequest
    }
    const setVersionDates = (
      items: Awaited<ReturnType<typeof reportHistory>>['items'],
    ) => {
      if (epoch.current !== requestEpoch) return
      setVersionSendStates(
        items.reduce<Record<string, VersionSendState>>((states, version) => {
          states[version.report_id] = {
            sent_on: version.sent_on ?? null,
            lifecycle: version.lifecycle,
          }
          return states
        }, {}),
      )
    }
    getReport(projectId, reportId)
      .then((result) => {
        if (epoch.current === requestEpoch) {
          setReport(result)
          setReportLoadError(false)
          if (isReportViewer(result)) setDenied(true)
        }
      })
      .catch((error: unknown) => {
        if (epoch.current === requestEpoch) {
          if (deniedError(error)) setDenied(true)
          else setReportLoadError(true)
        }
      })
    for (const audience of ['EXTERNAL', 'INTERNAL'] as const) {
      fetchReportEvents(projectId, reportId, { audience })
        .then((page) => {
          if (epoch.current === requestEpoch) {
            setPages((current) => ({ ...current, [audience]: page }))
            if (audience === 'EXTERNAL') {
              void loadVersionHistory()
                .then((history) => setVersionDates(history.items))
                .catch(() => undefined)
            }
          }
        })
        .catch((error: unknown) => {
          if (epoch.current !== requestEpoch) return
          if (
            audience === 'INTERNAL' &&
            error instanceof HttpError &&
            (error.status === 404 || error.status === 405)
          ) {
            loadVersionHistory()
              .then((history) => {
                if (epoch.current === requestEpoch) {
                  setLegacyVersions(history.items)
                  setVersionDates(history.items)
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

  // 重讀前移除舊資料，載入期間不提供舊紀錄的作廢入口。
  function reloadHistory() {
    setPages({
      EXTERNAL: { items: [], next_cursor: null },
      INTERNAL: { items: [], next_cursor: null },
    })
    setLoading({ EXTERNAL: true, INTERNAL: true })
    setErrors({ EXTERNAL: false, INTERNAL: false })
    setDenied(false)
    setReport(null)
    setReportLoadError(false)
    setLegacyVersions([])
    setVersionSendStates({})
    setVoidBlocked(false)
    setRetry((value) => value + 1)
  }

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
    if (voidLock.current || voidBlocked) return
    voidLock.current = true
    setVoidBusy(true)
    setVoidError('')
    try {
      await deliveryDeadline(
        voidReportEvent(
          projectId,
          voidTarget.report_id ?? reportId,
          voidTarget.id,
          voidNote.trim(),
        ),
      )
      setVoidSaved(true)
      setVoidTarget(null)
      setVoidNote('')
      reloadHistory()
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
        const ids =
          (error.details as { event_ids?: string[] } | null)?.event_ids ?? []
        const hasPrint = [
          ...pages.INTERNAL.items,
          ...pages.EXTERNAL.items,
        ].some(
          (event) => event.kind === 'PRINT_READY' && ids.includes(event.id),
        )
        setVoidError(
          hasPrint
            ? '請先按「收回通知」，再作廢這筆登記'
            : '請先作廢依附的回覆或退回。',
        )
      } else if (
        error instanceof HttpError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        setVoidError(deliveryError(deliveryWriteFailure(error)))
        if (error.status === 409) reloadHistory()
      } else {
        setVoidError('作廢結果尚未確認，請重新載入確認，暫時不要再次作廢。')
        setVoidBlocked(true)
      }
    } finally {
      voidLock.current = false
      setVoidBusy(false)
    }
  }

  useEffect(() => {
    if (
      !voidSaved ||
      loading.EXTERNAL ||
      loading.INTERNAL ||
      errors.EXTERNAL ||
      errors.INTERNAL
    )
      return
    const timer = setTimeout(() => setVoidSaved(false), 5000)
    return () => clearTimeout(timer)
  }, [
    voidSaved,
    loading.EXTERNAL,
    loading.INTERNAL,
    errors.EXTERNAL,
    errors.INTERNAL,
  ])

  function section(
    audience: Audience,
    title: string,
    subtitle: string,
    empty: string,
  ) {
    const page: EventPage =
      audience === 'INTERNAL' && legacyVersions.length
        ? {
            items: legacyVersions.map((version) => ({
              id: version.report_id,
              report_id: version.report_id,
              kind: version.status === 'SUPERSEDED' ? 'SUPERSEDED' : 'ISSUED',
              audience: 'INTERNAL',
              letter: version.letter,
              created_at: version.issued_at ?? '',
              actor_name: version.issued_by_name ?? null,
              note: version.revision_note ?? null,
              file: {
                downloadable: Boolean(version.file_names?.pdf),
                name: version.file_names?.pdf ?? null,
              },
            })),
            next_cursor: null,
          }
        : pages[audience]
    return (
      <Card className="card-lines">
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
          <DataTable
            label={`${title}紀錄`}
            rows={orderedEvents(page.items)}
            rowKey={(event) => event.id}
            columns={[
              {
                key: 'time',
                label: '時間',
                card: 'meta',
                fit: true,
                render: (event) => (
                  <time className="report-history-event-time">
                    <NoBreak>
                      {(event.occurred_on ?? event.created_at)
                        ? taipeiTime(event.occurred_on ?? event.created_at)
                        : ''}
                    </NoBreak>
                    {event.occurred_on &&
                      /^\d{4}-\d{2}-\d{2}$/.test(event.occurred_on) && (
                        <small>登記時間：{taipeiTime(event.created_at)}</small>
                      )}
                  </time>
                ),
              },
              {
                key: 'event',
                label: '事件',
                card: 'title',
                render: (event) => (
                  <div className="report-history-event-summary">
                    <strong>
                      {event.voided ? (
                        <s>{EVENT_NAMES[event.kind] ?? event.kind}</s>
                      ) : (
                        (EVENT_NAMES[event.kind] ?? event.kind)
                      )}
                    </strong>
                    {event.voided && <span>已作廢</span>}
                    {event.letter && <NoBreak>版次 {event.letter}</NoBreak>}
                    {event.kind === 'PAPER_RETURNED' &&
                      !event.voided &&
                      event.letter && (
                        <NoBreak>
                          下一版改為版次 {nextReportLetter(event.letter)}
                        </NoBreak>
                      )}
                    {event.send_no != null &&
                      (() => {
                        const version = event.report_id
                          ? versionSendStates[event.report_id]
                          : undefined
                        if (version?.lifecycle === 'SUPERSEDED_UNSENT') {
                          return <NoBreak>未送出，已換掉</NoBreak>
                        }
                        const isKnownSent =
                          (event.kind === 'SENT' && !event.voided) ||
                          [
                            'OWNER_ACCEPTED',
                            'OWNER_REJECTED',
                            'PAPER_RETURNED',
                          ].includes(event.kind) ||
                          Boolean(version?.sent_on)
                        const isKnownUnsent = version?.sent_on === null
                        if (!isKnownSent && !isKnownUnsent) return null
                        return (
                          <NoBreak>
                            {isKnownSent ? '第' : '預定第'} {event.send_no}{' '}
                            次送出
                          </NoBreak>
                        )
                      })()}
                    {audience === 'INTERNAL' && event.preview_no != null && (
                      <NoBreak>預覽 {event.preview_no}</NoBreak>
                    )}
                  </div>
                ),
              },
              {
                key: 'actor',
                label: '誰',
                card: 'meta',
                render: (event) => event.actor_name,
              },
              {
                key: 'note',
                label: '原因或業主意見',
                card: 'note',
                render: (event) => (
                  <div className="card-lines">
                    {event.kind === 'PRINT_READY' && event.expires_on && (
                      <p>有效到 {taipeiTime(event.expires_on)} 為止</p>
                    )}
                    {event.note && (
                      <p>
                        {event.kind === 'EVENT_VOIDED'
                          ? `作廢登記原因：${event.note}`
                          : event.note}
                      </p>
                    )}
                    {event.responder_name && (
                      <p>誰回覆：{event.responder_name}</p>
                    )}
                    {event.reply_channel && (
                      <p>
                        怎麼回覆：
                        {
                          {
                            EMAIL: '信件',
                            MESSAGE: '訊息',
                            PHONE: '電話',
                            IN_PERSON: '當面',
                          }[event.reply_channel]
                        }
                      </p>
                    )}
                  </div>
                ),
              },
              {
                key: 'file',
                fit: true,
                label: '檔案',
                card: 'action',
                render: (event) =>
                  event.file?.downloadable && event.file.name ? (
                    <RowActions>
                      <a
                        className="btn btn-secondary"
                        title={event.file.name}
                        aria-label={`看檔案：${event.file.name}`}
                        href={previewDownloadUrl(
                          `/api/v1/projects/${projectId}/reports/` +
                            `${event.report_id ?? reportId}/issued.` +
                            (event.file.name.endsWith('.docx')
                              ? 'docx'
                              : 'pdf'),
                        )}
                      >
                        看檔案
                      </a>
                    </RowActions>
                  ) : null,
              },
              {
                key: 'action',
                fit: true,
                label: '操作',
                card: 'action',
                render: (event) =>
                  report?.viewer_project_role === 'manager' &&
                  Boolean(
                    report.print_action ||
                    report.can_issue ||
                    report.can_revise,
                  ) &&
                  [
                    'SENT',
                    'OWNER_ACCEPTED',
                    'OWNER_REJECTED',
                    'PAPER_RETURNED',
                    'PRINT_READY',
                  ].includes(event.kind) &&
                  !event.voided ? (
                    <RowActions>
                      <Button
                        disabled={voidBlocked}
                        variant="danger"
                        className="report-history-void btn-sm"
                        onClick={() => {
                          setVoidTarget(event)
                          setVoidNote(
                            event.kind === 'PRINT_READY' ? '按錯了' : '',
                          )
                          setVoidError('')
                          setVoidBlocked(false)
                        }}
                      >
                        {event.kind === 'PRINT_READY'
                          ? '收回通知'
                          : '作廢這筆登記'}
                      </Button>
                    </RowActions>
                  ) : null,
              },
            ]}
          />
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
      </Card>
    )
  }

  if (denied)
    return (
      <section className="card-list">
        <Notice variant="error">你沒有查看這一頁的權限</Notice>
      </section>
    )

  if (reportLoadError)
    return (
      <Notice variant="error">
        紀錄讀不到，請重新載入。
        <Button onClick={reloadHistory}>重新載入</Button>
      </Notice>
    )

  if (!report) return <Notice variant="info">正在確認查看權限…</Notice>

  const currentLetter =
    report?.current_revision_label ??
    report?.numbering?.letter ??
    (report ? reportLetter(report) : undefined)
  const thisLetter = report?.numbering?.letter ?? report?.letter
  const sendNo = report?.numbering?.send_no ?? report?.send_no
  const summaryTime = report?.sent_on || report?.issued_at
  const sendSummary =
    report?.lifecycle === 'SUPERSEDED_UNSENT'
      ? '未送出，已換掉'
      : report?.sent_on
        ? sendNo
          ? `第 ${sendNo} 次送出`
          : '已送出'
        : sendNo
          ? `預定第 ${sendNo} 次送出，尚未送出`
          : '還沒送出'
  const statusPresentation = report ? reportStatusPresentation(report) : null

  return (
    <section className="card-list">
      <Link to={`/projects/${projectId}/reports/${reportId}`}>← 返回報告</Link>
      <PageHeader
        title="版次與更正紀錄"
        action={
          statusPresentation && (
            <Badge variant={statusPresentation.variant}>
              {statusPresentation.label}
            </Badge>
          )
        }
      />
      <p className="card-name">
        {report?.name ?? '報告'}（
        <NoBreak>{report?.document_number ?? ''}</NoBreak>）
      </p>
      {currentLetter && (
        <Card className="card-lines" role="region" aria-label="報告概要">
          <p className="meta-data">
            <NoBreak>
              <span>現行版次</span> <strong>{currentLetter}</strong>
            </NoBreak>
            {'　'}
            <NoBreak>
              <span>本份版次</span> <strong>{thisLetter ?? '未提供'}</strong>
            </NoBreak>
            {'　'}
            <NoBreak>
              <span>本份送出狀態</span> <strong>{sendSummary}</strong>
            </NoBreak>
            {summaryTime && (
              <>
                {'　'}
                <NoBreak>
                  <span>{report?.sent_on ? '送出日期' : '核發時間'}</span>{' '}
                  <time dateTime={summaryTime} title={taipeiTime(summaryTime)}>
                    {taipeiTime(summaryTime)}
                  </time>
                </NoBreak>
              </>
            )}
          </p>
          {report?.has_working_revision && (
            <p>
              新版編輯中：版次{' '}
              {report?.working?.letter ?? (report && reportLetter(report))}
              {report?.working?.status
                ? `，${statusLabel(report.working)}`
                : ''}
            </p>
          )}
        </Card>
      )}
      {section(
        'EXTERNAL',
        '對外版次',
        '什麼時候送出、業主怎麼回覆。',
        '還沒有對外紀錄。',
      )}
      {section(
        'INTERNAL',
        '內部更正與送出次數',
        legacyVersions.length
          ? '目前顯示既有版次紀錄。'
          : '預覽 1、2、3 只在這裡看得到。換掉的舊檔也留在這裡。',
        '還沒有紀錄。',
      )}

      <p>
        {'紀錄只會增加，不會改掉；誤登記請作廢那筆登記，' +
          '原事件會保留並標「已作廢」。業主看不到這一頁。'}
      </p>
      <p className="text-note">時間皆為台北時間</p>
      {(errors.EXTERNAL || errors.INTERNAL || voidBlocked) && (
        <button type="button" onClick={reloadHistory}>
          重新載入
        </button>
      )}
      {voidSaved && (
        <Notice
          variant={errors.EXTERNAL || errors.INTERNAL ? 'warning' : 'success'}
        >
          {errors.EXTERNAL || errors.INTERNAL
            ? '作廢已送達，但紀錄尚未更新，請重新載入。'
            : '已作廢這筆登記，紀錄正在更新。'}
        </Notice>
      )}
      {voidBlocked && !voidTarget && (
        <Notice variant="warning">
          作廢結果尚未確認，請重新載入確認，暫時不要再次作廢。
        </Notice>
      )}
      {voidTarget && (
        <DeliveryModal>
          <UnsavedLeaveBox guard={leave} />
          <ConfirmBox
            modal
            role="dialog"
            variant={voidTarget.kind === 'PRINT_READY' ? 'neutral' : 'danger'}
            title={
              voidTarget.kind === 'PRINT_READY'
                ? '收回通知？'
                : '作廢這筆登記？'
            }
            confirmLabel={
              voidTarget.kind === 'PRINT_READY' ? '確認收回' : '確認作廢'
            }
            onCancel={() => setVoidTarget(null)}
            onConfirm={confirmVoid}
            asForm
            noValidate
            busy={voidBusy}
            confirmDisabled={voidBlocked || !voidNote.trim()}
          >
            <p>
              {EVENT_NAMES[voidTarget.kind] ?? voidTarget.kind}・
              {taipeiTime(voidTarget.occurred_on ?? voidTarget.created_at)}
            </p>
            {voidTarget.kind === 'PRINT_READY' ? (
              <p>清單不再標示可列印。已經印出的紙本請另外收回。</p>
            ) : (
              <p>
                原事件會保留並標「已作廢」；送出次數與版次字母會重新計算，進行中的新版預覽需要重新產生。
              </p>
            )}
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
        </DeliveryModal>
      )}
    </section>
  )
}
