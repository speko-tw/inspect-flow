import { useEffect, useRef, useState, type ReactNode } from 'react'

import { HttpError } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { revealElement } from '../../ui/reveal'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { formatTime, STATUS_LABELS } from './format'
import { ARCHIVED_MESSAGE } from './errors'
import { describeGenerationError, type GenerationFailure } from './generation'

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
  previewNotice,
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
  previewNotice?: ReactNode
}) {
  const [reviewed, setReviewed] = useState<string | null>(null)
  const [revising, setRevising] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const feedbackKey = `${detail.id}:${detail.snapshot_id}:${detail.status}`
  const [messageKey, setMessageKey] = useState(feedbackKey)
  const [failure, setFailure] = useState<GenerationFailure | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const [versions, setVersions] = useState<api.ReportVersion[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [issuedHere, setIssuedHere] = useState(false)
  const [historyReload, setHistoryReload] = useState(0)
  const actionRegion = useRef<HTMLDivElement>(null)
  // UDS-R18：只揭露變動提示會把重產留在視窗外，改為揭露完整操作區。
  useEffect(() => {
    if (detail.preview_stale) revealElement(actionRegion.current)
  }, [detail.preview_stale, detail.snapshot_id])
  const guard = useSubmitGuard()
  const leave = useUnsavedNavigationGuard(revising && Boolean(note))
  const formal = ['ISSUED', 'SUPERSEDED'].includes(detail.status)
  const canIssue = detail.can_issue && !archived && !uncertain
  const working = versions.find((row) =>
    ['DRAFT', 'PENDING_ISSUE', 'GENERATING', 'EXPIRED'].includes(row.status),
  )
  const current = versions.find((row) => row.is_current)
  const hasWorking = detail.has_working_revision || Boolean(working)
  useEffect(() => {
    if (!detail.can_read_history) return
    let active = true
    api
      .reportHistory(projectId, detail.id)
      .then((result) => {
        if (!active) return
        setVersions(result.items)
        setCursor(result.next_cursor)
        setHistoryError('')
      })
      .catch(() => {
        if (active) setHistoryError('版次歷史載入失敗，請重試。')
      })
    return () => {
      active = false
    }
  }, [
    projectId,
    detail.id,
    detail.status,
    detail.can_read_history,
    historyReload,
  ])

  async function readLatest() {
    const latest = await api.getReport(projectId, detail.id)
    onChanged(latest)
    return latest
  }

  // RPT-R14：連線失敗不代表交易失敗；只根據重新讀到的狀態與歷史下結論。
  async function reconcile(kind: 'issue' | 'revise') {
    setReviewed(null)
    try {
      const latest = await readLatest()
      setMessageKey(`${latest.id}:${latest.snapshot_id}:${latest.status}`)
      if (kind === 'issue') {
        if (['ISSUED', 'SUPERSEDED'].includes(latest.status)) {
          setIssuedHere(true)
          return
        }
        setError('重新確認後，這份報告仍待核發。請核對目前內容後再試。')
      } else {
        const history = await api.reportHistory(projectId, detail.id)
        setVersions(history.items)
        setCursor(history.next_cursor)
        const draft = history.items.find((row) =>
          ['DRAFT', 'PENDING_ISSUE', 'GENERATING', 'EXPIRED'].includes(
            row.status,
          ),
        )
        if (draft) {
          setRevising(false)
          leave.allowNavigation(() =>
            onOpen(
              draft.report_id,
              `已開啟新版 ${draft.revision_letter}，請確認修訂說明與內容。`,
            ),
          )
        } else
          setError(
            '重新確認後，尚未找到新版草稿。修訂說明已保留，請核對後再試。',
          )
      }
    } catch {
      setRevising(false)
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
    await guard.run(async () => {
      setBusy(true)
      setMessageKey(feedbackKey)
      onBusyChange?.(true)
      setError('')
      setFailure(null)
      try {
        if (kind === 'issue' && reviewed) {
          await api.issueReport(projectId, detail.id, reviewed)
          setReviewed(null)
          setIssuedHere(true)
          onChanged()
        } else if (kind === 'revise') {
          const result = await api.reviseReport(projectId, detail.id, note)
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
          [
            'STORAGE_UNAVAILABLE',
            'PDF_CONVERSION_FAILED',
            'PDF_CONVERSION_UNAVAILABLE',
            'INVALID_TEMPLATE',
            'TEMPLATE_MAPPING_MISMATCH',
            'GENERATION_FAILED',
          ].includes(String(caught.details.code))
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
          setRevising(false)
          onArchived?.()
          setError(onArchived ? '' : ARCHIVED_MESSAGE)
        } else if (caught instanceof HttpError && caught.status === 409) {
          setReviewed(null)
          setHistoryReload((value) => value + 1)
          if (caught.code === 'report.revision_exists') setRevising(false)
          const messages: Record<string, string> = {
            'report.source_changed':
              '內容剛被更新，請重新核對。資料已變動時，請重新產生預覽。',
            'report.preview_changed': '內容剛被更新，請重新核對最新預覽。',
            'report.already_issued': '這份報告已經核發。請下載正式檔。',
            'report.revision_exists':
              '這份報告已經有新版草稿，請接續處理新版。',
            'report.photo_retry': '照片正由另一份報告處理，請稍後再試核發。',
          }
          try {
            const latest = await readLatest()
            setMessageKey(
              `${latest.id}:${latest.snapshot_id}:${latest.status}`,
            )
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
        onBusyChange?.(false)
      }
    })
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
          onClick={() => {
            void readLatest()
              .then(() => {
                setUncertain(false)
                onUncertainChange?.(false)
                setError('')
              })
              .catch(() => {})
          }}
        >
          重新整理
        </button>
      )}
    </Notice>
  )

  return (
    <section className="report-version-panel" aria-label="核發與版次">
      <UnsavedLeaveBox guard={leave} />
      {!formal && !archived && (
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
                  ? '這是新版草稿，原核發版仍是現行版。請核對內容並產生預覽，再由專案經理核發。'
                  : '這是草稿，請核對內容並產生預覽，再由專案經理核發。'}
        </Notice>
      )}
      {formal && (
        <>
          <Notice
            variant="info"
            autoReveal={issuedHere}
            focusResult={issuedHere}
          >
            {detail.status === 'SUPERSEDED'
              ? '這是已被新版取代的舊版，請查看現行版。'
              : '這是現行核發版。系統不會幫你寄出。下一步：下載 PDF → 列印 → 請業主簽名。'}
            {detail.can_read_history && !archived && (
              <p>核發後內容不能修改；需要更正時請由專案經理出新版。</p>
            )}
          </Notice>
          <p>
            核發人：{detail.issued_by_name ?? '—'}；核發時間：
            {formatTime(detail.issued_at)}
          </p>
          <div className="report-actions">
            {(['docx', 'pdf'] as const).map(
              (ext) =>
                detail.issued_downloads?.[ext] && (
                  <a
                    key={ext}
                    className="btn-secondary"
                    href={api.previewDownloadUrl(
                      detail.issued_downloads[ext]!,
                    )}
                  >
                    下載正式 {ext.toUpperCase()}
                  </a>
                ),
            )}
          </div>
        </>
      )}
      {detail.status === 'ISSUED' && hasWorking && detail.can_read_history && (
        <Notice variant="info" autoReveal={false}>
          新版 {working?.revision_letter ?? '草稿'}{' '}
          進行中，核發前這一版仍是現行版。
          {working && (
            <button type="button" onClick={() => onOpen(working.report_id)}>
              看新版 {working.revision_letter}
            </button>
          )}
        </Notice>
      )}
      {detail.status === 'SUPERSEDED' && current && (
        <button type="button" onClick={() => onOpen(current.report_id)}>
          看現行版
        </button>
      )}
      <div ref={actionRegion} className="report-action-region">
        {previewNotice}
        <div
          className="report-actions report-primary-actions"
          aria-label="報告主要操作"
        >
          {detail.status === 'PENDING_ISSUE' &&
            !detail.preview_stale &&
            canIssue && (
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !detail.snapshot_id}
                onClick={() => {
                  setError('')
                  setFailure(null)
                  setReviewed(detail.snapshot_id ?? null)
                }}
              >
                核發報告
              </button>
            )}
          {actions}
          {detail.status === 'ISSUED' &&
            canIssue &&
            !hasWorking &&
            !revising && (
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setFailure(null)
                  setRevising(true)
                }}
              >
                出新版
              </button>
            )}
        </div>
      </div>
      {!detail.can_issue &&
        detail.can_read_history &&
        !archived &&
        !['CANCELLED', 'SUPERSEDED'].includes(detail.status) && (
          <p>
            核發或出新版請找專案經理：
            {detail.managers?.join('、') || '請向專案管理者確認經理名單'}。
          </p>
        )}
      {reviewed && reviewed === detail.snapshot_id && (
        <ConfirmBox
          title="核發這份報告？"
          confirmLabel={
            detail.review_counts?.nonconforming ? '仍要核發' : '確認核發'
          }
          busy={busy}
          onCancel={() => setReviewed(null)}
          onConfirm={() => perform('issue')}
        >
          <p>
            {detail.document_number} 版次 {detail.revision_label}
          </p>
          <p>
            {detail.review_counts?.items ?? '—'} 個查核項目、
            {detail.review_counts?.points ?? '—'} 個項次、
            {detail.review_counts?.photos ?? '—'} 張照片。
          </p>
          <p>
            使用樣板：{detail.template_name ?? '報告樣板'}
            {detail.template_version
              ? `（版本 ${detail.template_version}）`
              : ''}
          </p>
          <p>預覽產生時間：{formatTime(detail.generated_at)}</p>
          {detail.revision > 1 && detail.current_revision_label && (
            <p>會取代現行版 {detail.current_revision_label}</p>
          )}
          {Boolean(detail.review_counts?.nonconforming) && (
            <p className="notice notice-warning" role="note">
              這份報告有 {detail.review_counts!.nonconforming}{' '}
              個不符合，業主會看到。 要先改善請按「取消」。
            </p>
          )}
          <p>請先下載並核對預覽。核發後內容不能修改，更正必須出新版。</p>
          {feedback}
        </ConfirmBox>
      )}
      {revising && (
        <ConfirmBox
          title="建立新版草稿"
          confirmLabel="建立新版草稿"
          confirmDisabled={!note.trim()}
          confirmDisabledReason={
            !note.trim()
              ? '請先填寫修訂說明，讓大家知道這次更正了什麼。'
              : undefined
          }
          busy={busy}
          onCancel={() => setRevising(false)}
          onConfirm={() => perform('revise')}
        >
          <p>沿用文件編號；新版核發前，原版仍是現行版。</p>
          <label htmlFor={`report-revision-note-${detail.id}`}>修訂說明</label>
          <textarea
            id={`report-revision-note-${detail.id}`}
            required
            aria-required="true"
            maxLength={2000}
            value={note}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
          />
          {feedback}
        </ConfirmBox>
      )}
      {busy && (
        <Notice variant="info">
          {reviewed
            ? '正在核發，正式 DOCX 與 PDF 都完成後才算核發成功。'
            : '正在建立新版草稿…'}
        </Notice>
      )}
      {!reviewed && !revising && feedback}
      {detail.revision_note && <p>修訂說明：{detail.revision_note}</p>}
      {historyError && (
        <Notice variant="error" autoReveal={historyReload > 0}>
          {historyError}
          <button type="button" onClick={() => setHistoryReload((v) => v + 1)}>
            重試
          </button>
        </Notice>
      )}
      {(versions.length > 1 || cursor) && (
        <details className="report-history">
          <summary>
            版次歷史（{versions.length}
            {cursor ? '+' : ''}）
          </summary>
          <ol>
            {versions.map((version) => (
              <li key={version.report_id}>
                <button
                  type="button"
                  disabled={busy || version.report_id === detail.id}
                  onClick={() => onOpen(version.report_id)}
                >
                  版次 {version.revision_letter}・
                  {version.is_current
                    ? '現行版'
                    : STATUS_LABELS[version.status]}
                </button>
                <p>
                  {version.issued_by_name ?? '尚未核發'}{' '}
                  {formatTime(version.issued_at)}
                </p>
                {version.revision_note && <p>{version.revision_note}</p>}
              </li>
            ))}
          </ol>
          {cursor && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void guard.run(async () => {
                  setBusy(true)
                  try {
                    const result = await api.reportHistory(
                      projectId,
                      detail.id,
                      cursor,
                    )
                    setVersions((rows) => [...rows, ...result.items])
                    setCursor(result.next_cursor)
                    setHistoryError('')
                  } catch {
                    setHistoryError('版次歷史載入失敗，請重試。')
                  } finally {
                    setBusy(false)
                  }
                })
              }}
            >
              載入更多版次
            </button>
          )}
        </details>
      )}
    </section>
  )
}
