import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import {
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  NoBreak,
  RowActions,
  StatusLine,
} from '../../components'
import { isForbidden, isNotFound } from '../../http'
import { ProjectNotFound } from '../../RouteNotFound'
import { summaryApi, type IntakeQuantities } from '../../sheets'
import { managementErrorMessage } from '../api'
import type { WorkflowSummary } from '../projectHome/api'
import ProjectDeniedPage from '../projectHome/ProjectDeniedPage'
import ProjectSectionShell from '../projectHome/ProjectSectionShell'
import { useWorkflowSummary } from '../projectHome/WorkflowSummaryProvider'
import './IntakeQuantitiesPage.css'
import IntakeDetails from './IntakeDetails'

/** SHT-R105：入口與直接網址都依同一個伺服器能力，不套用角色的向上包含。 */
export default function IntakeQuantitiesPage() {
  const { projectId = '' } = useParams()
  const location = useLocation()
  return <IntakePage key={`${projectId}:${location.search}`} />
}

function IntakePage() {
  const { projectId = '' } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { loadSectionSummary } = useWorkflowSummary()
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [result, setResult] = useState<{
    summary?: WorkflowSummary
    data?: IntakeQuantities
    error?: string
    denied?: boolean
    notFound?: boolean
  } | null>(null)
  const query = new URLSearchParams(location.search)
  const [name, setName] = useState(query.get('q') ?? '')
  const [from, setFrom] = useState(query.get('arrival_from') ?? '')
  const [to, setTo] = useState(query.get('arrival_to') ?? '')
  const [dateError, setDateError] = useState('')

  useEffect(() => {
    let active = true
    const filters = new URLSearchParams(location.search)
    let summary: WorkflowSummary | undefined
    loadSectionSummary(projectId)
      .then(async (value) => {
        // 摘要型別含舊欄位供其他區段遷移；此頁只接受新版能力。
        if (!value.can_view_intake_quantities) {
          if (active) setResult({ denied: true })
          return
        }
        summary = value
        const data = await summaryApi.intakeQuantities(projectId, {
          q: filters.get('q') || undefined,
          arrival_from: filters.get('arrival_from') || undefined,
          arrival_to: filters.get('arrival_to') || undefined,
        })
        if (active) setResult({ summary, data })
      })
      .catch((caught: unknown) => {
        if (active)
          setResult({
            summary,
            denied: isForbidden(caught),
            notFound: isNotFound(caught),
            error: managementErrorMessage(caught),
          })
      })
    return () => {
      active = false
    }
  }, [loadSectionSummary, projectId, location.search, retry])

  function applyFilters(event: FormEvent) {
    event.preventDefault()
    if (from && to && from > to) {
      setDateError('結束日期不能早於開始日期。')
      return
    }
    setDateError('')
    const next = new URLSearchParams()
    if (name.trim()) next.set('q', name.trim())
    if (from) next.set('arrival_from', from)
    if (to) next.set('arrival_to', to)
    navigate({ pathname: location.pathname, search: next.toString() })
  }

  if (result?.denied) return <ProjectDeniedPage />
  if (result?.notFound) return <ProjectNotFound />
  const data = result?.data
  const base = `/projects/${projectId}`
  const filtered = Boolean(location.search)
  return (
    <ProjectSectionShell
      projectId={projectId}
      activeSection="home"
      project={result?.summary?.project ?? null}
      viewerPermissions={result?.summary?.viewer_permission_codes ?? []}
    >
      <section className="intake-page" aria-labelledby="intake-heading">
        <Link className="btn btn-text" to={base}>
          ← 返回概況
        </Link>
        <h2 id="intake-heading">進貨數量統計</h2>
        <StatusLine
          now="把進料查驗單上「照進貨單填的數量」照材料加總。"
          next="查看材料合計，或開啟查驗單核對。"
        />
        <p className="intake-role-hint">
          目前只有專案經理（工地經理）、專案查閱人員與系統管理員看得到。
        </p>
        <p className="intake-note">
          這是進貨數量統計，不是庫存。名稱和單位都一樣的才加在一起。
          草稿、作廢的不算；有退貨、換貨的會標出來，不會自動扣除。
          領用量、還剩多少，也不在這一頁。
        </p>
        <details className="intake-filter-panel" open={filtered}>
          <summary>篩選材料與進場日</summary>
          <p className="muted-text">不填條件就列出全部進貨，日期預設不限。</p>
          <form className="intake-filters" onSubmit={applyFilters}>
            <Field id="intake-search" label="材料名稱">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field id="intake-from" label="進場日從">
              <Input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
            <Field id="intake-to" label="進場日到" error={dateError}>
              <Input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
            <div className="intake-filter-actions">
              <Button type="submit">篩選</Button>
              {filtered && (
                <Link className="btn" to={location.pathname}>
                  清除條件
                </Link>
              )}
            </div>
          </form>
        </details>
        {!result && <EmptyState kind="loading" subject="進貨數量統計" />}
        {result?.error && (
          <EmptyState
            kind="error"
            subject="進貨數量統計"
            description={result.error}
            action={{
              label: '重新載入',
              onClick: () => {
                setResult(null)
                setRetry((n) => n + 1)
              },
            }}
          />
        )}
        {data && (
          <>
            {data.missing_qty_sheets.length > 0 && (
              <details className="intake-missing">
                <summary>
                  有 {data.missing_qty_sheets.length} 張進料單還沒填進貨數量
                </summary>
                <ul>
                  {data.missing_qty_sheets.map((sheet) => (
                    <li key={sheet.id}>
                      <span>{sheet.name}</span>
                      <Link className="btn" to={`${base}/sheets/${sheet.id}`}>
                        打開
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <DataTable
              label="材料進貨數量"
              rows={data.rows}
              rowKey={(row) => JSON.stringify([row.name, row.unit])}
              renderDetail={(row) =>
                expanded === JSON.stringify([row.name, row.unit]) ? (
                  <IntakeDetails
                    projectId={projectId}
                    name={row.name}
                    unit={row.unit}
                    search={location.search}
                  />
                ) : null
              }
              columns={[
                {
                  key: 'name',
                  label: '材料',
                  card: 'title',
                  render: (row) => <strong>{row.name}</strong>,
                },
                {
                  key: 'sheets',
                  label: '查驗單',
                  card: 'meta',
                  render: (row) => <NoBreak>{row.sheet_count} 張單</NoBreak>,
                },
                {
                  key: 'total',
                  label: '進貨合計',
                  numeric: true,
                  render: (row) => (
                    <NoBreak>
                      <strong className="intake-total-amount">
                        {row.total_qty}
                      </strong>{' '}
                      {row.unit}
                    </NoBreak>
                  ),
                },
                {
                  key: 'unfinished',
                  label: '其中還沒查完',
                  numeric: true,
                  render: (row) => (
                    <NoBreak>
                      {row.unfinished_qty} {row.unit}
                    </NoBreak>
                  ),
                },
                {
                  key: 'returns',
                  label: '有退換貨',
                  render: (row) => (
                    <NoBreak>{row.return_or_exchange_count} 張</NoBreak>
                  ),
                },
                {
                  key: 'details',
                  label: '明細',
                  fit: true,
                  card: 'action',
                  render: (row) => {
                    const key = JSON.stringify([row.name, row.unit])
                    const open = expanded === key
                    return (
                      <RowActions>
                        <Button
                          className="intake-details-toggle"
                          type="button"
                          variant="secondary"
                          aria-expanded={open}
                          aria-label={`${open ? '收起' : '看明細'}：${row.name}`}
                          onClick={() => setExpanded(open ? null : key)}
                        >
                          {open ? '收起' : '看明細'}
                        </Button>
                      </RowActions>
                    )
                  },
                },
              ]}
              emptyState={
                <EmptyState
                  kind={filtered ? 'filtered' : 'empty'}
                  subject="已填進貨數量的進料單"
                  title={filtered ? undefined : '還沒有填過進貨數量的單'}
                  description={
                    filtered
                      ? '目前條件沒有已填數量的進料單，請調整或清除條件。'
                      : '只有非草稿、非作廢且已填數量與單位的進料單才會加總。'
                  }
                />
              }
            />
          </>
        )}
      </section>
    </ProjectSectionShell>
  )
}
