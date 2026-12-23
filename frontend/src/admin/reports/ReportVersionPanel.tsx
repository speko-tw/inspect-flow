import { useEffect, useState } from 'react'

import { HttpError } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../ui/navigation'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { formatTime, STATUS_LABELS } from './format'

/** R4 核發與新版操作，核對識別隨確認框固定，失敗不丟失修訂說明。 */
export function ReportVersionPanel({
  detail,
  projectId,
  archived,
  onChanged,
  onOpen,
  onBusyChange,
}: {
  detail: api.ReportDetail
  projectId: string
  archived: boolean
  onChanged: () => void
  onOpen: (id: string) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const [reviewed, setReviewed] = useState<string | null>(null)
  const [revising, setRevising] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)
  const [versions, setVersions] = useState<api.ReportVersion[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [issuedHere, setIssuedHere] = useState(false)
  const [historyReload, setHistoryReload] = useState(0)
  const guard = useSubmitGuard()
  const leave = useUnsavedNavigationGuard(revising && Boolean(note))
  const formal = ['ISSUED', 'SUPERSEDED'].includes(detail.status)
  const canIssue = detail.can_issue && !archived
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

  async function perform(kind: 'issue' | 'revise') {
    await guard.run(async () => {
      setBusy(true)
      onBusyChange?.(true)
      setError('')
      setChanged(false)
      try {
        if (kind === 'issue' && reviewed) {
          await api.issueReport(projectId, detail.id, reviewed)
          setReviewed(null)
          setIssuedHere(true)
          onChanged()
        } else if (kind === 'revise') {
          const result = await api.reviseReport(projectId, detail.id, note)
          leave.allowNavigation(() => onOpen(result.report_id))
        }
      } catch (caught) {
        if (caught instanceof HttpError && caught.status === 409) {
          setReviewed(null)
          setChanged(true)
          const messages: Record<string, string> = {
            'report.source_changed':
              '內容剛被更新，請重新核對。已載入最新內容；資料已變動時，請重新產生預覽。',
            'report.preview_changed':
              '內容剛被更新，請重新核對。已載入最新預覽。',
            'report.already_issued':
              '這份報告已經核發。已載入最新狀態，請下載正式檔。',
            'report.revision_exists':
              '這份報告已經有新版草稿。請從版次歷史繼續處理。',
            'report.photo_retry':
              '照片正由另一份報告處理，這次沒有核發。請稍後重試。',
          }
          setError(
            messages[caught.code ?? ''] ??
              '報告狀態已改變，這次操作沒有完成。已載入最新內容，請重新確認。',
          )
          onChanged()
        } else {
          setError(
            kind === 'issue'
              ? '核發沒有完成，尚未提供正式檔。請確認轉檔服務與照片後重試。'
              : '新版草稿沒有建立成功，請重試。修訂說明已保留。',
          )
        }
      } finally {
        setBusy(false)
        onBusyChange?.(false)
      }
    })
  }

  return (
    <section className="report-version-panel" aria-label="核發與版次">
      <UnsavedLeaveBox guard={leave} />
      {!formal && detail.revision > 1 && (
        <Notice variant="info" autoReveal={false}>
          這是新版草稿，原核發版仍是現行版。下一步：由專案工程師核對內容並產生預覽，再由專案經理核發。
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
              ? '這是已被新版取代的舊版，請從版次歷史切換到現行版。'
              : '這是現行核發版。系統不會幫你寄出。下一步：下載 PDF → 列印 → 請業主簽名。'}
            <p>核發後內容不能修改；需要更正時請由專案經理出新版。</p>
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
      {detail.status === 'PENDING_ISSUE' &&
        !detail.preview_stale &&
        canIssue && (
          <div className="report-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !detail.snapshot_id}
              onClick={() => {
                setError('')
                setReviewed(detail.snapshot_id ?? null)
              }}
            >
              核發報告
            </button>
          </div>
        )}
      {detail.status === 'ISSUED' && canIssue && !revising && (
        <button
          type="button"
          onClick={() => {
            setError('')
            setRevising(true)
          }}
        >
          出新版
        </button>
      )}
      {!detail.can_issue && !archived && (
        <p>
          核發或出新版請找專案經理：
          {detail.managers?.join('、') || '請向專案管理者確認經理名單'}。
        </p>
      )}
      {reviewed && (
        <ConfirmBox
          title="核發這份報告？"
          confirmLabel="確認核發"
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
          {Boolean(detail.review_counts?.nonconforming) && (
            <p className="report-row-note">
              這份報告有 {detail.review_counts!.nonconforming}{' '}
              個不符合，業主會看到。 要先改善請按「取消」。
            </p>
          )}
          <p>請先下載並核對預覽。核發後內容不能修改，更正必須出新版。</p>
          {error && <Notice variant="error">{error}</Notice>}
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
          {error && <Notice variant="error">{error}</Notice>}
        </ConfirmBox>
      )}
      {busy && (
        <Notice variant="info">
          {reviewed
            ? '正在核發，正式 DOCX 與 PDF 都完成後才算核發成功。'
            : '正在建立新版草稿…'}
        </Notice>
      )}
      {error && ((!reviewed && !revising) || changed) && (
        <Notice variant="error">{error}</Notice>
      )}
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
