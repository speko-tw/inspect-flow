import { Badge } from '../../ui/Badge'
import type { PrintPanelRenderer } from './delivery/types'
import { Button, Card, DataTable, NoBreak } from '../../components'
import { PageHeader } from '../../components/PageHeader'
import { DeliveryDirtyContext } from './delivery/dirtyContext'
import { useState } from 'react'
import { Link } from 'react-router'

import { ReportDeliverySection } from './delivery/ReportDeliverySection'
import { Notice } from '../../ui/Notice'
import * as api from './api'
import {
  formatContent,
  defectSummary,
  formatTime,
  formatReportDate,
  statusLabel,
  templateLabel,
} from './format'
import { GenerationFailureNotice } from './GenerationFailureNotice'
import type { GenerationFailure } from './generation'
import { OmittedNonconforming } from './OmittedNonconforming'
import { ReportSteps } from './ReportSteps'
import { ReportVersionPanel } from './ReportVersionPanel'
import { ARCHIVED_MESSAGE } from './errors'
import './ReportDetailView.css'

const EDITABLE = ['DRAFT', 'PENDING_ISSUE', 'EXPIRED']

function reportHeading(detail: api.ReportDetail): string {
  return detail.name?.trim() || detail.document_number || '報告詳情'
}

/** 產生紀錄：新的在前，失敗列附白話原因，重新整理後仍在。 */
function AttemptHistory({ attempts }: { attempts: api.ReportAttemptRow[] }) {
  if (attempts.length === 0) return null
  return (
    <details className="report-history">
      <summary>產生紀錄（{attempts.length}）</summary>
      <ol>
        {attempts.map((attempt) => (
          <li key={attempt.number}>
            <strong>{formatTime(attempt.started_at)}</strong>
            {attempt.status === 'SUCCEEDED' && '：成功'}
            {attempt.status === 'FAILED' &&
              `：失敗，${attempt.reason ?? '產生時發生錯誤'}`}
            {attempt.status === 'FAILED' && attempt.advice && (
              <small>{attempt.advice}</small>
            )}
            {attempt.status === 'RUNNING' && '：進行中'}
          </li>
        ))}
      </ol>
    </details>
  )
}

/**
 * 報告詳情：預覽、變動說明、產生紀錄與重新產生。
 * 產生的進行中、成功與失敗都放在操作區內、與按鈕相鄰，成功後焦點留在
 * 操作區，核發與下載按鈕不會被捲出視窗（UDS-R18）。
 */
