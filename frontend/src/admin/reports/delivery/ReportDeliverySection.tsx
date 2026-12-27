import type { PrintPanelRenderer } from './types'
import { useEffect, useState } from 'react'
import * as api from '../api'
import { Button } from '../../../components'
import { Notice } from '../../../ui/Notice'
import { HttpError } from '../../../http'
import { ReportDeliveryPanel } from './ReportDeliveryPanel'
import type { DeliveryReport, EventInput } from './types'

/** 逾時只中止等待；請求仍可能成功，因此呼叫端必須封鎖重複寫入。 */
export async function deliveryDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('result_unknown')), 15000)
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
      const reason = (error.details as { reason?: string } | null)?.reason
      throw new Error(`${error.code} ${String(reason ?? '')}`, {
        cause: error,
      })
    }
    throw new Error('result_unknown', { cause: error })
  }
  try {
    return await deliveryDeadline(api.getReport(projectId, reportId))
  } catch (error) {
    throw new Error('saved_read_failed', { cause: error })
  }
}

/** F1/F3 與 F4 共用同一份報告；最近送出資格只讀伺服器歷程。 */
export function ReportDeliverySection({
  detail,
  printPanel,
  projectId,
  archived,
  onChanged,
}: {
  detail: api.ReportDetail
  printPanel?: PrintPanelRenderer
  projectId: string
  archived: boolean
  onChanged: (latest?: api.ReportDetail) => void
}) {
  const [uncertain, setUncertain] = useState(false)
  const [latestSent, setLatestSent] = useState<string | null>(null)
  const [historyReady, setHistoryReady] = useState(false)
  const [historyOwner, setHistoryOwner] = useState('')
  const [historyError, setHistoryError] = useState(false)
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
  const qualificationReady = historyReady && historyOwner === detail.id
  const report: DeliveryReport = {
    id: detail.id,
    name: detail.name ?? detail.document_number,
    document_number: detail.document_number,
    letter: api.reportLetter(detail),
    next_letter: detail.next_letter ?? '',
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
  }
  return (
    <>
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
        printPanel={printPanel}
        canManage={
          !archived &&
          (!detail.sent_on || qualificationReady) &&
          !uncertain &&
          Boolean(detail.can_revise ?? detail.can_issue)
        }
        historyHref={`/projects/${projectId}/reports/${detail.id}/history`}
        onRegister={async (input) => {
          try {
            const latest = await saveDeliveryEvent(projectId, detail.id, input)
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
