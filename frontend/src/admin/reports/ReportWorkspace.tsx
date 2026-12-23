import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'

import { httpErrorMessage } from '../../http'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { Notice } from '../../ui/Notice'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import {
  buildSelections,
  describeGenerationError,
  photoLabels,
} from './generation'
import { ReportSourcePicker } from './ReportPreviewPage'
import ReportForm from './ReportForm'
import './ReportWorkspace.css'

const labels: Record<string, string> = {
  DRAFT: '草稿',
  GENERATING: '產生中',
  PENDING_ISSUE: '待核發',
  EXPIRED: '資料已變動',
  ISSUED: '已核發',
  SUPERSEDED: '已被新版取代',
  CANCELLED: '已捨棄',
}

/** 原型的三個有序步驟，手機保留完整文字與目前步驟。 */
export function ReportSteps({ step }: { step: number }) {
  return (
    <ol className="report-steps" aria-label="新增報告的步驟">
      {['挑選項目', '填寫資料', '產生與下載'].map((label, index) => (
        <li key={label} aria-current={step === index + 1 ? 'step' : undefined}>
          <span>{index + 1}</span>
          {label}
          {index + 1 < step && <small>已完成</small>}
        </li>
      ))}
    </ol>
  )
}

/** R3 報告列表、草稿接續與同份報告重產入口。 */
export default function ReportWorkspace({
  canGenerate = false,
}: {
  canGenerate?: boolean
}) {
  const { projectId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const reportId = params.get('report')
  const mode = params.get('mode')
  const [records, setRecords] = useState<api.ReportRecord[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [detail, setDetail] = useState<api.ReportDetail | null>(null)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [discarding, setDiscarding] = useState<string | null>(null)
  const [proposed, setProposed] = useState<Record<string, string>>({})
  const guard = useSubmitGuard()
  const alive = useRef(true)
  const currentReport = useRef(reportId)
  useEffect(() => {
    currentReport.current = reportId
  }, [reportId])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    let active = true
    const request = reportId
      ? api.getReport(projectId, reportId)
      : api.listReports(projectId)
    request
      .then((result) => {
        if (!active) return
        setError('')
        if ('items' in result) {
          setRecords(result.items)
          setCursor(result.next_cursor)
        } else setDetail(result)
      })
      .catch((caught: unknown) => {
        if (active) setError(httpErrorMessage(caught))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, reportId, reload])

  // 產製是同步 HTTP 請求；其他分頁仍可讀已提交的 RUNNING attempt。
  // 超過 lease 的 attempt 由 GET 回收，故重整後也能恢復可重試狀態。
  useEffect(() => {
    if (detail?.status !== 'GENERATING' || mode === 'form') return
    const timer = window.setTimeout(() => setReload((v) => v + 1), 3000)
    return () => window.clearTimeout(timer)
  }, [detail, mode])

  function navigate(id?: string, nextMode?: string) {
    setError('')
    setMessage('')
    setDetail(null)
    setLoading(true)
    setParams({
      ...(id ? { report: id } : {}),
      ...(nextMode ? { mode: nextMode } : {}),
    })
    setReload((v) => v + 1)
  }

  async function operation(action: () => Promise<void>) {
    await guard.run(async () => {
      setBusy(true)
      setError('')
      try {
        await action()
      } catch (caught: unknown) {
        if (alive.current) setError(httpErrorMessage(caught))
      } finally {
        if (alive.current) setBusy(false)
      }
    })
  }

  async function continueSelection(
    items: api.ReportPreviewItem[],
    excluded: Set<string>,
  ) {
    await operation(async () => {
      const selections = buildSelections(items, excluded)
      if (selections.length > 10000) {
        throw new Error('選取內容太多，請縮小範圍後再試。')
      }
      let id = reportId
      if (id) {
        const previous = detail ?? (await api.getReport(projectId, id))
        await api.saveReportSelections(
          projectId,
          id,
          selections,
          previous.form_revision,
        )
        const next = await api.getReport(projectId, id)
        const changed: Record<string, string> = {}
        if (
          previous.name &&
          next.default_name &&
          previous.name !== next.default_name
        ) {
          changed.name = next.default_name
        }
        for (const [key, value] of Object.entries(next.defaults)) {
          const old =
            key === 'name' ? previous.name : previous.text_fields[key]
          if (old && old !== value) changed[key] = value
        }
        setProposed(changed)
      } else {
        id = (await api.createReportDraft(projectId, selections)).id
      }
      navigate(id, 'form')
    })
  }

  async function generate() {
    if (!detail) return
    await operation(async () => {
      setMessage(
        '報告正在產生，完成時間依內容而定。離開可能中斷連線；可從列表查看結果，未完成時再重試。',
      )
      try {
        await api.regenerateReport(projectId, detail.id)
        if (alive.current && currentReport.current === detail.id) {
          setDetail(await api.getReport(projectId, detail.id))
          setMessage('報告已產生，請下載預覽核對。')
        }
      } catch (caught: unknown) {
        if (alive.current && currentReport.current === detail.id) {
          setDetail(await api.getReport(projectId, detail.id))
          const failure = describeGenerationError(caught, photoLabels([]))
          setError([failure.message, ...failure.photos].join('；'))
          setMessage('')
        }
      }
    })
  }

  if (reportId && !detail && !error)
    return (
      <Notice variant="info" autoReveal={false}>
        載入報告…
      </Notice>
    )

  if (mode === 'select')
    return (
      <section className="report-workspace">
        <ReportSteps step={1} />
        <ReportSourcePicker
          canGenerate={canGenerate}
          busy={busy}
          initialExcludedCaptionIds={detail?.selections
            .filter(
              (entry) =>
                entry.selection_type === 'evidence' &&
                entry.selected &&
                !detail.selections.some(
                  (caption) =>
                    caption.selection_type === 'evidence_caption' &&
                    caption.selected &&
                    caption.source_record_id === entry.source_record_id,
                ),
            )
            .map((entry) => entry.source_record_id)}
          initialSelections={detail?.selections
            .filter(
              (entry) =>
                entry.selection_type === 'inspection_item' && entry.selected,
            )
            .map((entry) => entry.source_record_id)}
          onContinue={continueSelection}
          onReturn={() =>
            navigate(reportId ?? undefined, reportId ? 'form' : undefined)
          }
        />
        {busy && <Notice variant="info">正在保存挑選範圍…</Notice>}
        {error && <Notice variant="error">{error}</Notice>}
      </section>
    )

  if (mode === 'form' && detail && canGenerate)
    return (
      <ReportForm
        key={detail.id}
        detail={detail}
        projectId={projectId}
        proposed={proposed}
        onBack={() => navigate()}
        onSelect={(saved) => {
          setDetail(saved)
          setParams({ report: saved.id, mode: 'select' })
        }}
        onSaved={(saved, generateAfter) => {
          setDetail(saved)
          setProposed({})
          setParams({ report: saved.id })
          setMessage(generateAfter ? '' : '草稿已儲存，可以從列表繼續填寫。')
        }}
      />
    )

  if (reportId && detail) {
    const editable = ['DRAFT', 'PENDING_ISSUE', 'EXPIRED'].includes(
      detail.status,
    )
    const hasPreview = Boolean(detail.downloads.docx || detail.downloads.pdf)
    const old = detail.preview_form
    return (
      <section className="report-workspace">
        <ReportSteps step={3} />
        <header className="report-titlebar">
          <div>
            <h2>報告詳情</h2>
            <p>{detail.name ?? detail.document_number}</p>
          </div>
          <button type="button" onClick={() => navigate()}>
            回到報告列表
          </button>
        </header>
        <section className="report-panel">
          <h3>{labels[detail.status] ?? detail.status}</h3>
          <p>
            {detail.document_number} 版次 {detail.revision_label}
          </p>
          {detail.preview_stale && hasPreview && (
            <Notice variant="info">
              資料已變動。舊預覽保留產製當時的內容；請重新產生後再核對。
            </Notice>
          )}
          {hasPreview && (
            <div className="report-preview-grid">
              <div className="report-paper" aria-label="產製當時的報告文字">
                <strong>
                  {old?.text_fields?.['header.project.name'] ?? '預覽文件'}
                </strong>
                <p>{old?.name ?? '請下載檔案檢視完整內容'}</p>
                <p>{old?.document_number ?? detail.document_number}</p>
                <span>預覽</span>
              </div>
              <div>
                <h3>下載預覽</h3>
                <p>以產製當時的資料為準，尚未核發。</p>
                <div className="report-actions">
                  {(['docx', 'pdf'] as const).map(
                    (extension) =>
                      detail.downloads[extension] && (
                        <a
                          className="btn-secondary"
                          key={extension}
                          href={api.previewDownloadUrl(
                            detail.downloads[extension]!,
                          )}
                        >
                          {detail.preview_stale ? '過期・僅供核對 ' : '下載 '}
                          {extension.toUpperCase()}
                        </a>
                      ),
                  )}
                </div>
              </div>
            </div>
          )}
          <details>
            <summary>目前表單與改過的欄位</summary>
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
          {canGenerate && editable && (
            <div className="report-actions">
              <button
                className="btn-primary"
                disabled={busy}
                aria-busy={busy}
                type="button"
                onClick={() => void generate()}
              >
                {busy ? '產生中…' : hasPreview ? '重新產生' : '產生報告'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setParams({ report: detail.id, mode: 'form' })}
              >
                {hasPreview ? '修改報告表單' : '繼續填寫'}
              </button>
            </div>
          )}
          {detail.status === 'GENERATING' && (
            <Notice variant="info" autoReveal={false}>
              報告仍在產生，完成時間依內容而定。此頁會自動更新；逾時後可重試。
            </Notice>
          )}
          {detail.last_attempt?.status === 'FAILED' && (
            <Notice variant="info">
              上次產生沒有完成，修正來源問題後可再試一次。
            </Notice>
          )}
          {message && <Notice variant="info">{message}</Notice>}
          {error && <Notice variant="error">{error}</Notice>}
        </section>
        <Link to={`/projects/${projectId}/inspection-items`}>
          前往查核項目修正來源
        </Link>
      </section>
    )
  }

  return (
    <section className="report-workspace">
      <header className="report-titlebar">
        <div>
          <h2>報告</h2>
          <p>從列表接續草稿，或下載已產生的報告。</p>
        </div>
        {canGenerate && (
          <button
            type="button"
            className="btn-primary"
            onClick={() => navigate(undefined, 'select')}
          >
            新增報告
          </button>
        )}
      </header>
      {loading && (
        <Notice variant="info" autoReveal={false}>
          載入報告…
        </Notice>
      )}
      {error && (
        <Notice variant="error">
          {error}
          <button type="button" onClick={() => setReload((v) => v + 1)}>
            重新載入
          </button>
        </Notice>
      )}
      {!loading && !error && records.length === 0 && (
        <p className="report-panel">
          還沒有報告。先勾選要放進報告的查核項目。
        </p>
      )}
      <ul className="report-records">
        {records.map((record) => (
          <li key={record.id}>
            <div>
              <Link to={`?report=${record.id}`}>
                {record.name ?? record.document_number}
              </Link>
              <p>
                {record.document_number} 版次 {record.revision_label}
              </p>
            </div>
            <div>
              <span>{labels[record.status] ?? record.status}</span>
              {record.last_attempt?.status === 'FAILED' && (
                <p>上次產生失敗，可重試</p>
              )}
            </div>
            <div className="report-row-actions">
              <button
                type="button"
                onClick={() =>
                  navigate(
                    record.id,
                    canGenerate && record.status === 'DRAFT'
                      ? 'form'
                      : undefined,
                  )
                }
              >
                {canGenerate && record.status === 'DRAFT'
                  ? '繼續填寫'
                  : '查看報告'}
              </button>
              {canGenerate &&
                ['DRAFT', 'PENDING_ISSUE', 'EXPIRED'].includes(
                  record.status,
                ) && (
                  <button
                    className="btn-danger-outline"
                    type="button"
                    onClick={() => setDiscarding(record.id)}
                  >
                    捨棄草稿
                  </button>
                )}
              {discarding === record.id && (
                <ConfirmBox
                  variant="danger"
                  title="捨棄這份草稿？"
                  confirmLabel="確定捨棄"
                  busy={busy}
                  onCancel={() => setDiscarding(null)}
                  onConfirm={() =>
                    operation(async () => {
                      await api.discardReport(projectId, record.id)
                      setDiscarding(null)
                      setReload((v) => v + 1)
                      setMessage('草稿已捨棄。')
                    })
                  }
                >
                  <p>
                    {record.name ?? record.document_number}：預覽將無法下載。
                    編號不回收，系統預設序號不會倒退。
                  </p>
                  {error && <Notice variant="error">{error}</Notice>}
                </ConfirmBox>
              )}
            </div>
          </li>
        ))}
      </ul>
      {message && <Notice variant="info">{message}</Notice>}
      {cursor && (
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() =>
            void operation(async () => {
              const result = await api.listReports(projectId, cursor)
              setRecords((current) => [...current, ...result.items])
              setCursor(result.next_cursor)
            })
          }
        >
          載入更多
        </button>
      )}
    </section>
  )
}