export function ReportDetailView({
  detail,
  printPanel,
  projectId,
  canGenerate,
  busy,
  generating,
  failure,
  error,
  message,
  generatedTick,
  revisionMessage,
  onGenerate,
  onEditForm,
  onReselect,
  onCoverage,
  onBack,
  onChanged,
  onOpen,
  onBusyChange,
  archived,
  onArchived,
  onUncertainChange,
}: {
  detail: api.ReportDetail
  printPanel?: PrintPanelRenderer
  projectId: string
  canGenerate: boolean
  busy: boolean
  /** 只有「重新產生」進行中才為 true；核發與出新版的忙碌不算。 */
  generating: boolean
  failure: GenerationFailure | null
  error: string
  message: string
  generatedTick: number
  revisionMessage: string
  onGenerate: () => void
  onEditForm: () => void
  onReselect: () => void
  /** 進「本報告收錄」：取消個別檢查項目與照片（RPT-R03）。 */
  onCoverage?: () => void
  onBack: () => void
  onChanged: (latest?: api.ReportDetail) => void
  onOpen: (id: string, message?: string) => void
  onBusyChange: (busy: boolean) => void
  archived: boolean
  onArchived: () => void
  onUncertainChange: (uncertain: boolean) => void
}) {
  const [deliveryDirty, setDeliveryDirty] = useState(false)
  const [modalRoot, setModalRoot] = useState<HTMLElement | null>(null)
  const formal = ['ISSUED', 'SUPERSEDED'].includes(detail.status)
  // 舊版先引導到現行版；舊版仍可用的送出動作降為次要。
  const prioritizeWorkingDraft = Boolean(
    detail.status === 'SUPERSEDED' ||
    detail.working ||
    detail.has_working_revision,
  )
  const hasPreview = Boolean(detail.downloads.docx || detail.downloads.pdf)
  const moveRegenerateToFileActions =
    detail.status === 'PENDING_ISSUE' &&
    !detail.preview_stale &&
    Boolean(detail.downloads.pdf)
  const old = detail.preview_form
  const issues = detail.selection_issues ?? []
  const blocking = issues.filter((issue) => issue.blocking)
  // 沒有收錄的不符合放在產生與核發按鈕旁，不混在頁尾的一般提示裡。
  const hints = issues.filter(
    (issue) => !issue.blocking && issue.kind !== 'nonconforming_omitted',
  )
  const changes = detail.changes ?? []
  const attempts = detail.attempts ?? []
  const editable = EDITABLE.includes(detail.status)
  // 「已建立／已儲存草稿，請產生預覽」只在還沒產生預覽的草稿階段成立；
  // 狀態前進（預覽、待核發、核發）後就不再成立。
  const showRevisionMessage =
    ['DRAFT', 'EXPIRED'].includes(detail.status) && !hasPreview
  const heading = reportHeading(detail)

  return (
    <DeliveryDirtyContext.Provider
      value={{ onDirtyChange: setDeliveryDirty, onRootChange: setModalRoot }}
    >
      <div className={formal ? 'report-version-panel' : undefined}>
        <section
          className={formal ? 'card-list' : 'report-workspace card-list'}
        >
          <Button variant="text" className="back-link" onClick={onBack}>
            ← 返回報告清單
          </Button>
          <div className="card-lines">
            <PageHeader
              title={heading}
              action={
                !api.isReportViewer(detail) &&
                detail.can_read_history && (
                  <Link
                    className="btn btn-secondary"
                    to={`/projects/${projectId}/reports/${detail.id}/history`}
                  >
                    版次與更正紀錄
                  </Link>
                )
              }
            />
            <div className="report-detail-identity">
              <p>
                <NoBreak>{detail.document_number}</NoBreak>｜
                <NoBreak>版次 {api.reportLetter(detail)}</NoBreak>
              </p>
              {!api.isReportViewer(detail) && (
                <Badge variant="neutral">{statusLabel(detail)}</Badge>
              )}
            </div>
          </div>
          {!api.isReportViewer(detail) && detail.can_read_history && (
            <ReportSteps
              step={formal ? 5 : detail.status === 'PENDING_ISSUE' ? 4 : 3}
              manager={Boolean(detail.can_issue)}
              complete={
                formal && 'sent_on' in detail && Boolean(detail.sent_on)
              }
            />
          )}
          {formal && api.isReportViewer(detail) && (
            <div>
              <Badge variant="success">正式</Badge>
            </div>
          )}
          <section className="card-list">
            {!api.isReportViewer(detail) && detail.template_name && (
              <p>使用樣板：{templateLabel(detail)}</p>
            )}
            {!formal &&
              detail.status !== 'PENDING_ISSUE' &&
              hasPreview &&
              defectSummary(
                detail.review_counts?.nonconforming,
                detail.review_counts?.open_defects,
              ) && (
                <p className="report-defect-summary">
                  產生時：
                  {defectSummary(
                    detail.review_counts?.nonconforming,
                    detail.review_counts?.open_defects,
                  )}
                  。
                </p>
              )}
            {(archived || (!canGenerate && !formal)) && (
              <p className="report-readonly">
                {archived
                  ? ARCHIVED_MESSAGE
                  : '你可以查看報告與下載預覽；修改或重新產生需要專案工程師以上角色。'}
              </p>
            )}
            {formal && api.isReportViewer(detail) && detail.print_ready && (
              <Notice variant="info" autoReveal={false}>
                專案經理已在{' '}
                <NoBreak>{formatReportDate(detail.print_ready_on)}</NoBreak>{' '}
                標示可列印
              </Notice>
            )}
            <ReportVersionPanel
              key={detail.id}
              showFormalGuidance={
                detail.status === 'SUPERSEDED' ||
                !detail.can_read_history ||
                !('sent_on' in detail)
              }
              showReadyGuidance={!message.includes('預覽已產生')}
              deliveryDirty={deliveryDirty}
              unsavedPortal={modalRoot}
              generatedTick={generatedTick}
              detail={detail}
              projectId={projectId}
              archived={archived}
              onChanged={onChanged}
              onOpen={onOpen}
              onBusyChange={onBusyChange}
              onArchived={onArchived}
              onUncertainChange={onUncertainChange}
              onReselect={onReselect}
              operationNotice={
                <>
                  {generating && (
                    <Notice variant="info" autoReveal={false}>
                      報告正在產生，完成時間依內容而定。離開可能中斷連線；可從列表查看結果，未完成時再重試。
                    </Notice>
                  )}
                  {detail.status === 'GENERATING' && !busy && (
                    <Notice variant="info" autoReveal={false}>
                      報告仍在產生，完成時間依內容而定。此頁會自動更新；逾時後可重試。
                    </Notice>
                  )}
                  {message && (
                    <Notice
                      variant="success"
                      focusResult
                      requestKey={generatedTick}
                    >
                      {message}
                    </Notice>
                  )}
                  {failure && (
                    <GenerationFailureNotice
                      failure={failure}
                      onReselect={onReselect}
                    />
                  )}
                  {error && <Notice variant="error">{error}</Notice>}
                </>
              }
              previewNotice={
                <>
                  {revisionMessage && showRevisionMessage && (
                    <Notice variant="success">{revisionMessage}</Notice>
                  )}
                  {!hasPreview && detail.change_summary && (
                    <Notice variant="info" autoReveal={false}>
                      {detail.change_summary}。
                    </Notice>
                  )}
                  {!formal && <OmittedNonconforming issues={issues} />}
                  {detail.preview_stale && hasPreview && (
                    <Notice
                      variant="info"
                      className="report-warning"
                      autoReveal={false}
                    >
                      <p>
                        {detail.system_updated
                          ? '系統已更新，請重新產生預覽。舊預覽保留產製當時的內容。'
                          : '資料已變動。舊預覽保留產製當時的內容；請重新產生後再核對。'}
                      </p>
                      {changes.length > 0 && (
                        <>
                          <p>
                            {detail.system_updated
                              ? '產生之後也有這些修改：'
                              : '變動了什麼：'}
                          </p>
                          <ul>
                            {changes.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </>
                      )}
                    </Notice>
                  )}
                </>
              }
              actions={
                canGenerate &&
                editable &&
                !moveRegenerateToFileActions && (
                  <button
                    className={
                      detail.status === 'PENDING_ISSUE' &&
                      !detail.preview_stale
                        ? 'btn-secondary'
                        : 'btn-primary'
                    }
                    disabled={busy}
                    aria-busy={generating}
                    type="button"
                    onClick={onGenerate}
                  >
                    {generating
                      ? '產生中…'
                      : hasPreview
                        ? '重新產生'
                        : '產生報告'}
                  </button>
                )
              }
              primaryDownload={
                !formal &&
                hasPreview &&
                !detail.preview_stale &&
                detail.downloads.pdf && (
                  <a
                    className={`btn ${
                      detail.can_issue && !detail.issue_requires_named_account
                        ? 'btn-secondary'
                        : 'btn-primary'
                    }`}
                    target="_blank"
                    rel="noopener noreferrer"
                    href={api.previewDownloadUrl(detail.downloads.pdf)}
                  >
                    下載預覽 PDF
                  </a>
                )
              }
              fileActions={
                ((!formal && hasPreview) || (canGenerate && editable)) && (
                  <>
                    {!formal &&
                      hasPreview &&
                      (['pdf', 'docx'] as const).map(
                        (extension) =>
                          detail.downloads[extension] &&
                          (extension !== 'pdf' || detail.preview_stale) && (
                            <a
                              key={extension}
                              className={
                                extension === 'pdf' && !detail.preview_stale
                                  ? 'btn btn-primary'
                                  : 'btn btn-secondary'
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              href={api.previewDownloadUrl(
                                detail.downloads[extension]!,
                              )}
                            >
                              {detail.preview_stale
                                ? '下載舊預覽 '
                                : '下載預覽 '}
                              {extension.toUpperCase()}
                            </a>
                          ),
                      )}
                    {canGenerate && editable && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={onEditForm}
                      >
                        {hasPreview ? '修改報告表單' : '編輯報告草稿'}
                      </button>
                    )}
                    {canGenerate && editable && onCoverage && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={onCoverage}
                      >
                        調整收錄內容（檢查項目與照片）
                      </button>
                    )}
                    {canGenerate &&
                      editable &&
                      moveRegenerateToFileActions && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={onGenerate}
                        >
                          {generating ? '產生中…' : '重新產生'}
                        </button>
                      )}
                  </>
                )
              }
            />
            {formal && !api.isReportViewer(detail) && 'sent_on' in detail && (
              <ReportDeliverySection
                key={`delivery-${detail.id}`}
                printPanel={printPanel}
                detail={detail}
                projectId={projectId}
                archived={archived}
                prioritizeWorkingDraft={prioritizeWorkingDraft}
                onChanged={onChanged}
              />
            )}
            {hasPreview && !api.isReportViewer(detail) && (
              <dl className="report-facts">
                <div>
                  <dt>產生時間</dt>
                  <dd>{formatTime(detail.generated_at)}</dd>
                </div>
                <div>
                  <dt>涵蓋內容</dt>
                  <dd>{formatContent(detail.preview_counts)}</dd>
                </div>
              </dl>
            )}
            {blocking.length > 0 && canGenerate && (
              <Notice variant="error" className="report-failure">
                <p>
                  這份報告收錄的內容和目前的查核資料對不上，需要先回到「挑選」確認：
                </p>
                <ul>
                  {blocking.map((issue, index) => (
                    <li key={`${issue.kind}-${index}`}>{issue.message}</li>
                  ))}
                </ul>
                <button type="button" onClick={onReselect}>
                  回到「挑選」
                </button>
              </Notice>
            )}
            {hints.length > 0 && canGenerate && (
              <Notice variant="info">
                <ul>
                  {hints.map((issue, index) => (
                    <li key={`${issue.kind}-${index}`}>{issue.message}</li>
                  ))}
                </ul>
              </Notice>
            )}
            {hasPreview && !formal && (
              <section className="report-preview-grid" aria-label="預覽">
                <div className="report-paper" aria-label="產製當時的報告文字">
                  <strong>
                    {old?.text_fields?.['header.project.name'] ?? '預覽文件'}
                  </strong>
                  <p>{old?.name ?? '請下載檔案檢視完整內容'}</p>
                  <p className="report-identity-token">
                    {old?.document_number ?? detail.document_number}
                  </p>
                  <span className="report-preview-badge">預覽</span>
                </div>
                <div>
                  <p>
                    以產製當時的資料為準，尚未核發。要列印請先下載 PDF，再以
                    PDF 閱讀器列印。
                  </p>
                </div>
              </section>
            )}
            {detail.coverage.length > 0 && (
              <Card className="card-lines">
                <h2>本報告收錄內容</h2>
                <DataTable
                  label="報告收錄內容"
                  rows={detail.coverage}
                  rowKey={(row) => row.id}
                  columns={[
                    {
                      key: 'checklist',
                      label: '檢查表',
                      card: 'title',
                      render: (row) =>
                        row.title.length <= 16 ? (
                          <NoBreak>{row.title}</NoBreak>
                        ) : (
                          row.title
                        ),
                    },
                    {
                      key: 'sheet',
                      label: '查驗單',
                      card: 'meta',
                      render: (row) => row.task_name,
                    },
                    {
                      key: 'location',
                      label: '位置',
                      card: 'meta',
                      render: (row) =>
                        row.location_text
                          ? [row.zone_name, row.location_text]
                              .filter(Boolean)
                              .join('・')
                          : row.zone_name
                            ? `${row.zone_name}・未填位置`
                            : '未填位置',
                    },
                    {
                      key: 'date',
                      label: '完成日期',
                      card: 'meta',
                      render: (row) =>
                        row.completed_at ? (
                          <NoBreak>
                            {formatReportDate(row.completed_at)}
                          </NoBreak>
                        ) : null,
                    },
                  ]}
                />
              </Card>
            )}
            <AttemptHistory attempts={attempts} />
            {!formal && (
              <details>
                <summary>查看這份報告表單的目前內容與已修改欄位</summary>
                <dl className="report-definitions">
                  {detail.editable_fields.map((field) => (
                    <div key={field.key}>
                      <dt>
                        {field.label}
                        {field.key in detail.text_fields &&
                        detail.text_fields[field.key] !==
                          detail.defaults[field.key]
                          ? '（已改・只影響這份報告）'
                          : ''}
                      </dt>
                      <dd>
                        {detail.text_fields[field.key] ??
                          detail.defaults[field.key] ??
                          '未填'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </section>
          {canGenerate && editable && (
            <Link to={`/projects/${projectId}/checklists`}>
              查看專案檢查表
            </Link>
          )}
        </section>
      </div>
    </DeliveryDirtyContext.Provider>
  )
}
