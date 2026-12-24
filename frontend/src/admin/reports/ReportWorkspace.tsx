import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'

import { HttpError, httpErrorMessage, isForbidden } from '../../http'
import { Notice } from '../../ui/Notice'
import {
  useProjectLifecycleState,
  useProjectLifecycleChange,
} from '../projectHome/ProjectSectionShell'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { describeReportError } from './errors'
import { buildSelections, describeGenerationError } from './generation'
import type { GenerationFailure } from './generation'
import { ReportDetailView } from './ReportDetailView'
import ReportForm from './ReportForm'
import { ReportList } from './ReportList'
import { ReportSourcePicker } from './ReportPreviewPage'
import { ReportSteps } from './ReportSteps'
import './ReportWorkspace.css'

/** R3 報告列表、草稿接續與同份報告重產入口。 */
export default function ReportWorkspace({
  canGenerate: allowed = false,
}: {
  canGenerate?: boolean
}) {
  // 專案封存時所有內容唯讀（DOM-R94）；結案仍可編修與產生。
  const lifecycle = useProjectLifecycleState()
  const changeLifecycle = useProjectLifecycleChange()
  const [archivedHere, setArchivedHere] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const archived = lifecycle === 'ARCHIVED' || archivedHere
  const canGenerate = allowed && !archived && !uncertain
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
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // 只有「重新產生」才顯示產生中；核發與出新版也會讓 busy 為 true。
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [savedNote, setSavedNote] = useState('')
  const [failure, setFailure] = useState<GenerationFailure | null>(null)
  const [generatedTick, setGeneratedTick] = useState(0)
  const [discarding, setDiscarding] = useState<string | null>(null)
  const [discardError, setDiscardError] = useState('')
  const [selectionConflict, setSelectionConflict] = useState(false)
  const [pickerKey, setPickerKey] = useState(0)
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
        setUncertain(false)
        setCurrentId(null)
        if ('items' in result) {
          setRecords(result.items)
          setCursor(result.next_cursor)
        } else setDetail(result)
      })
      .catch((caught: unknown) => {
        if (!active) return
        // 唯讀成員沒有報告讀取權限：用白話說明，不丟權限錯誤。
        if (isForbidden(caught)) {
          setForbidden(true)
          const details = caught instanceof HttpError ? caught.details : null
          setCurrentId(
            details &&
              typeof details === 'object' &&
              'current_report_id' in details &&
              typeof details.current_report_id === 'string'
              ? details.current_report_id
              : null,
          )
        } else setError(httpErrorMessage(caught))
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
    setForbidden(false)
    setUncertain(false)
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
        if (alive.current)
          setError(describeReportError(caught, 'save').message)
      } finally {
        if (alive.current) setBusy(false)
      }
    })
  }

  /** 存挑選範圍；成功回傳「要導覽時才執行」的動作，讓離開確認不誤攔。 */
  async function continueSelection(
    items: api.ReportPreviewItem[],
    excluded: Set<string>,
    templateVersionId?: string,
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
          // 依後端專用錯誤碼說明：別處改過、產生中、專案封存…
          if (caught instanceof HttpError && caught.status >= 400) {
            const view = describeReportError(caught, 'select')
            if (caught.status === 409 || caught.status === 422) {
              setSelectionConflict(view.reload)
              setError(view.message)
              return
            }
          }
          throw caught
        }
        const next = await api.getReport(projectId, id)
        // 範圍存檔已經讓表單版次往前，表單必須拿最新的，否則存檔會 409。
        setDetail(next)
      } else {
        id = (
          await api.createReportDraft(projectId, selections, templateVersionId)
        ).id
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
      setSavedNote('')
      setFailure(null)
      setGenerating(true)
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
      } finally {
        if (alive.current) setGenerating(false)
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
        if (alive.current)
          setDiscardError(describeReportError(caught, 'discard').message)
      } finally {
        if (alive.current) setBusy(false)
      }
    })
  }

  if (forbidden && reportId)
    return (
      <section className="report-panel">
        <p>你只能看現行版。</p>
        <div className="report-actions">
          {currentId && (
            <button type="button" onClick={() => go(currentId)}>
              看現行版
            </button>
          )}
          <button type="button" onClick={() => go()}>
            返回報告清單
          </button>
        </div>
      </section>
    )

  if (reportId && !ready && !error && !forbidden)
    return (
      <Notice variant="info" autoReveal={false}>
        載入報告…
      </Notice>
    )

  if (mode === 'select' && !archived)
    return (
      <section className="report-workspace">
        <ReportSteps step={1} />
        <ReportSourcePicker
          key={`${pickerKey}-${detail?.form_revision ?? 0}`}
          canGenerate={canGenerate}
          chooseTemplate={!reportId}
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
        onBack={() => go()}
        onReload={() => setReload((v) => v + 1)}
        onSelect={(saved) => {
          setDetail(saved)
          setParams({ report: saved.id, mode: 'select' })
        }}
        onSaved={(saved, generateAfter) => {
          setDetail(saved)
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
        <ReportDetailView
          detail={detail}
          projectId={projectId}
          canGenerate={canGenerate}
          busy={busy}
          generating={generating}
          failure={failure}
          error={error}
          message={message}
          generatedTick={generatedTick}
          revisionMessage={savedNote}
          onGenerate={() => void generate()}
          onEditForm={() => go(detail.id, 'form')}
          onReselect={() => go(detail.id, 'select')}
          onBack={() => go()}
          archived={archived}
          onArchived={() => {
            setArchivedHere(true)
            changeLifecycle('ARCHIVED')
          }}
          onUncertainChange={setUncertain}
          onChanged={(latest) => {
            if (latest && currentReport.current === latest.id)
              setDetail(latest)
            else if (!latest) setReload((v) => v + 1)
          }}
          onOpen={(id, notice) => {
            go(id)
            if (notice) setSavedNote(notice)
          }}
          onBusyChange={(active) => {
            setBusy(active)
            if (active) {
              setMessage('')
              setSavedNote('')
            }
          }}
        />
      </>
    )

  return (
    <section className="report-workspace">
      <header className="report-titlebar">
        <div>
          <h2>報告</h2>
          {allowed && <p>從列表接續草稿，或下載已產生的報告。</p>}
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
          你目前無法查看這個專案的報告，請向專案管理者確認權限。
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
          {canGenerate
            ? '還沒有報告。先勾選要放進報告的查核項目。'
            : '目前沒有可看的報告。核發後，現行正式版會列在這裡。'}
        </p>
      )}
      <ReportList
        records={records}
        canGenerate={canGenerate}
        archived={archived}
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
