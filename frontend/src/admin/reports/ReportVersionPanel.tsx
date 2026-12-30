import {
  OptionalDateInput,
  validateDateInputs,
} from '../../ui/OptionalDateInput'
import { deliveryDeadline } from './delivery/ReportDeliverySection'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { RowActions } from '../../components'
import { createPortal } from 'react-dom'
import { HttpError } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { FieldError } from '../../ui/Form'
import { Notice } from '../../ui/Notice'
import { revealElement } from '../../ui/reveal'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import {
  formatTime,
  formatReportDate,
  statusLabel,
  defectSummary,
  hasSpotCheckItems,
  SPOT_CHECK_LAYOUT_NOTE,
} from './format'
import { ARCHIVED_MESSAGE } from './errors'
import {
  describeGenerationError,
  isKnownServerFailure,
  type GenerationFailure,
} from './generation'
import { OmittedNonconforming } from './OmittedNonconforming'
import './ReportVersionPanel.css'

function formalStatusSentence(detail: api.ReportDetail): string {
  const letter = detail.numbering?.letter ?? api.reportLetter(detail)
  if (detail.status === 'SUPERSEDED')
    return '這是已被新版取代的舊版，請查看現行版。'
  if (!('sent_on' in detail)) {
    if (api.isReportViewer(detail))
      return '這是現行核發版，可以下載 PDF 查看或列印。內容需要更正時，請聯絡專案經理。'
    return '這是現行核發版。系統不會幫你寄出。下一步：下載 PDF 查看、列印或交付業主。'
  }
  if (detail.paper_returned_on)
    return (
      `業主高層已退回紙本（${formatReportDate(detail.paper_returned_on)}）。` +
      `照退回意見更正，新版會是版次 ${api.nextReportLetter(letter)}。`
    )
  if (detail.owner_response?.kind === 'OWNER_ACCEPTED')
    return `業主已接受（${formatReportDate(detail.owner_response.occurred_on)}）。不用處理；發現錯誤再更正。`
  if (detail.owner_response?.kind === 'OWNER_REJECTED')
    return (
      `業主不接受（${formatReportDate(detail.owner_response.occurred_on)}）。` +
      `補件後更正；更正後還是版次 ${letter}。`
    )
  if (detail.sent_on)
    return api.isReportViewer(detail)
      ? `已送出（${formatReportDate(detail.sent_on)}），等業主回覆接不接受查驗。需要處理時請聯絡專案經理。`
      : `已送出（${formatReportDate(detail.sent_on)}），等業主回覆接不接受查驗。`
  if (api.isReportViewer(detail))
    return '已核發，還沒送出。需要送出時，請聯絡專案經理。'
  return `已核發，還沒送出。把檔案交給業主後，請登記送出；一般更正後還是版次 ${letter}。`
}

function currentRevisionSentence(detail: api.ReportDetail): string {
  const letter =
    detail.current_revision_label ??
    (detail.status === 'ISSUED'
      ? (detail.numbering?.letter ?? api.reportLetter(detail))
      : null)
  return letter ? `新版核發前，現行仍是版次 ${letter}。` : ''
}

