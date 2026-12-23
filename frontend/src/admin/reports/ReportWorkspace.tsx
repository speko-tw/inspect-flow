import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'

import { HttpError, httpErrorMessage, isForbidden } from '../../http'
import { Notice } from '../../ui/Notice'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { buildSelections, describeGenerationError } from './generation'
import type { GenerationFailure } from './generation'
import { ReportDetailView } from './ReportDetailView'
import ReportForm from './ReportForm'
import { ReportList } from './ReportList'
import { ReportSourcePicker } from './ReportPreviewPage'
import { ReportSteps } from './ReportSteps'
import './ReportWorkspace.css'

/** 改挑選範圍後，名稱與欄位預設值若變了，記下是哪一份報告的建議。 */
interface Proposal {
  reportId: string
  values: Record<string, string>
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
  const [loadedKey, setLoadedKey] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [savedNote, setSavedNote] = useState('')
  const [failure, setFailure] = useState<GenerationFailure | null>(null)
  const [generatedTick, setGeneratedTick] = useState(0)
  const [discarding, setDiscarding] = useState<string | null>(null)
  const [discardError, setDiscardError] = useState('')
  const [selectionConflict, setSelectionConflict] = useState(false)
  const [pickerKey, setPickerKey] = useState(0)
  const [proposal, setProposal] = useState<Proposal | null>(null)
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
  // 網址指向的報告才算載入完成；換報告時不先清掉畫面，
  // 否則離開確認還沒決定，使用者填的內容就已經不見了。
  const ready = detail !== null && detail.id === reportId
  const loadKey = `${projectId}|${reportId}|${reload}`
  const loading = loadedKey !== loadKey

  useEffect(() => {
    let active = true
    const request = reportId
      ? api.getReport(projectId, reportId)
      : api.listReports(projectId)
    request
      .then((result) => {
        if (!active) return
        setError('')
        setForbidden(false)
        if ('items' in result) {
          setRecords(result.items)
          setCursor(result.next_cursor)
        } else setDetail(result)
      })
      .catch((caught: unknown) => {
        if (!active) return
        // 唯讀成員沒有報告讀取權限：用白話說明，不丟權限錯誤。
        if (isForbidden(caught)) setForbidden(true)
        else setError(httpErrorMessage(caught))
      })
      .finally(() => {
        if (active) setLoadedKey(loadKey)
      })
    return () => {
      active = false
    }
  }, [projectId, reportId, reload, loadKey])

  // 產製是同步 HTTP 請求；其他分頁仍可讀已提交的 RUNNING attempt。
  // 超過 lease 的 attempt 由 GET 回收，故重整後也能恢復可重試狀態。
  useEffect(() => {
    if (detail?.status !== 'GENERATING' || mode === 'form') return
    const timer = window.setTimeout(() => setReload((v) => v + 1), 3000)
    return () => window.clearTimeout(timer)
  }, [detail, mode])

