import { Link } from 'react-router'

import { Badge } from '../../ui/Badge'
import { Notice } from '../../ui/Notice'
import { reportLetter, type ReportRecord } from './api'
import { ARCHIVED_MESSAGE } from './errors'
import { formatContent, formatTime, reportStatusPresentation } from './format'

function representativeReports(
  records: ReportRecord[],
  canReadHistory: boolean,
  canReadWorking: boolean,
): ReportRecord[] {
  const bySeries = new Map<string, ReportRecord[]>()
  for (const record of records) {
    if (record.status === 'CANCELLED') continue
    const key = record.series_id ?? record.id
    bySeries.set(key, [...(bySeries.get(key) ?? []), record])
  }
  return [...bySeries.values()].flatMap((series) => {
    const issued = series.find((record) => record.status === 'ISSUED')
    const working = [...series]
      .filter((record) => record.status !== 'SUPERSEDED')
      .sort((a, b) => b.revision - a.revision)[0]
    const chosen =
      issued ?? (canReadWorking || canReadHistory ? working : undefined)
    return chosen ? [chosen] : []
  })
}

/** 計算目前權限可見的系列代表數。 */
export function visibleReportCount(
  records: ReportRecord[],
  canReadWorking: boolean,
  canReadHistory: boolean,
): number {
  return representativeReports(records, canReadHistory, canReadWorking).length
}

/** 計算角色可讀的待核發系列，避免露出隱藏工作版數量。 */
export function pendingIssueCount(
  records: ReportRecord[],
  canReadWorking: boolean,
  canReadHistory: boolean,
): number {
  return representativeReports(records, canReadHistory, canReadWorking).filter(
    (record) =>
      record.status === 'PENDING_ISSUE' ||
      ((canReadWorking || canReadHistory) &&
        record.working?.status === 'PENDING_ISSUE'),
  ).length
}

/**
 * 報告列表：名稱、狀態、內容、最後更新與操作。
 * 捨棄成功的訊息放在列表上方，失敗留在確認框內（UDS-R18）。
 */
export function ReportList({
  projectId,
  canReadHistory,
  canReadWorking,
  records,
  archived = false,
  message,
}: {
  projectId: string
  canReadHistory: boolean
  canReadWorking: boolean
  records: ReportRecord[]
  /** 專案已封存：唯讀，並說明原因。 */
  archived?: boolean
  message: string
}) {
  return (
    <>
      {message && <Notice variant="success">{message}</Notice>}
      {archived && <p className="report-readonly">{ARCHIVED_MESSAGE}</p>}
      <div className="report-list-table" role="table" aria-label="報告列表">
        <div className="report-records-header" role="row">
          <span role="columnheader">報告</span>
          <span role="columnheader">狀態</span>
          <span role="columnheader">日期</span>
          <span role="columnheader">收錄</span>
        </div>
        <ul className="report-records" role="rowgroup">
          {representativeReports(records, canReadHistory, canReadWorking).map(
            (record) => {
              const presentation = reportStatusPresentation(record)
              return (
                <li key={record.id} role="row">
                  <div data-label="報告" role="cell">
                    <Link to={`/projects/${projectId}/reports/${record.id}`}>
                      {record.name ?? record.document_number}
                    </Link>
                    <p>
                      {record.document_number}｜版次 {reportLetter(record)}
                      {record.send_no ? `｜第 ${record.send_no} 次送出` : ''}
                    </p>
                    {record.sent_on && (
                      <p className="report-row-note">
                        送出日期：{record.sent_on}
                      </p>
                    )}
                    {record.owner_response && (
                      <p className="report-row-note">
                        最近回覆：
                        {record.owner_response.kind === 'OWNER_ACCEPTED'
                          ? '業主接受'
                          : '業主不接受'}
                        （{record.owner_response.occurred_on}）
                      </p>
                    )}
                    {record.paper_returned_on && (
                      <p className="report-row-note">
                        紙本退回：{record.paper_returned_on}
                      </p>
                    )}
                    {(canReadHistory || canReadWorking) &&
                      record.has_working_revision && (
                        <p className="report-row-note">
                          新版編輯中：版次{' '}
                          {record.working?.letter ??
                            record.current_revision_label}
                          ，待核發
                        </p>
                      )}
                    {canReadHistory && (
                      <Link
                        to={
                          `/projects/${projectId}/reports/${record.id}/` +
                          'history'
                        }
                      >
                        紀錄 {record.event_count ?? 0} 筆
                      </Link>
                    )}
                  </div>
                  <div data-label="狀態" role="cell">
                    <Badge variant={presentation.variant}>
                      {presentation.label}
                    </Badge>
                    {(canReadHistory || canReadWorking) &&
                      record.change_summary && (
                        <p className="report-row-note">
                          {record.change_summary}
                        </p>
                      )}
                    {(canReadHistory || canReadWorking) &&
                      record.last_attempt?.status === 'FAILED' && (
                        <p className="report-row-note">
                          上次產生失敗
                          {record.last_attempt.reason
                            ? `：${record.last_attempt.reason}`
                            : '，可重試'}
                        </p>
                      )}
                  </div>
                  <div data-label="日期" role="cell">
                    {formatTime(record.updated_at)}
                  </div>
                  <div data-label="收錄" role="cell">
                    {formatContent(record.content)}
                  </div>
                </li>
              )
            },
          )}
        </ul>
      </div>
    </>
  )
}