/** R4 核發與新版操作，核對識別隨確認框固定，失敗不丟失修訂說明。 */
export function ReportVersionPanel({
  detail,
  projectId,
  archived,
  onChanged,
  onOpen,
  onBusyChange,
  onArchived,
  onUncertainChange,
  onReselect,
  actions,
  fileActions,
  primaryDownload,
  previewNotice,
  operationNotice,
  generatedTick = 0,
  deliveryDirty = false,
  showFormalGuidance = true,
  showReadyGuidance = true,
  unsavedPortal,
}: {
  detail: api.ReportDetail
  projectId: string
  archived: boolean
  onChanged: (latest?: api.ReportDetail) => void
  onOpen: (id: string, message?: string) => void
  onBusyChange?: (busy: boolean) => void
  onArchived?: () => void
  onUncertainChange?: (uncertain: boolean) => void
  onReselect?: () => void
  actions?: ReactNode
  /** 檔案下載與修改表單留在正常文件流，不占手機主要操作列。 */
  fileActions?: ReactNode
  /** 有效預覽的下載入口，優先於重新產生及核發。 */
  primaryDownload?: ReactNode
  previewNotice?: ReactNode
  /** 重新產生的進行中、成功與失敗結果，放在操作旁，不沉到頁底。 */
  operationNotice?: ReactNode
  /** 只在使用者成功產生並讀回新預覽後遞增；一般讀回不遞增。 */
  deliveryDirty?: boolean
  showFormalGuidance?: boolean
  /** 成功提示已說明預覽完成時，不重複顯示相同指引。 */
  showReadyGuidance?: boolean
  unsavedPortal?: HTMLElement | null
  generatedTick?: number
}) {
  const viewer = api.isReportViewer(detail)
  const [reviewed, setReviewed] = useState<string | null>(null)
  const [issueDialogOpen, setIssueDialogOpen] = useState(false)
  const [revising, setRevising] = useState(false)
  const [note, setNote] = useState('')
  const [previousSent, setPreviousSent] = useState<'yes' | 'no' | ''>('')
  const [previousSentOn, setPreviousSentOn] = useState('')
  const todayTaipei = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
  }).format(new Date())
  const issuedTaipei = detail.issued_at
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(
        new Date(detail.issued_at),
      )
    : ''
  const previousSentDateValid =
    Boolean(previousSentOn) &&
    previousSentOn >= issuedTaipei &&
    previousSentOn <= todayTaipei
  const previousSentChoiceValid =
    !('sent_on' in detail) ||
    detail.sent_on != null ||
    previousSent === 'no' ||
    (previousSent === 'yes' && previousSentDateValid)
  const showCorrectionBanner =
    detail.revision > 1 &&
    ['DRAFT', 'GENERATING', 'PENDING_ISSUE', 'EXPIRED'].includes(
      detail.status,
    ) &&
    Boolean(detail.numbering)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // 同份報告重新讀取快照後，拒絕原因仍須留在原確認框。
  const feedbackKey = detail.id
  const [messageKey, setMessageKey] = useState(feedbackKey)
  const [failure, setFailure] = useState<GenerationFailure | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const [versions, setVersions] = useState<api.ReportVersion[]>([])
  const [issuedHere, setIssuedHere] = useState(false)
  // 進行中文字依操作種類決定；重新確認期間確認框已收起，不能看 reviewed。
  const [operation, setOperation] = useState<'issue' | 'revise' | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  // 操作被封存拒絕時，確認框已消失，結果要留在操作旁。
  const [archiveRefused, setArchiveRefused] = useState<
    'issue' | 'revise' | null
  >(null)
  const actionRegion = useRef<HTMLDivElement>(null)
  const [previewGeneration, setPreviewGeneration] = useState(generatedTick)
  // 409 讀回可能換 snapshot，仍須保留拒絕原因；只有重產成功才重設核對。
  // 不重掛元件，避免把未知交易結果與封存的提交守門一併解除。
  if (previewGeneration !== generatedTick) {
    setPreviewGeneration(generatedTick)
    setReviewed(null)
    if (!uncertain && !archiveRefused && !busy) {
      setError('')
      setFailure(null)
      setIssueDialogOpen(false)
    }
  }
  // UDS-R18：只揭露變動提示會把重產留在視窗外，改為揭露完整操作區。
  useEffect(() => {
    if (detail.preview_stale) revealElement(actionRegion.current)
  }, [detail.preview_stale, detail.snapshot_id])
  const guard = useSubmitGuard()
  const leave = useUnsavedNavigationGuard(
    deliveryDirty || (revising && Boolean(note)),
  )
  const formal = ['ISSUED', 'SUPERSEDED'].includes(detail.status)
  const canIssue =
    !viewer && detail.can_issue && !archived && !uncertain && !archiveRefused
  const canRevise =
    !viewer &&
    (detail.can_revise ?? detail.can_issue) &&
    !archived &&
    !uncertain
  const reviewDefectSummary = defectSummary(
    detail.review_counts?.nonconforming,
    detail.review_counts?.open_defects,
  )
  // 只有版次高於目前這一版的工作版才算「新版」；剛核發的這一版在舊歷史
  // 裡仍是待核發，不能把自己當成新版。
  const working = versions.find(
    (row) =>
      row.revision > detail.revision &&
      ['DRAFT', 'PENDING_ISSUE', 'GENERATING', 'EXPIRED'].includes(row.status),
  )
  const workingDetail = detail.working
  const current = versions.find((row) => row.lifecycle === 'CURRENT')
  const hasWorking =
    Boolean(workingDetail || working) || detail.has_working_revision
  const workingRecord = workingDetail ?? working
  const workingStatusLabel = workingRecord?.status
    ? statusLabel(workingRecord)
    : null
  useEffect(() => {
    if (viewer || !detail.can_read_history) return
    let active = true
    api
      .reportHistory(projectId, detail.id)
      .then((result) => {
        if (!active) return
        setVersions(result.items)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [projectId, detail.id, detail.status, detail.can_read_history, viewer])

  async function readLatest() {
    const latest = await deliveryDeadline(api.getReport(projectId, detail.id))
    onChanged(latest)
    return latest
  }

  // RPT-R14：連線失敗不代表交易失敗；只根據重新讀到的狀態與歷史下結論。
  async function reconcile(kind: 'issue' | 'revise') {
    setReviewed(null)
    try {
      const latest = await readLatest()
      setMessageKey(latest.id)
      if (kind === 'issue') {
        if (['ISSUED', 'SUPERSEDED'].includes(latest.status)) {
          setIssueDialogOpen(false)
          setIssuedHere(true)
          return
        }
        setUncertain(true)
        onUncertainChange?.(true)
        setError(
          '重新確認後，這份報告仍待核發。請重新整理確認，暫時不要再次核發。',
        )
      } else {
        const history = await deliveryDeadline(
          api.reportHistory(projectId, detail.id),
        )
        setVersions(history.items)
        const draft = history.items.find(
          (row) =>
            row.revision > latest.revision &&
            ['DRAFT', 'PENDING_ISSUE', 'GENERATING', 'EXPIRED'].includes(
              row.status,
            ),
        )
        if (draft) {
          setRevising(false)
          leave.allowNavigation(() =>
            onOpen(
              draft.report_id,
              `已開啟新版 ${api.reportLetter(draft)}，請確認修訂說明與內容。`,
            ),
          )
        } else {
          setUncertain(true)
          onUncertainChange?.(true)
          setError(
            '重新確認後，尚未找到新版草稿。修訂說明已保留，請重新整理確認，暫時不要再次建立。',
          )
        }
      }
    } catch {
      setUncertain(true)
      onUncertainChange?.(true)
      setError(
        kind === 'issue'
          ? '無法確認是否已核發，請重新整理。'
          : '無法確認是否已建立新版，請重新整理。',
      )
    }
  }

  async function perform(kind: 'issue' | 'revise') {
    if (
      !validateDateInputs(
        document.getElementById(`previous-sent-${detail.id}`)?.parentElement ??
          null,
      )
    )
      return
    if (uncertain || archived || archiveRefused) return
    await guard.run(async () => {
      setBusy(true)
      setOperation(kind)
      setArchiveRefused(null)
      setMessageKey(feedbackKey)
      onBusyChange?.(true)
      setError('')
      setFailure(null)
      try {
        if (kind === 'issue' && reviewed) {
          await deliveryDeadline(
            api.issueReport(projectId, detail.id, reviewed),
            75000,
          )
          setReviewed(null)
          setIssueDialogOpen(false)
          setIssuedHere(true)
          onChanged()
        } else if (kind === 'revise') {
          const capable = 'sent_on' in detail
          if (!previousSentChoiceValid) {
            setError('請確認前一份是否送出，並填寫有效日期。')
            return
          }
          const result = await deliveryDeadline(
            api.reviseReport(
              projectId,
              detail.id,
              note.trim(),
              capable && detail.sent_on == null
                ? {
                    previous_sent: previousSent === 'yes',
                    ...(previousSent === 'yes'
                      ? {
                          previous_sent_on: previousSentOn,
                        }
                      : {}),
                  }
                : undefined,
            ),
            30000,
          )
          setRevising(false)
          leave.allowNavigation(() =>
            onOpen(result.report_id, '新版草稿已建立，請核對內容後產生預覽。'),
          )
        }
      } catch (caught) {
        const classified =
          caught instanceof HttpError &&
          caught.details &&
          typeof caught.details === 'object' &&
          'code' in caught.details &&
          isKnownServerFailure(caught.details.code)
        const rejected =
          caught instanceof HttpError &&
          ((caught.status >= 400 && caught.status < 500) ||
            (caught.status === 503 && classified))
        if (!rejected) {
          await reconcile(kind)
        } else if (
          caught instanceof HttpError &&
          caught.code === 'project.archived'
        ) {
          setReviewed(null)
          setArchiveRefused(kind)
          onArchived?.()
          setError(
            onArchived
              ? `專案已封存，這次沒有${kind === 'issue' ? '核發' : '建立新版'}。` +
                  '報告只能查看與下載。'
              : ARCHIVED_MESSAGE,
          )
        } else if (caught instanceof HttpError && caught.status === 409) {
          setReviewed(null)
          const messages: Record<string, string> = {
            'report.source_changed':
              '內容剛被更新，請重新核對。資料已變動時，請重新產生預覽。',
            'report.preview_changed': '預覽剛被更新，請重新核對最新預覽。',
            'report.numbering_changed': '版次或送出次數已更新，請重新產生預覽',
            'report.preview_outdated':
              '系統已更新，請重新產生預覽，核對後再核發。',
            'report.already_issued': '這份報告已經核發。請下載正式檔。',
            'report.revision_exists':
              '這份報告已經有新版草稿，請接續處理新版。',
            'report.photo_retry': '照片正由另一份報告處理，請稍後再試核發。',
          }
          try {
            const latest = await readLatest()
            setMessageKey(latest.id)
            if (caught.code === 'report.revision_exists') {
              const history = await deliveryDeadline(
                api.reportHistory(projectId, detail.id),
              )
              setVersions(history.items)
            }
          } catch {
            /* 明確拒絕仍保留操作原因與重整入口。 */
          }
          setError(
            messages[caught.code ?? ''] ?? '報告狀態已改變，請重新整理確認。',
          )
        } else {
          const view = describeGenerationError(caught)
          setFailure({
            ...view,
            message: view.message
              .replaceAll('本次沒有產出任何檔案。', '這次尚未核發。')
              .replaceAll(
                '稍後再試一次。',
                '稍後再試；持續失敗請聯絡系統管理員。',
              )
              .replaceAll('重新產生', kind === 'issue' ? '核發' : '建立新版'),
          })
        }
      } finally {
        setBusy(false)
        setOperation(null)
        onBusyChange?.(false)
      }
    })
  }

  // 重新整理要一併重抓歷史，才能找回「看新版」入口；仍連不上就明說。
  async function refreshResult() {
    setRefreshing(true)
    try {
      const latest = await readLatest()
      const history = detail.can_read_history
        ? await deliveryDeadline(api.reportHistory(projectId, detail.id))
        : null
      if (history) {
        setVersions(history.items)
      }
      setMessageKey(latest.id)
      if (
        ['ISSUED', 'SUPERSEDED'].includes(latest.status) &&
        detail.status === 'PENDING_ISSUE'
      ) {
        setIssuedHere(true)
        setIssueDialogOpen(false)
      }
      setUncertain(false)
      onUncertainChange?.(false)
      setError('')
    } catch {
      setMessageKey(feedbackKey)
      setError('還是連不上，目前無法確認結果。請檢查網路後再按「重新整理」。')
    } finally {
      setRefreshing(false)
    }
  }

  async function reloadIssuePreview() {
    setRefreshing(true)
    try {
      const latest = await readLatest()
      setMessageKey(latest.id)
      setFailure(null)
      if (['ISSUED', 'SUPERSEDED'].includes(latest.status)) {
        setIssueDialogOpen(false)
        setReviewed(null)
        setIssuedHere(true)
        setError('')
      } else if (latest.preview_stale || !latest.snapshot_id) {
        setReviewed(null)
        setError('預覽已過期，請重新產生預覽。')
      } else {
        setReviewed(latest.snapshot_id)
        setError('')
      }
    } catch {
      setError('重新載入失敗，請稍後再試。')
    } finally {
      setRefreshing(false)
    }
  }

  const feedback = messageKey === feedbackKey && (error || failure) && (
    <Notice variant="error">
      <p>{error || failure?.message}</p>
      {Boolean(failure?.lines.length) && (
        <ul>
          {failure!.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {failure?.reselect && onReselect && (
        <button type="button" onClick={onReselect}>
          回到「挑選」
        </button>
      )}
      {uncertain && (
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refreshResult()}
        >
          {refreshing ? '重新整理中…' : '重新整理'}
        </button>
      )}
    </Notice>
  )

  return (
    <section
      className={`report-version-panel${formal ? ' card-lines' : ''}${
        issueDialogOpen || revising ? ' report-version-panel--confirming' : ''
      }`}
      aria-label="核發與版次"
    >
      {unsavedPortal ? (
        createPortal(<UnsavedLeaveBox guard={leave} />, unsavedPortal)
      ) : (
        <UnsavedLeaveBox guard={leave} />
      )}
      {detail.status === 'ISSUED' &&
        workingRecord &&
        detail.can_read_history && (
          <Notice variant="info" autoReveal={false}>
            <strong>正在更正</strong>
            <p>
              新版編輯中：版次{' '}
              {(workingDetail && api.reportLetter(workingDetail)) ||
                working?.letter ||
                '—'}
              {workingStatusLabel ? `，${workingStatusLabel}` : ''}。
              {currentRevisionSentence(detail)}
            </p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => onOpen(workingRecord.report_id)}
            >
              看更正中的草稿
            </button>
          </Notice>
        )}
      {!formal &&
        !archived &&
        (showReadyGuidance ||
          detail.status !== 'PENDING_ISSUE' ||
          detail.preview_stale) && (
          <Notice variant="info" autoReveal={false}>
            {detail.status === 'CANCELLED'
              ? '這份草稿已捨棄，不能繼續編修。' +
                (detail.current_revision_label
                  ? `現行核發版為 ${detail.current_revision_label}。`
                  : '')
              : detail.status === 'PENDING_ISSUE' && !detail.preview_stale
                ? '預覽已產生，請先下載核對，再由專案經理核發。'
                : detail.status === 'GENERATING'
                  ? '預覽正在產生，請等候完成後再核對。'
                  : detail.revision > 1
                    ? '這是新版草稿。請核對內容並產生預覽，再由專案經理核發。'
                    : '這是草稿，請核對內容並產生預覽，再由專案經理核發。'}
          </Notice>
        )}
      {detail.status === 'PENDING_ISSUE' && reviewDefectSummary && (
        <Notice variant="warning" autoReveal={false}>
          {`產生時：${reviewDefectSummary}。`}
        </Notice>
      )}
      {formal && (
        <>
          {showFormalGuidance && !viewer && (
            <Notice
              variant="info"
              autoReveal={issuedHere}
              focusResult={issuedHere}
            >
              <p>{formalStatusSentence(detail)}</p>
              {detail.can_read_history &&
                !archived &&
                detail.status !== 'SUPERSEDED' && (
                  <p>
                    核發後內容不能修改；需要更正時，請由專案經理按「更正這份報告」。
                  </p>
                )}
            </Notice>
          )}
          {!viewer && (
            <p>
              核發人：{detail.issued_by_name ?? '—'}；核發時間：
              {formatTime(detail.issued_at)}
            </p>
          )}
          <RowActions>
            {(['docx', 'pdf'] as const).map(
              (ext) =>
                detail.issued_downloads?.[ext] && (
                  <a
                    key={ext}
                    className={
                      ext === 'pdf' && viewer
                        ? 'btn btn-primary'
                        : 'btn btn-secondary'
                    }
                    href={api.previewDownloadUrl(
                      detail.issued_downloads[ext]!,
                    )}
                  >
                    {viewer
                      ? `下載 ${ext === 'pdf' ? 'PDF' : 'Word 版'}`
                      : `下載正式 ${ext.toUpperCase()}`}
                  </a>
                ),
            )}
          </RowActions>
        </>
      )}
      {showCorrectionBanner && detail.numbering && (
        <Notice variant="info" autoReveal={false}>
          {detail.numbering
            ? `${detail.numbering.send_no === 1 ? '這是' : '還是'}版次 ` +
              `${detail.numbering.letter}，` +
              `這會是第 ${detail.numbering.send_no} 次送出。` +
              currentRevisionSentence(detail)
            : currentRevisionSentence(detail)}
          {detail.revision_note && <p>要改的：{detail.revision_note}</p>}
        </Notice>
      )}
      {detail.status === 'SUPERSEDED' && current && (
        <button
          type="button"
          className="btn-primary"
          onClick={() => onOpen(current.report_id)}
        >
          看現行版
        </button>
      )}
      <div ref={actionRegion} className="report-action-region">
        {previewNotice}
        <div
          className={
            formal
              ? 'data-table-actions'
              : 'report-actions report-primary-actions'
          }
          aria-label="報告主要操作"
        >
          {primaryDownload}
          {detail.status === 'PENDING_ISSUE' && canIssue && (
            <button
              type="button"
              className={
                issueDialogOpen || busy
                  ? 'btn-secondary'
                  : detail.can_issue &&
                      !detail.issue_requires_named_account &&
                      primaryDownload
                    ? 'btn-primary'
                    : 'btn-secondary'
              }
              disabled={busy || !detail.snapshot_id || detail.preview_stale}
              aria-describedby={
                detail.preview_stale ? 'report-issue-stale-reason' : undefined
              }
              onClick={() => {
                setError('')
                setFailure(null)
                setReviewed(detail.snapshot_id ?? null)
                setIssueDialogOpen(true)
              }}
            >
              核發報告
            </button>
          )}
          {detail.issue_requires_named_account &&
            !archived &&
            detail.status === 'PENDING_ISSUE' && <p>請用你本人的帳號核發</p>}
          {actions}
          {detail.status === 'ISSUED' &&
            canRevise &&
            !hasWorking &&
            !revising && (
              <button
                type="button"
                className={
                  detail.paper_returned_on ||
                  detail.owner_response?.kind === 'OWNER_REJECTED'
                    ? 'btn-primary'
                    : undefined
                }
                onClick={() => {
                  setError('')
                  setFailure(null)
                  setRevising(true)
                }}
              >
                更正這份報告
              </button>
            )}
        </div>
        {fileActions && (
          <div
            className="report-actions report-file-actions"
            aria-label="報告檔案與表單"
          >
            {fileActions}
          </div>
        )}
        {detail.status === 'PENDING_ISSUE' && detail.preview_stale && (
          <p id="report-issue-stale-reason">
            {detail.change_summary || '版次或送出次數已更新，請重新產生預覽'}
          </p>
        )}
        {operationNotice}
        {busy && operation && !issueDialogOpen && (
          <Notice variant="info" autoReveal={false}>
            {operation === 'issue' ? (
              <>
                <p>正在核發。正在產生文件，約需一分鐘。</p>
                <p>正式 DOCX 與 PDF 都完成後才算核發成功。</p>
              </>
            ) : (
              '正在建立新版草稿…'
            )}
          </Notice>
        )}
        {!issueDialogOpen && !revising && feedback}
      </div>
      {!detail.can_issue &&
        !detail.issue_requires_named_account &&
        detail.can_read_history &&
        !archived &&
        !['CANCELLED', 'SUPERSEDED'].includes(detail.status) && (
          <p>
            {detail.status === 'ISSUED'
              ? '核發或更正這份報告，請找專案經理：'
              : '核發請找專案經理：'}
            {detail.managers?.join('、') || '請向專案管理者確認經理名單'}。
          </p>
        )}
      {issueDialogOpen && (
        <ConfirmBox
          title="核發這份報告？"
          confirmLabel={busy ? '核發中…' : '確認核發'}
          busy={busy}
          onCancel={() => {
            setIssueDialogOpen(false)
            setReviewed(null)
          }}
          confirmDisabled={
            !reviewed || uncertain || archived || Boolean(archiveRefused)
          }
          onConfirm={() => perform('issue')}
        >
          {busy ? (
            <>
              <p>{detail.name ?? detail.document_number}</p>
              <Notice variant="info" autoReveal={false}>
                <p>正在核發。正在產生文件，約需一分鐘。</p>
              </Notice>
            </>
          ) : (
            <>
              <p>
                {detail.name && <>{detail.name}（</>}
                編號{' '}
                <span className="report-identity-token">
                  {detail.document_number}
                </span>
                ，
                <span className="report-identity-token">
                  版次 {api.reportLetter(detail)}
                </span>
                {detail.name ? '）。' : '。'}
              </p>
              <p>
                核發後內容固定；一般更正沿用同一版次，只有業主高層退回紙本重新進件才升版。
              </p>
              <p>
                核發不會自動登記送出；
                {(detail.numbering?.send_no ?? detail.send_no ?? 1) === 1
                  ? '第一次登記送出才算第 1 次。'
                  : `這次登記送出才算第 ${detail.numbering?.send_no ?? detail.send_no} 次。`}
              </p>
              <p>
                {detail.review_counts?.points ?? '—'} 個檢查項目、
                {detail.review_counts?.photos ?? '—'} 張照片。
              </p>
              {detail.revision > 1 && detail.current_revision_label && (
                <p>會取代現行版 {detail.current_revision_label}</p>
              )}
              {reviewDefectSummary && (
                <Notice variant="warning" autoReveal={false}>
                  {`產生時：${reviewDefectSummary}。業主會看到產生時的判定。`}
                </Notice>
              )}
              {hasSpotCheckItems(detail.coverage) && (
                <Notice variant="info" autoReveal={false}>
                  {SPOT_CHECK_LAYOUT_NOTE}
                </Notice>
              )}
              <OmittedNonconforming issues={detail.selection_issues} />
              <p>請先下載並核對預覽。</p>
              {feedback}
            </>
          )}
          {!reviewed && !uncertain && !archiveRefused && (
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void reloadIssuePreview()}
            >
              {refreshing ? '重新載入中…' : '重新載入'}
            </button>
          )}
        </ConfirmBox>
      )}
      {revising && (
        <ConfirmBox
          title="更正這份報告"
          confirmLabel="開始更正"
          confirmDisabled={
            !note.trim() ||
            note.trim().length > 2000 ||
            !previousSentChoiceValid ||
            uncertain ||
            archived ||
            Boolean(archiveRefused) ||
            Boolean(hasWorking)
          }
          confirmDisabledReason={
            !note.trim() ? '請填寫 2000 字以內的更正原因。' : undefined
          }
          busy={busy}
          onCancel={() => setRevising(false)}
          onConfirm={() => perform('revise')}
        >
          <p>
            {detail.name && <>{detail.name}（</>}
            編號{' '}
            <span className="report-identity-token">
              {detail.document_number}
            </span>
            ，
            <span className="report-identity-token">
              版次 {api.reportLetter(detail)}
            </span>
            {detail.name ? '）。' : '。'}
            {currentRevisionSentence(detail)}
          </p>
          {detail.paper_returned_on ? (
            <p>
              業主高層已退回紙本，新版會是版次{' '}
              {api.nextReportLetter(api.reportLetter(detail))}
              ，送出次數重新從第 1 次算。
            </p>
          ) : detail.sent_on ? (
            <p>
              改完還是版次 {api.reportLetter(detail)}，記成第{' '}
              {(detail.numbering?.send_no ?? detail.send_no ?? 1) + 1}{' '}
              次送出。已印出的紙本請收回，送出後重印。
            </p>
          ) : (
            <p>
              選「還沒送出」，這份會在紀錄標示「未送出，已換掉」；漏登會讓兩份都印成第
              1 次送出。
            </p>
          )}
          {'sent_on' in detail && detail.sent_on == null && (
            <fieldset className="report-previous-sent">
              <legend>
                這份版次 {api.reportLetter(detail)} 已經送給業主了嗎？
              </legend>
              <label>
                <input
                  type="radio"
                  name="previous-sent"
                  checked={previousSent === 'yes'}
                  onChange={() => {
                    setPreviousSent('yes')
                    setPreviousSentOn(todayTaipei)
                  }}
                />
                已送出（補登送出）
              </label>
              <label>
                <input
                  type="radio"
                  name="previous-sent"
                  checked={previousSent === 'no'}
                  onChange={() => setPreviousSent('no')}
                />
                還沒送出
              </label>
              {previousSent === 'yes' && (
                <label>
                  送出日期
                  <OptionalDateInput
                    id={`previous-sent-${detail.id}`}
                    type="date"
                    min={issuedTaipei}
                    max={todayTaipei}
                    value={previousSentOn}
                    aria-invalid={!previousSentDateValid}
                    aria-describedby={
                      !previousSentDateValid
                        ? `previous-sent-date-error-${detail.id}`
                        : undefined
                    }
                    onChange={(event) => setPreviousSentOn(event.target.value)}
                  />
                  {!previousSentDateValid && (
                    <FieldError id={`previous-sent-date-error-${detail.id}`}>
                      日期須介於核發日與今天。
                    </FieldError>
                  )}
                </label>
              )}
            </fieldset>
          )}
          <div className="report-correction-reason">
            <label htmlFor={`report-revision-note-${detail.id}`}>
              要改什麼、為什麼
            </label>
            <textarea
              id={`report-revision-note-${detail.id}`}
              required
              aria-required="true"
              maxLength={2000}
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
            <p className="field-hint">
              核發後，查閱人員會在報告頁看到這段修訂說明。
            </p>
          </div>
          {feedback}
        </ConfirmBox>
      )}
      {detail.revision_note && !showCorrectionBanner && (
        <p>修訂說明：{detail.revision_note}</p>
      )}
    </section>
  )
}