  function go(id?: string, nextMode?: string) {
    setError('')
    setMessage('')
    setSavedNote('')
    setFailure(null)
    setSelectionConflict(false)
    setParams({
      ...(id ? { report: id } : {}),
      ...(nextMode ? { mode: nextMode } : {}),
    })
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

  /** 存挑選範圍；成功回傳「要導覽時才執行」的動作，讓離開確認不誤攔。 */
  async function continueSelection(
    items: api.ReportPreviewItem[],
    excluded: Set<string>,
  ): Promise<(() => void) | void> {
    let proceed: (() => void) | undefined
    await operation(async () => {
      setSelectionConflict(false)
      const selections = buildSelections(items, excluded)
      if (selections.length > 10000) {
        throw new Error('選取內容太多，請縮小範圍後再試。')
      }
      let id = reportId
      if (id) {
        const previous = ready ? detail : await api.getReport(projectId, id)
        try {
          await api.saveReportSelections(
            projectId,
            id,
            selections,
            previous.form_revision,
          )
        } catch (caught: unknown) {
          if (caught instanceof HttpError && caught.status === 409) {
            setSelectionConflict(true)
            setError(
              caught.code === 'request.validation_failed' ||
                caught.code === 'report.selection_outdated'
                ? httpErrorMessage(caught)
                : '別的分頁或同事剛改過這份報告，你的挑選還沒有存進去。',
            )
            return
          }
          throw caught
        }
        const next = await api.getReport(projectId, id)
        // 範圍存檔已經讓表單版次往前，表單必須拿最新的，否則存檔會 409。
        setDetail(next)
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
        setProposal({ reportId: id, values: changed })
      } else {
        id = (await api.createReportDraft(projectId, selections)).id
      }
      const target = id
      proceed = () => go(target, 'form')
    })
    return proceed
  }

  async function generate() {
    if (!ready) return
    const id = detail.id
    await operation(async () => {
      setMessage('')
      setFailure(null)
      try {
        await api.regenerateReport(projectId, id)
        if (alive.current && currentReport.current === id) {
          setDetail(await api.getReport(projectId, id))
          setMessage('預覽已產生，請下載核對。')
          setGeneratedTick((tick) => tick + 1)
        }
      } catch (caught: unknown) {
        if (alive.current && currentReport.current === id) {
          setDetail(await api.getReport(projectId, id))
          setFailure(describeGenerationError(caught))
        }
      }
    })
  }

  async function discard(id: string) {
    setDiscardError('')
    await guard.run(async () => {
      setBusy(true)
      try {
        await api.discardReport(projectId, id)
        setDiscarding(null)
        setReload((v) => v + 1)
        setMessage('草稿已捨棄。')
      } catch (caught: unknown) {
        if (alive.current) setDiscardError(httpErrorMessage(caught))
      } finally {
        if (alive.current) setBusy(false)
      }
    })
  }

  if (reportId && !ready && !error && !forbidden)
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
          key={`${pickerKey}-${detail?.form_revision ?? 0}`}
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
            go(reportId ?? undefined, reportId ? 'form' : undefined)
          }
        />
        {busy && <Notice variant="info">正在保存挑選範圍…</Notice>}
        {error && (
          <Notice variant="error">
            <p>{error}</p>
            {selectionConflict && (
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setSelectionConflict(false)
                  setPickerKey((key) => key + 1)
                  setReload((v) => v + 1)
                }}
              >
                載入最新內容
              </button>
            )}
          </Notice>
        )}
      </section>
    )

  if (mode === 'form' && ready && canGenerate)
    return (
      <ReportForm
        key={`${detail.id}-${detail.form_revision}`}
        detail={detail}
        projectId={projectId}
        proposed={proposal?.reportId === detail.id ? proposal.values : {}}
        onBack={() => go()}
        onReload={() => setReload((v) => v + 1)}
        onSelect={(saved) => {
          setDetail(saved)
          setParams({ report: saved.id, mode: 'select' })
        }}
        onSaved={(saved, generateAfter) => {
          setDetail(saved)
          setProposal(null)
          setParams({ report: saved.id })
          setFailure(null)
          setMessage(generateAfter ? '預覽已產生，請下載核對。' : '')
          setSavedNote(generateAfter ? '' : '草稿已儲存，可以從列表繼續填寫。')
          if (generateAfter) setGeneratedTick((tick) => tick + 1)
        }}
      />
    )

  if (reportId && ready)
    return (
      <>
        {savedNote && <Notice variant="success">{savedNote}</Notice>}
        <ReportDetailView
          detail={detail}
          projectId={projectId}
          canGenerate={canGenerate}
          busy={busy}
          failure={failure}
          error={error}
          message={message}
          generatedTick={generatedTick}
          onGenerate={() => void generate()}
          onEditForm={() => go(detail.id, 'form')}
          onReselect={() => go(detail.id, 'select')}
          onBack={() => go()}
        />
      </>
    )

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
            onClick={() => go(undefined, 'select')}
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
      {forbidden && (
        <p className="report-panel">
          目前還沒有可看的正式報告。報告核發後，會顯示在這裡。
        </p>
      )}
      {error && (
        <Notice variant="error">
          {error}
          <button type="button" onClick={() => setReload((v) => v + 1)}>
            重新載入
          </button>
        </Notice>
      )}
      {!loading && !error && !forbidden && records.length === 0 && (
        <p className="report-panel">
          還沒有報告。先勾選要放進報告的查核項目。
        </p>
      )}
      <ReportList
        records={records}
        canGenerate={canGenerate}
        busy={busy}
        discarding={discarding}
        discardError={discardError}
        message={message}
        onOpen={(id, form) => go(id, form ? 'form' : undefined)}
        onAskDiscard={(id) => {
          setDiscardError('')
          setDiscarding(id)
        }}
        onConfirmDiscard={discard}
      />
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
