import { deliveryWriteFailure } from './types'
import { ReportPrintPanel, type PrintNotice } from './ReportPrintPanel'
import type { PrintPanelRenderer } from './types'
import { useEffect, useState } from 'react'
import * as api from '../api'
import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
import { HttpError } from '../../../http'
import { ReportDeliveryPanel } from './ReportDeliveryPanel'
import type { DeliveryReport, EventInput } from './types'

/** 逾時只中止等待；請求仍可能成功，因此呼叫端必須封鎖重複寫入。 */
export async function deliveryDeadline<T>(
  work: Promise<T>,
  timeoutMs = 15000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('result_unknown')),
          timeoutMs,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** 已確認寫入與讀取失敗分開回報；不得把成功的寫入再次送出。 */
export async function saveDeliveryEvent(
  projectId: string,
  reportId: string,
  input: EventInput,
): Promise<api.ReportDetail> {
  try {
    await deliveryDeadline(api.registerReportEvent(projectId, reportId, input))
  } catch (error) {
    if (
      error instanceof HttpError &&
      error.status >= 400 &&
      error.status < 500
    ) {
      throw deliveryWriteFailure(error)
    }
    throw new Error('result_unknown', { cause: error })
  }
  try {
    return await deliveryDeadline(api.getReport(projectId, reportId))
  } catch (error) {
    throw new Error('saved_read_failed', { cause: error })
  }
}

/** 到期日優先採正式動作契約；唯讀角色由公開登記日加規格14天。 */
export function reportPrintNotice(
  detail: api.ReportDetail,
): PrintNotice | null {
  let expiresOn = detail.print_action?.expires_on
  if (
    !expiresOn &&
    detail.print_ready_on &&
    /^\d{4}-\d{2}-\d{2}$/.test(detail.print_ready_on)
  ) {
    const day = new Date(`${detail.print_ready_on}T00:00:00Z`)
    day.setUTCDate(day.getUTCDate() + 14)
    expiresOn = day.toISOString().slice(0, 10)
  }
  return expiresOn
    ? { markedOn: detail.print_ready_on ?? '', expiresOn }
    : null
}

