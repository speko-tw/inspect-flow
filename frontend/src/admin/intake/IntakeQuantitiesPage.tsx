import { OptionalDateInput } from '../../ui/OptionalDateInput'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'

import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  NoBreak,
  RowActions,
} from '../../components'
import { isForbidden, isNotFound } from '../../http'
import { BackLink } from '../../layout/BackLink'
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
  return <IntakePage key={projectId} />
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
    error?: string
    denied?: boolean
    notFound?: boolean
  } | null>(null)
  const [dataResult, setDataResult] = useState<{
    search: string
    data?: IntakeQuantities
    error?: string
    denied?: boolean
    notFound?: boolean
  } | null>(null)
  const query = new URLSearchParams(location.search)
  const [draftFilters, setDraftFilters] = useState({
    search: location.search,
    name: query.get('q') ?? '',
    from: query.get('arrival_from') ?? '',
    to: query.get('arrival_to') ?? '',
  })
  const [dateError, setDateError] = useState('')
  // 網址改變時重設表單狀態，清除條件或上一頁都不會取回舊輸入。
  if (draftFilters.search !== location.search) {
    setDraftFilters({
      search: location.search,
      name: query.get('q') ?? '',
      from: query.get('arrival_from') ?? '',
      to: query.get('arrival_to') ?? '',
    })
    setDateError('')
  }
  const filters = draftFilters
  const { name, from, to } = filters
  const summary = result?.summary

  useEffect(() => {
    let active = true
    loadSectionSummary(projectId)
      .then((value) => {
        if (active)
          setResult(
            value.can_view_intake_quantities
              ? { summary: value }
              : { denied: true },
          )
      })
      .catch((caught: unknown) => {
        if (active)
          setResult({
            denied: isForbidden(caught),
            notFound: isNotFound(caught),
            error: managementErrorMessage(caught),
          })
      })
    return () => {
      active = false
    }
  }, [loadSectionSummary, projectId, retry])

  useEffect(() => {
    if (!summary) return
    let active = true
    const search = location.search
    const query = new URLSearchParams(search)
    summaryApi
      .intakeQuantities(projectId, {
        q: query.get('q') || undefined,
        arrival_from: query.get('arrival_from') || undefined,
        arrival_to: query.get('arrival_to') || undefined,
      })
      .then((data) => {
        if (active) setDataResult({ search, data })
      })
      .catch((caught: unknown) => {
        if (active)
          setDataResult({
            search,
            denied: isForbidden(caught),
            notFound: isNotFound(caught),
            error: managementErrorMessage(caught),
          })
      })
    return () => {
      active = false
    }
  }, [summary, projectId, location.search])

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

  const currentData =
    dataResult?.search === location.search ? dataResult : null
  if (result?.denied || currentData?.denied) return <ProjectDeniedPage />
  if (result?.notFound || currentData?.notFound) return <ProjectNotFound />
  const error = result?.error ?? currentData?.error
  const errorState = error ? (
    <EmptyState
      kind="error"
      subject="進貨數量統計"
      description={error}
      action={{
        label: '重新載入',
        onClick: () => {
          setResult(null)
          setDataResult(null)
          setRetry((n) => n + 1)
        },
      }}
    />
  ) : null
  if (!summary) return errorState ?? <p role="status">正在確認專案權限…</p>
  const data = currentData?.data
  const base = `/projects/${projectId}`
  const filtered = Boolean(location.search)
  return (
    <ProjectSectionShell
      projectId={projectId}
      activeSection="home"
      pageCrumb="進貨數量統計"
      project={summary.project}
      viewerPermissions={summary.viewer_permission_codes}
    >
      <section className="intake-page" aria-labelledby="intake-heading">
        <BackLink to={base}>返回概況</BackLink>
        <h2 id="intake-heading">進貨數量統計</h2>
        <p className="muted-text">
          名稱與單位都一樣的進貨數量加在一起。這是進貨數量統計，不是庫存。
        </p>
        <details className="intake-rules">
          <summary>算法說明</summary>
          <p>
            草稿、作廢的不算；有退貨、換貨的會標出來，不會自動扣除。
            領用量、還剩多少，也不在這一頁。
            目前只有專案經理（工地經理）、專案查閱人員與系統管理員看得到。
          </p>
        </details>
        <details className="intake-filter-panel" open={filtered}>
          <summary>篩選材料與進場日</summary>
          <p className="muted-text">不填條件就列出全部進貨，日期預設不限。</p>
          <form className="intake-filters" onSubmit={applyFilters}>
            <Field id="intake-search" label="材料名稱">
              <Input
                value={name}
                onChange={(e) =>
                  setDraftFilters({ ...filters, name: e.target.value })
                }
              />
            </Field>
            <Field id="intake-from" label="進場日從">
              <OptionalDateInput
                emptyLabel="不限"
                type="date"
                value={from}
                onChange={(e) =>
                  setDraftFilters({ ...filters, from: e.target.value })
                }
              />
            </Field>
            <Field id="intake-to" label="進場日到" error={dateError}>
              <OptionalDateInput
                emptyLabel="不限"
                type="date"
                value={to}
                onChange={(e) =>
                  setDraftFilters({ ...filters, to: e.target.value })
                }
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
        {!data && !error && (
          <EmptyState kind="loading" subject="進貨數量統計" />
        )}
        {errorState}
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
                  render: (row) => (
                    <div className="intake-material">
                      <strong>{row.name}</strong>
                      <div className="intake-material-meta">
                        <small>{row.sheet_count} 張單</small>
                        {row.return_or_exchange_count > 0 && (
                          <Badge variant="warning">
                            有退換貨 {row.return_or_exchange_count} 張
                          </Badge>
                        )}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'total',
                  label: '進貨合計',
                  numeric: true,
                  className: 'intake-nowrap',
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
                  className: 'intake-nowrap',
                  render: (row) => (
                    <NoBreak>
                      {row.unfinished_qty} {row.unit}
                    </NoBreak>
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
