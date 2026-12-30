import { useEffect, useRef, useState } from 'react'
import {
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router'

import { ReportDefaultsSection } from './delivery/ReportDefaultsSection'
import { getWorkflowSummary } from '../projectHome/api'
import { PageHeader } from '../../components/PageHeader'
import { Button, DangerAction, DangerZone, RowActions } from '../../components'
import { ConfirmBox } from '../../ui/ConfirmBox'
import { HttpError, httpErrorMessage, isForbidden } from '../../http'
import { Notice } from '../../ui/Notice'
import {
  useProjectLifecycleState,
  useReportPrintCountChange,
  useProjectBreadcrumbLabel,
  useProjectLifecycleChange,
} from '../projectHome/ProjectSectionShell'
import { useSubmitGuard } from '../../ui/submitGuard'
import * as api from './api'
import { describeReportError } from './errors'
import { describeGenerationError } from './generation'
import type { GenerationFailure } from './generation'
import { ReportCoverage } from './ReportCoverage'
import { ReportDetailView } from './ReportDetailView'
import ReportForm from './ReportForm'
import { ReportList } from './ReportList'
import ReportNewPage from './new/ReportNewPage'
import { buildSelections, savedSelection } from './selectionModel'
import './ReportWorkspace.css'

const DISCARDABLE_STATUSES = ['DRAFT', 'PENDING_ISSUE', 'EXPIRED']

/** R3 報告列表、草稿接續與同份報告重產入口。 */
export default function ReportWorkspace({
  canGenerate: allowed = false,
  canReadHistory = false,
  canManage = false,
}: {
  canGenerate?: boolean
  canReadHistory?: boolean
  canManage?: boolean
}) {
  // 專案封存時所有內容唯讀（DOM-R94）；結案仍可編修與產生。
  const lifecycle = useProjectLifecycleState()
  const changeLifecycle = useProjectLifecycleChange()
  const [archivedHere, setArchivedHere] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const archived = lifecycle === 'ARCHIVED' || archivedHere
  const canGenerate = allowed && !archived && !uncertain
  const { projectId = '', reportId: pathReportId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const reportId = pathReportId ?? params.get('report')
  const [reload, setReload] = useState(0)
  const mode = params.get('mode')
  const printFilter = params.get('print_ready') === 'true'
  const [printCount, setPrintCount] = useState<number | undefined>()
  const publishPrintCount = useReportPrintCountChange()
  const [summaryTick, setSummaryTick] = useState(0)
  useEffect(() => {
    let active = true
    getWorkflowSummary(projectId)
      .then((summary) => {
        if (active) {
          setPrintCount(summary.reports?.print_ready)
          publishPrintCount(summary.reports?.print_ready)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [projectId, reload, summaryTick, publishPrintCount])
  const [records, setRecords] = useState<api.ReportRecord[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [detail, setDetail] = useState<api.ReportDetail | null>(null)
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
  const loadKey = `${projectId}|${reportId}|${reload}|${printFilter}`
  const loading = loadedKey !== loadKey
  useProjectBreadcrumbLabel(
    ready
      ? detail.name?.trim() || detail.document_number
      : reportId
        ? '報告詳情'
        : mode === 'select'
          ? '新報告'
          : mode === 'settings'
            ? '報告設定'
            : null,
  )

  useEffect(() => {
    let active = true
    const request = reportId
      ? api.getReport(projectId, reportId)
      : api.listReports(projectId, undefined, printFilter)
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
  }, [projectId, reportId, reload, loadKey, printFilter])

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
    if (pathReportId) {
      const base = `/projects/${projectId}/reports`
      navigate(
        id ? `${base}/${id}${nextMode ? `?mode=${nextMode}` : ''}` : base,
      )
    } else {
      setParams({
        ...(id ? { report: id } : {}),
        ...(nextMode ? { mode: nextMode } : {}),
      })
    }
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

  /** 重挑收錄範圍：把整張單展開後存進這份報告，成功才回到表單。 */
  async function saveSheetSelection(taskIds: string[]): Promise<void> {
    if (!reportId) return
    await operation(async () => {
      setSelectionConflict(false)
      const previous = ready
        ? detail
        : await api.getReport(projectId, reportId)
      // 仍在選取裡的單，保留它原本的收錄選擇（取消的檢查項目、照片不會被
      // 重新全選）；只有新加入的單才全選，被移除的單自然丟掉。用同一套
      // 選擇模型重建逐層勾選，上層取消的內容就不會被送成「收錄」。
      const sources = (await api.getReportCoverage(projectId)).filter(
        (item) => item.eligible,
      )
      const chosen = new Set(taskIds)
      const inReport = new Set(previous.coverage.map((entry) => entry.id))
      const saved = savedSelection(previous, sources).choices
      const items = sources.filter((item) => chosen.has(item.task_id))
      const merged = buildSelections(items, {
        items: new Set(
          items
            .filter(
              (item) => !inReport.has(item.id) || saved.items.has(item.id),
            )
            .map((item) => item.id),
        ),
        excluded: saved.excluded,
      })
      try {
        await api.saveReportSelections(
          projectId,
          reportId,
          merged,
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
      // 範圍存檔已經讓表單版次往前，表單必須拿最新的，否則存檔會 409。
      setDetail(await api.getReport(projectId, reportId))
      go(reportId, 'form')
    })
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
            ← 返回報告清單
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

  if (mode === 'select' && !reportId)
    return <Navigate replace to={`/projects/${projectId}/reports/new`} />

  if (mode === 'select' && reportId && !archived)
    return (
      <section className="report-workspace">
        <ReportNewPage
          key={`${pickerKey}-${detail?.form_revision ?? 0}`}
          canGenerate={canGenerate}
          reselect={{
            reportId,
            busy,
            onSave: (ids) => void saveSheetSelection(ids),
            onCancel: () => go(reportId, 'form'),
          }}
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

  if (
    mode === 'coverage' &&
    ready &&
    canGenerate &&
    DISCARDABLE_STATUSES.includes(detail.status)
  )
    return (
      <section className="report-workspace">
        <button type="button" onClick={() => go(detail.id)}>
          ← 返回這份報告
        </button>
        <h2>調整收錄內容</h2>
        <ReportCoverage
          key={`${detail.id}-${detail.form_revision}`}
          projectId={projectId}
          detail={detail}
          standalone
          onReload={() => setReload((v) => v + 1)}
          onSaved={(saved) => {
            setDetail(saved)
            go(saved.id)
          }}
        />
      </section>
    )

  if (mode === 'form' && ready && canGenerate)
    return (
      <ReportForm
        key={`${detail.id}-${detail.form_revision}`}
        detail={detail}
        projectId={projectId}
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
          setSavedNote(
            generateAfter
              ? ''
              : '草稿已儲存；可在報告詳情按「編輯報告草稿」繼續。',
          )
          if (generateAfter) setGeneratedTick((tick) => tick + 1)
        }}
      />
    )

  if (!reportId && mode === 'settings')
    return (
      <ReportDefaultsSection
        projectId={projectId}
        canManage={canManage && !archived}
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
          onCoverage={() => go(detail.id, 'coverage')}
          onBack={() => go()}
          archived={archived}
          onArchived={() => {
            setArchivedHere(true)
            changeLifecycle('ARCHIVED')
          }}
          onUncertainChange={setUncertain}
          onChanged={(latest) => {
            setSummaryTick((value) => value + 1)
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
        {canGenerate && DISCARDABLE_STATUSES.includes(detail.status) && (
          <DangerZone title="危險區">
            <DangerAction
              description={
                detail.revision > 1
                  ? '只取消這次更正；現行核發版會保留。'
                  : '初版取消後，文件編號可供新報告重用；流水號不會倒退。'
              }
              action={
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    setDiscardError('')
                    setDiscarding(detail.id)
                  }}
                >
                  {detail.revision > 1 ? '取消這次更正' : '刪除草稿'}
                </Button>
              }
            />
          </DangerZone>
        )}
        {discarding === detail.id && (
          <div className="report-discard-confirm">
            <ConfirmBox
              variant="danger"
              title={detail.revision > 1 ? '取消這次更正？' : '刪除這份草稿？'}
              confirmLabel={detail.revision > 1 ? '確認取消' : '確認刪除'}
              busy={busy}
              onCancel={() => setDiscarding(null)}
              onConfirm={() => discard(detail.id)}
            >
              <p>
                {detail.name ?? detail.document_number}：預覽將無法下載。
                {detail.revision === 1
                  ? '初版會釋放文件編號；流水號不會倒退。'
                  : '原報告繼續保留文件編號；流水號不會倒退。'}
              </p>
              {discardError && <Notice variant="error">{discardError}</Notice>}
            </ConfirmBox>
          </div>
        )}
      </>
    )

  return (
    <section className="report-workspace">
      <PageHeader
        title="報告"
        action={
          <RowActions>
            {canManage && (
              <Button onClick={() => setParams({ mode: 'settings' })}>
                報告設定
              </Button>
            )}
            {canGenerate && (
              <Button
                variant="primary"
                onClick={() => navigate(`/projects/${projectId}/reports/new`)}
              >
                ＋ 新報告
              </Button>
            )}
          </RowActions>
        }
      />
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
      <ReportList
        canCreate={canGenerate}
        showSummary={!loading && !error && !forbidden}
        projectId={projectId}
        records={records}
        printReadyCount={printCount}
        serverPrintFilter={printFilter}
        onPrintFilterChange={(value) =>
          setParams(value ? { print_ready: 'true' } : {})
        }
        canReadHistory={canReadHistory}
        canReadWorking={allowed}
        archived={archived}
        message={message}
      />
      {cursor && (
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() =>
            void operation(async () => {
              const result = await api.listReports(
                projectId,
                cursor,
                printFilter,
              )
              setRecords((current) => {
                const merged = new Map(
                  current.map((record) => [record.id, record]),
                )
                for (const record of result.items)
                  merged.set(record.id, record)
                return [...merged.values()]
              })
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