/** /與 共用同一份報告；最近送出資格只讀伺服器歷程。 */
export function ReportDeliverySection({
  detail,
  printPanel,
  projectId,
  archived,
  prioritizeWorkingDraft = false,
  onChanged,
}: {
  detail: api.ReportDetail
  printPanel?: PrintPanelRenderer
  projectId: string
  archived: boolean
  prioritizeWorkingDraft?: boolean
  onChanged: (latest?: api.ReportDetail) => void
}) {
  const [uncertain, setUncertain] = useState(false)
  const [conflictMessage, setConflictMessage] = useState('')
  const [latestSent, setLatestSent] = useState<string | null>(null)
  const [historyReady, setHistoryReady] = useState(false)
  const [historyOwner, setHistoryOwner] = useState('')
  const [historyError, setHistoryError] = useState(false)
  const [paperReturnNoteState, setPaperReturnNoteState] = useState<{
    reportId: string
    returnedOn: string
    note: string | null
  } | null>(null)
  const [paperReturnNoteErrorState, setPaperReturnNoteErrorState] = useState<{
    reportId: string
    returnedOn: string
  } | null>(null)
  const [returnNoteRetry, setReturnNoteRetry] = useState(0)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    deliveryDeadline(api.reportHistory(projectId, detail.id))
      .then((history) => {
        if (!active) return
        const latest = history.items
          .filter((row) => row.sent_on)
          .sort((a, b) => b.revision - a.revision)[0]
        setLatestSent(latest?.report_id ?? null)
        setHistoryError(false)
        setHistoryReady(true)
        setHistoryOwner(detail.id)
      })
      .catch(() => {
        if (active) {
          setHistoryReady(false)
          setHistoryError(true)
        }
      })
    return () => {
      active = false
    }
  }, [projectId, detail.id, detail.sent_on, retry])
  useEffect(() => {
    if (!detail.paper_returned_on || !detail.can_read_history) return
    let active = true
    async function readReturnNote() {
      let cursor: string | undefined
      while (active) {
        const page = await deliveryDeadline(
          api.fetchReportEvents(projectId, detail.id, {
            audience: 'EXTERNAL',
            cursor,
          }),
        )
        const returned = page.items.find(
          (event) =>
            event.kind === 'PAPER_RETURNED' &&
            !event.voided &&
            event.occurred_on === detail.paper_returned_on,
        )
        if (returned || !page.next_cursor) {
          if (active) {
            setPaperReturnNoteState({
              reportId: detail.id,
              returnedOn: detail.paper_returned_on!,
              note: returned?.note?.trim() || null,
            })
            setPaperReturnNoteErrorState(null)
          }
          return
        }
        cursor = page.next_cursor
      }
    }
    void readReturnNote().catch(() => {
      if (active) {
        setPaperReturnNoteErrorState({
          reportId: detail.id,
          returnedOn: detail.paper_returned_on!,
        })
      }
    })
    return () => {
      active = false
    }
  }, [
    projectId,
    detail.id,
    detail.paper_returned_on,
    detail.can_read_history,
    returnNoteRetry,
  ])
  const paperReturnNote =
    detail.can_read_history &&
    paperReturnNoteState?.reportId === detail.id &&
    paperReturnNoteState.returnedOn === detail.paper_returned_on
      ? paperReturnNoteState.note
      : null
  const paperReturnNoteError = Boolean(
    detail.can_read_history &&
    paperReturnNoteErrorState?.reportId === detail.id &&
    paperReturnNoteErrorState.returnedOn === detail.paper_returned_on,
  )
  const qualificationReady = historyReady && historyOwner === detail.id
  const report: DeliveryReport = {
    id: detail.id,
    name: detail.name ?? detail.document_number,
    document_number: detail.document_number,
    letter: api.reportLetter(detail),
    next_letter: api.nextReportLetter(api.reportLetter(detail)),
    send_no: detail.numbering?.send_no ?? detail.send_no ?? 1,
    issued_on: detail.issued_at
      ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(
          new Date(detail.issued_at),
        )
      : '',
    sent_on: detail.sent_on ?? null,
    status: detail.status === 'SUPERSEDED' ? 'SUPERSEDED' : 'ISSUED',
    lifecycle: detail.lifecycle ?? 'CURRENT',
    is_latest_sent: qualificationReady && latestSent === detail.id,
    latest_sent_href: latestSent
      ? `/projects/${projectId}/reports/${latestSent}`
      : `/projects/${projectId}/reports`,
    owner_response: detail.owner_response ?? null,
    paper_returned_on: detail.paper_returned_on ?? null,
    paper_return_note: paperReturnNote,
  }
  async function handleFailure(error: unknown) {
    if (error instanceof HttpError && error.status === 409) {
      setHistoryReady(false)
      setRetry((value) => value + 1)
      try {
        const latest = await deliveryDeadline(
          api.getReport(projectId, detail.id),
        )
        onChanged(latest)
        if (error.code?.endsWith('_already_registered')) {
          let actor = error.code.includes('response_')
            ? latest.owner_response?.actor_name
            : error.code.includes('send_')
              ? latest.sent_by_name
              : null
          if (!actor) {
            try {
              const history = await deliveryDeadline(
                api.fetchReportEvents(projectId, detail.id, {
                  audience: error.code.includes('print_ready')
                    ? 'INTERNAL'
                    : 'EXTERNAL',
                }),
              )
              actor = history.items.find(
                (event) =>
                  !event.voided &&
                  (error.code?.includes('print_ready')
                    ? event.kind === 'PRINT_READY'
                    : error.code?.includes('paper_return')
                      ? event.kind === 'PAPER_RETURNED'
                      : event.kind === 'SENT'),
              )?.actor_name
            } catch {
              /* 最新報告已更新；歷程讀不到時不捏造登記人。 */
            }
          }
          setConflictMessage(
            actor
              ? `${actor}已登記，已重新讀取最新資料。`
              : '這份已登記，已重新讀取最新資料。',
          )
        }
      } catch {
        setUncertain(true)
      }
    }
    if (!(
      error instanceof HttpError &&
      error.status >= 400 &&
      error.status < 500
    ))
      setUncertain(true)
  }
  async function write(input: EventInput) {
    try {
      return await saveDeliveryEvent(projectId, detail.id, input)
    } catch (error) {
      const cause = error instanceof Error ? error.cause : error
      await handleFailure(cause)
      throw error
    }
  }
  return (
    <>
      {conflictMessage && <Notice variant="warning">{conflictMessage}</Notice>}
      {detail.sent_on && !qualificationReady && (
        <Notice variant={historyError ? 'error' : 'info'}>
          {historyError
            ? '送出資格讀不到，請重新載入。'
            : '正在確認最近送出的版本…'}
          {historyError && (
            <Button
              onClick={() => {
                setHistoryError(false)
                setHistoryReady(false)
                setRetry((value) => value + 1)
              }}
            >
              重新載入
            </Button>
          )}
        </Notice>
      )}
      {uncertain && (
        <Notice variant="warning">
          登記結果需要重新確認，暫時不要再登記。
          <Button
            onClick={async () => {
              try {
                const latest = await deliveryDeadline(
                  api.getReport(projectId, detail.id),
                )
                onChanged(latest)
                setUncertain(false)
              } catch {
                /* 保留禁止重送，直到真的讀到最新資料。 */
              }
            }}
          >
            重新載入確認
          </Button>
        </Notice>
      )}
      <ReportDeliveryPanel
        embedded
        key={detail.id}
        report={report}
        prioritizeWorkingDraft={prioritizeWorkingDraft}
        paperReturnNoteError={paperReturnNoteError}
        allowPrintBeforeSend={
          !archived &&
          !uncertain &&
          !detail.sent_on &&
          detail.print_action?.can_mark === true
        }
        showManagerGuidance={
          !archived &&
          !uncertain &&
          detail.status === 'ISSUED' &&
          detail.lifecycle === 'CURRENT' &&
          ['engineer', 'inspector', 'viewer'].includes(
            detail.viewer_project_role ?? '',
          )
        }
        canRevise={detail.can_revise}
        managers={detail.managers}
        onRetryPaperReturnNote={() => {
          setPaperReturnNoteErrorState(null)
          setReturnNoteRetry((value) => value + 1)
        }}
        printPanel={
          printPanel ??
          ((actions, hidden) => (
            <ReportPrintPanel
              report={report}
              notice={reportPrintNotice(detail)}
              canManage={
                !archived &&
                !uncertain &&
                detail.viewer_project_role === 'manager' &&
                Boolean(detail.print_action)
              }
              canMark={detail.print_action?.can_mark === true}
              prioritizeWorkingDraft={prioritizeWorkingDraft}
              hasOwnerForm={
                detail.optional_pages?.includes('owner_form') ?? false
              }
              secondaryActions={actions}
              actionsHidden={hidden}
              href={
                new URL(
                  api.previewDownloadUrl(
                    `/projects/${projectId}/reports/${detail.id}`,
                  ),
                  window.location.origin,
                ).href
              }
              onMark={async () => {
                const latest = await write({ kind: 'PRINT_READY' })
                onChanged(latest)
              }}
              onWithdraw={async (reason) => {
                if (!detail.print_action?.event_id)
                  throw new Error('NOT_CURRENT')
                try {
                  await deliveryDeadline(
                    api.voidReportEvent(
                      projectId,
                      detail.id,
                      detail.print_action.event_id,
                      reason,
                    ),
                  )
                } catch (error) {
                  await handleFailure(error)
                  throw error
                }
                try {
                  onChanged(
                    await deliveryDeadline(
                      api.getReport(projectId, detail.id),
                    ),
                  )
                } catch (error) {
                  setUncertain(true)
                  throw new Error('saved_read_failed', { cause: error })
                }
              }}
            />
          ))
        }
        canManage={
          !archived &&
          (!detail.sent_on || qualificationReady) &&
          !uncertain &&
          detail.viewer_project_role === 'manager' &&
          Boolean(detail.print_action || detail.can_issue || detail.can_revise)
        }
        historyHref={`/projects/${projectId}/reports/${detail.id}/history`}
        onRegister={async (input) => {
          try {
            const latest = await write(input)
            onChanged(latest)
          } catch (error) {
            if (
              error instanceof Error &&
              /result_unknown|saved_read_failed/.test(error.message)
            )
              setUncertain(true)
            throw error
          }
        }}
      />
    </>
  )
}
