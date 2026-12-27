import { useState } from 'react'
import { BadgeRow, ChipFilter, DataTable, NoBreak } from '../../components'
import { Link } from 'react-router'

import { Badge } from '../../ui/Badge'
import { Notice } from '../../ui/Notice'
import { isReportViewer, reportLetter, type ReportRecord } from './api'
import { ARCHIVED_MESSAGE } from './errors'
import {
  formatContent,
  formatTime,
  formatReportDate,
  reportStatusPresentation,
} from './format'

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
  canCreate = false,
  showSummary = true,
  message,
  printReadyCount,
  serverPrintFilter,
  onPrintFilterChange,
}: {
  projectId: string
  canReadHistory: boolean
  canReadWorking: boolean
  records: ReportRecord[]
  /** 專案已封存：唯讀，並說明原因。 */
  archived?: boolean
  canCreate?: boolean
  showSummary?: boolean
  message: string
  printReadyCount?: number
  serverPrintFilter?: boolean
  onPrintFilterChange?: (value: boolean) => void
}) {
  const [localFilter, setFilter] = useState('all')
  const filter =
    serverPrintFilter === undefined
      ? localFilter
      : serverPrintFilter
        ? 'print'
        : 'all'
  const representatives = representativeReports(
    records,
    canReadHistory,
    canReadWorking,
  )
  const printable = representatives.filter(
    (record) => record.print_ready && record.status === 'ISSUED',
  )
  const visible = onPrintFilterChange
    ? representatives
    : filter === 'print'
      ? printable
      : representatives
  return (
    <>
      {showSummary && representatives.length > 0 && (
        <p className="report-row-note">
          共 {representatives.length} 份報告，
          {pendingIssueCount(records, canReadWorking, canReadHistory)}{' '}
          份待核發。
          {canCreate
            ? '按「＋ 新報告」，或打開報告預覽。'
            : '按報告名稱，查看內容。'}
        </p>
      )}
      <ChipFilter
        label="報告篩選"
        unit="份"
        value={filter}
        onChange={(value) =>
          onPrintFilterChange
            ? onPrintFilterChange(value === 'print')
            : setFilter(value)
        }
        options={[
          { value: 'all', label: '全部', count: representatives.length },
          {
            value: 'print',
            label: '可列印',
            ...(printReadyCount === undefined
              ? {}
              : { count: printReadyCount }),
          },
        ]}
      />
      {message && <Notice variant="success">{message}</Notice>}
      {archived && <p className="report-readonly">{ARCHIVED_MESSAGE}</p>}
      <DataTable
        label="報告列表"
        rows={visible}
        rowKey={(record) => record.id}
        emptyState={
          showSummary && (
            <div className="card-lines">
              <p>
                {filter === 'print'
                  ? '目前沒有可列印的報告。'
                  : canCreate
                    ? '還沒有報告。'
                    : '目前還沒有可看的正式報告。'}
              </p>
              {filter !== 'print' && canCreate && (
                <>
                  <p>先到「查驗單」勾選已完成的單，按「做成報告」。</p>
                  <p>也可以按「＋ 新報告」。</p>
                </>
              )}
            </div>
          )
        }
        columns={[
          {
            key: 'name',
            label: '報告',
            card: 'title',
            render: (record) => (
              <div className="card-lines">
                <Link to={`/projects/${projectId}/reports/${record.id}`}>
                  {record.name ?? record.document_number}
                </Link>
                <p>
                  <NoBreak>{record.document_number}</NoBreak>｜
                  <NoBreak>版次 {reportLetter(record)}</NoBreak>
                  {record.send_no ? (
                    <NoBreak>｜第 {record.send_no} 次送出</NoBreak>
                  ) : null}
                </p>
                {!isReportViewer(record) && record.sent_on && (
                  <p>
                    送出日期：
                    <NoBreak>{formatReportDate(record.sent_on)}</NoBreak>
                  </p>
                )}
                {!isReportViewer(record) && record.owner_response && (
                  <p>
                    最近回覆：
                    {record.owner_response.kind === 'OWNER_ACCEPTED'
                      ? '業主接受查驗'
                      : '業主不接受查驗'}
                    （
                    <NoBreak>
                      {formatReportDate(record.owner_response.occurred_on)}
                    </NoBreak>
                    ）
                  </p>
                )}
                {!isReportViewer(record) && record.paper_returned_on && (
                  <p>
                    紙本退回：
                    <NoBreak>
                      {formatReportDate(record.paper_returned_on)}
                    </NoBreak>
                  </p>
                )}
                {(canReadHistory || canReadWorking) &&
                  record.has_working_revision && (
                    <p>
                      新版編輯中：版次{' '}
                      {record.working?.letter ?? record.current_revision_label}
                      ，待核發
                    </p>
                  )}
                {canReadHistory && (
                  <Link
                    to={`/projects/${projectId}/reports/${record.id}/history`}
                  >
                    紀錄 {record.event_count ?? 0} 筆
                  </Link>
                )}
              </div>
            ),
          },
          {
            key: 'status',
            label: '狀態',
            card: 'status',
            render: (record) => (
              <div className="card-lines">
                <BadgeRow>
                  <Badge
                    variant={
                      isReportViewer(record)
                        ? reportStatusPresentation({ status: 'ISSUED' })
                            .variant
                        : reportStatusPresentation(record).variant
                    }
                  >
                    {isReportViewer(record)
                      ? '正式'
                      : reportStatusPresentation(record).label}
                  </Badge>
                  {record.print_ready && record.status === 'ISSUED' && (
                    <Badge variant="success">可列印</Badge>
                  )}
                </BadgeRow>
                {(canReadHistory || canReadWorking) &&
                  record.change_summary && <p>{record.change_summary}</p>}
                {(canReadHistory || canReadWorking) &&
                  record.last_attempt?.status === 'FAILED' && (
                    <p>
                      上次產生失敗
                      {record.last_attempt.reason
                        ? `：${record.last_attempt.reason}`
                        : '，可重試'}
                    </p>
                  )}
              </div>
            ),
          },
          {
            key: 'date',
            label: '日期',
            card: 'meta',
            render: (record) => (
              <NoBreak>{formatTime(record.updated_at)}</NoBreak>
            ),
          },
          {
            key: 'content',
            label: '收錄',
            card: 'meta',
            render: (record) => (
              <div className="card-lines">
                {record.content?.sheets !== undefined && (
                  <strong className="card-name">
                    <NoBreak>{record.content.sheets} 張</NoBreak>
                  </strong>
                )}
                <p>
                  <NoBreak>{formatContent(record.content)}</NoBreak>
                </p>
              </div>
            ),
          },
        ]}
      />
    </>
  )
}
