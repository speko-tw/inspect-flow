import ReportWorkspace from '../../ReportWorkspace'
import { PageHeader } from '../../../../components/PageHeader'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  createMemoryRouter,
  RouterProvider,
  Routes,
  Route,
  useLocation,
  useNavigate,
} from 'react-router'
import {
  useUnsavedNavigationGuard,
  UnsavedLeaveBox,
} from '../../../../ui/navigation'
import AppHeader from '../../../../layout/AppHeader'
import ProjectSectionShell, {
  useProjectBreadcrumbLabel,
} from '../../../projectHome/ProjectSectionShell'
import { ReportDetailView } from '../../ReportDetailView'
import ReportHistoryPage from '../../ReportHistoryPage'
import { ReportList } from '../../ReportList'
import { ReportDefaultsPanel } from '../ReportDefaultsPanel'
import { ReportPrintPanel, type PrintNotice } from '../ReportPrintPanel'
import {
  exampleDefaults,
  exampleReport,
  exampleTemplates,
  exampleHighestAssigned,
} from '../testing/fixtures'
import { taipeiToday, type DeliveryReport } from '../types'
import { reportLetter, type ReportDetail, type ReportEvent } from '../../api'
import contract from '../../fixtures/report-v2-contract.json'
import '../../../../styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme =
  params.get('theme') ??
  localStorage.getItem('inspectflow.appearance') ??
  'light'
const projectId = contract.detail.project_id
const base = `/projects/${projectId}/reports`
const detail = structuredClone(contract.detail) as unknown as ReportDetail
detail.updated_at = contract.list.items[0].updated_at
detail.working = null
detail.has_working_revision = false
detail.owner_response = ['accepted', 'print', 'expired'].includes(
  params.get('state') ?? '',
)
  ? {
      kind: 'OWNER_ACCEPTED',
      occurred_on: '2026-12-24',
      actor_name: '示範經理',
    }
  : params.get('state') === 'sent' || params.get('state') === 'unsent'
    ? null
    : {
        kind: 'OWNER_REJECTED',
        occurred_on: contract.detail.owner_response.occurred_on,
        actor_name: '示範經理',
      }
detail.sent_on =
  params.get('state') === 'unsent' ? null : contract.detail.sent_on
detail.name =
  params.get('data') === 'long'
    ? '示範查驗報告'.repeat(8)
    : '示範消防管線等3項查驗報告2026/12/24'
let events = structuredClone(
  contract.delivery.showcase_events,
) as ReportEvent[]
if (detail.owner_response?.kind === 'OWNER_ACCEPTED') {
  events.push({
    id: 'demo-accepted',
    note: null,
    kind: 'OWNER_ACCEPTED',
    audience: 'EXTERNAL',
    report_id: detail.id,
    created_at: '2026-12-24T02:00:00Z',
    actor_name: '示範經理',
    letter: 'A',
    send_no: 2,
    file: { downloadable: true, name: 'DEMO-RPT-001.pdf' },
  })
}
if (!detail.sent_on)
  events = events.filter((event) => ['CREATED', 'ISSUED'].includes(event.kind))
events.sort((a, b) => b.created_at.localeCompare(a.created_at))
if (params.get('data') === 'zero') events = []
if (params.get('data') === 'many')
  events = Array.from({ length: 60 }, (_, index) => ({
    ...events[index % events.length],
    id: `demo-${index}`,
  }))
if (detail.content) detail.content.sheets = detail.coverage.length
const seed = detail
const documents = new Map<string, ReportDetail>()
for (
  let index = 0;
  index < (params.get('data') === 'many' ? 60 : 3);
  index++
) {
  const id =
    index === 0
      ? seed.id
      : `6c1f0e0a-0000-4000-8000-${(0xd10 + index).toString(16).padStart(12, '0')}`
  documents.set(id, {
    ...structuredClone(seed),
    id,
    series_id: `demo-series-${index}`,
    document_number: `DEMO-RPT-${String(index + 1).padStart(3, '0')}`,
    issued_downloads: {
      docx: seed.issued_downloads?.docx?.replaceAll(seed.id, id) ?? null,
      pdf: seed.issued_downloads?.pdf?.replaceAll(seed.id, id) ?? null,
    },
    name: index === 0 ? seed.name : `DEMO 第 ${index + 1} 份查驗報告`,
  })
}
const eventPages = new Map<string, ReportEvent[]>(
  [...documents.keys()].map((id) => [
    id,
    events.map((event) => ({ ...structuredClone(event), report_id: id })),
  ]),
)
if (params.get('data') === 'many') {
  const coverage = structuredClone(seed.coverage)
  for (const report of documents.values()) {
    report.content = { sheets: 60, items: 360, photos: 840 }
    report.coverage = Array.from({ length: 60 }, (_, index) => ({
      ...coverage[index % coverage.length],
      id: `demo-source-${index}`,
      title: `DEMO 第 ${index + 1} 張檢查表`,
    }))
  }
}
if (params.get('data') === 'zero') {
  for (const report of documents.values()) {
    report.coverage = []
    report.content = { sheets: 0, items: 0, photos: 0 }
  }
}
const formalNotices = new Map<
  string,
  { eventId: string; markedOn: string; expiresOn: string }
>()
if (params.get('state') === 'print') {
  for (const doc of documents.values())
    formalNotices.set(doc.id, {
      eventId: `print-${doc.id}`,
      markedOn: taipeiToday(),
      expiresOn: expiry(taipeiToday()),
    })
}
let formalDefaults = structuredClone(exampleDefaults)
function formalRecord(doc: ReportDetail) {
  const notice = formalNotices.get(doc.id)
  const ready =
    !!notice &&
    !doc.paper_returned_on &&
    doc.owner_response?.kind !== 'OWNER_REJECTED'
  return {
    ...doc,
    event_count: (eventPages.get(doc.id) ?? []).length,
    viewer_project_role: params.get('role') ?? 'manager',
    print_ready: ready,
    print_ready_on: ready ? notice.markedOn : null,
    print_action:
      params.get('role') === 'viewer'
        ? null
        : {
            can_mark:
              !ready &&
              doc.owner_response?.kind === 'OWNER_ACCEPTED' &&
              !doc.paper_returned_on,
            reason: ready ? 'ALREADY_REGISTERED' : null,
            accepted_on: '2026-12-24',
            accepted_by_name: '示範經理',
            event_id: notice?.eventId ?? null,
            expires_on: notice?.expiresOn ?? null,
          },
    optional_pages: ['owner_form'],
  }
}
const originalFetch = window.fetch.bind(window)
// 只有開發展示入口使用本機合成資料；正式入口不會載入這段程式。
window.fetch = async (input, init) => {
  const url = new URL(
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
    location.href,
  )
  if (url.pathname === '/api/v1/me/projects') {
    return Response.json([
      {
        id: projectId,
        project_code: 'DEMO',
        name: '示範工程',
        client_name: '示範業主',
        site_location: '示範工地',
        planned_start_date: null,
        planned_completion_date: null,
        role_id: params.get('role') || 'manager',
        role_name: null,
        has_office_access: params.get('role') !== 'viewer',
        can_apply_templates: false,
      },
    ])
  }
  if (url.pathname === `/api/v1/projects/${projectId}/workflow-summary`) {
    return Response.json({
      reports: {
        print_ready: [...documents.values()].filter(
          (doc) => formalRecord(doc).print_ready,
        ).length,
      },
    })
  }
  if (url.pathname === `/api/v1/projects/${projectId}/report-defaults`) {
    if (init?.method === 'PATCH')
      formalDefaults = { ...formalDefaults, ...JSON.parse(String(init.body)) }
    return Response.json(formalDefaults)
  }
  if (url.pathname === '/api/v1/reports/templates') {
    return Response.json({
      items: exampleTemplates.map((t) => ({
        ...t,
        active_version_id: t.available ? 'demo-v1' : null,
      })),
    })
  }
  if (url.pathname === `/api/v1${base}`) {
    const rows =
      params.get('data') === 'zero'
        ? []
        : [...documents.values()].map(formalRecord)
    return Response.json({
      items:
        url.searchParams.get('print_ready') === 'true'
          ? rows.filter((r) => r.print_ready)
          : rows,
      next_cursor: null,
    })
  }
  if (!url.pathname.startsWith(`/api/v1${base}`)) {
    return originalFetch(input, init)
  }
  if (/\.(pdf|docx)$/.test(url.pathname)) return originalFetch(input, init)
  const requestedId = url.pathname.split('/')[6]
  const target = documents.get(requestedId) ?? seed
  const events = eventPages.get(target.id) ?? []
  eventPages.set(target.id, events)
  const data = init?.body ? JSON.parse(String(init.body)) : null
  let result: unknown = {
    ...formalRecord(target),
    event_count: events.length,
    can_read_history: params.get('role') !== 'viewer',
    viewer_project_role: params.get('role') ?? 'manager',
  }
  if (url.pathname.endsWith('/events') && init?.method === 'POST') {
    const event = {
      ...data,
      id: `demo-${Date.now()}`,
      report_id: target.id,
      created_at: new Date().toISOString(),
      actor_name: '示範經理',
      audience: data.kind === 'PRINT_READY' ? 'INTERNAL' : 'EXTERNAL',
      occurred_on: data.occurred_on ?? taipeiToday(),
      file: { downloadable: true, name: `${target.document_number}.pdf` },
      letter: 'A',
      send_no: 2,
    }
    events.push(event)
    if (data.kind === 'SENT') target.sent_on = data.occurred_on
    else if (data.kind === 'PAPER_RETURNED')
      target.paper_returned_on = data.occurred_on
    else if (data.kind === 'PRINT_READY') {
      const notice = {
        eventId: event.id,
        markedOn: taipeiToday(),
        expiresOn: expiry(taipeiToday()),
      }
      formalNotices.set(target.id, notice)
      Object.assign(event, { expires_on: notice.expiresOn })
    } else target.owner_response = { ...data, actor_name: '示範經理' }
    result = event
  } else if (url.pathname.endsWith('/events')) {
    result = {
      items: events.filter(
        (event) => event.audience === url.searchParams.get('audience'),
      ),
      next_cursor: null,
    }
  } else if (url.pathname.endsWith(':void')) {
    const id = url.pathname.split('/').at(-1)?.replace(':void', '')
    const target = events.find((event) => event.id === id)
    if (target) {
      if (target.kind === 'PRINT_READY' && target.report_id)
        formalNotices.delete(target.report_id)
      target.voided = true
      events.push({
        ...target,
        id: `void-${Date.now()}`,
        kind: 'EVENT_VOIDED',
        note: data.note,
        void_of_event_id: target.id,
        voided: false,
      })
    }
    result = {}
  } else if (url.pathname.endsWith('/history')) {
    result = {
      items: [
        {
          ...contract.history.items[0],
          report_id: target.id,
          sent_on: target.sent_on,
        },
      ],
      next_cursor: null,
    }
  }
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** 展示入口使用與正式容器相同的麵包屑傳遞方式。 */
function PreviewBreadcrumb({ label }: { label: string }) {
  useProjectBreadcrumbLabel(label)
  return null
}

/** 預設值展示沿用正式共用離頁保護。 */
function DefaultsPreview() {
  const [defaults, setDefaults] = useState(exampleDefaults)
  const [dirty, setDirty] = useState(false)
  const guard = useUnsavedNavigationGuard(dirty)
  return (
    <>
      <ReportDefaultsPanel
        value={defaults}
        highestAssigned={exampleHighestAssigned}
        templates={exampleTemplates}
        canManage
        onSave={async (value) =>
          setDefaults((current) => ({ ...current, ...value }))
        }
        onDirtyChange={setDirty}
      />
      <UnsavedLeaveBox guard={guard} />
    </>
  )
}

/** RPT-R46：展示清單、詳情與頁籤使用同一組有效通知，退回即不再顯示。 */
function printReady(record: ReportDetail, notice?: PrintNotice | null) {
  return Boolean(
    notice &&
    notice.expiresOn >= taipeiToday() &&
    record.status === 'ISSUED' &&
    record.lifecycle === 'CURRENT' &&
    !record.paper_returned_on &&
    record.owner_response?.kind !== 'OWNER_REJECTED',
  )
}

/** 合併 F1/F3/F4/F5 的唯一開發驗收入口；B2/B5 整合時移除。 */
function Showcase() {
  const navigate = useNavigate()
  const pathname = useLocation().pathname
  const selectedId = pathname.split('/')[4] ?? seed.id
  const detail = documents.get(selectedId) ?? seed
  const events = eventPages.get(detail.id) ?? []
  eventPages.set(detail.id, events)
  const [, refresh] = useState(0)
  const initialNotice: PrintNotice | null =
    params.get('state') === 'expired'
      ? { markedOn: '2026-01-01', expiresOn: '2026-01-15' }
      : params.get('state') === 'print'
        ? {
            markedOn: taipeiToday(),
            expiresOn: expiry(taipeiToday()),
          }
        : null
  const [notices, setNotices] = useState<Record<string, PrintNotice | null>>({
    [seed.id]: initialNotice,
  })
  const notice = notices[detail.id] ?? null
  const setNotice = (value: PrintNotice | null) =>
    setNotices((current) => ({
      ...current,
      [detail.id]: value,
    }))
  const viewer = params.get('role') === 'viewer'
  const engineer = params.get('role') === 'engineer'
  const canManage = !viewer && !engineer
  const report: DeliveryReport = {
    ...exampleReport,
    id: detail.id,
    document_number: detail.document_number,
    letter: reportLetter(detail),
    send_no: detail.send_no ?? exampleReport.send_no,
    name: detail.name!,
    sent_on: detail.sent_on ?? null,
    is_latest_sent: Boolean(detail.sent_on),
    owner_response: detail.owner_response ?? null,
    paper_returned_on: detail.paper_returned_on ?? null,
  }
  const currentDetail = {
    ...detail,
    print_ready: printReady(detail, notice),
    print_ready_on: notice?.markedOn,
    can_issue: canManage,
    can_revise: canManage,
    can_read_history: !viewer,
    viewer_project_role: viewer ? 'viewer' : 'manager',
  }
  const rows =
    params.get('data') === 'zero'
      ? []
      : [...documents.values()].map((record) => ({
          ...record,
          can_read_history: !viewer,
          viewer_project_role: viewer ? 'viewer' : 'manager',
          event_count: (eventPages.get(record.id) ?? []).length,
          print_ready: printReady(record, notices[record.id]),
        }))
  const changed = () => refresh((value) => value + 1)
  return (
    <div className="app-shell">
      <AppHeader
        user={{
          id: 'demo-user',
          name_zh: '示範經理',
          username: 'demo-manager',
          is_admin: false,
          can_inspect_tasks: true,
          can_create_project: true,
          has_project_access: true,
          can_manage_template_library: true,
          project_roles: [],
          must_change_password: false,
          email_verification_prompt: false,
        }}
        navLabel="主要導覽"
        navItems={[{ to: '/projects', label: '專案' }]}
      />
      <main>
        <ProjectSectionShell
          project={{ project_code: 'DEMO', name: '示範工程' }}
          projectId={projectId}
          activeSection="reports"
          printReadyCount={rows.filter((record) => record.print_ready).length}
          viewerPermissions={[
            'inspection_task.read',
            'inspection_result.read',
          ]}
        >
          {pathname !== base && !pathname.endsWith('/history') && (
            <PreviewBreadcrumb
              label={
                pathname === '/defaults'
                  ? '報告設定'
                  : detail.name?.trim() || detail.document_number
              }
            />
          )}
          {params.get('formal') === '1' ? (
            <Routes>
              <Route
                path="/projects/:projectId/reports"
                element={
                  <ReportWorkspace
                    canGenerate
                    canReadHistory
                    canManage={canManage}
                  />
                }
              />
              <Route
                path="/projects/:projectId/reports/:reportId"
                element={
                  <ReportWorkspace
                    canGenerate={!viewer}
                    canReadHistory={!viewer}
                    canManage={canManage}
                  />
                }
              />
              <Route
                path="/projects/:projectId/reports/:reportId/history"
                element={<ReportHistoryPage />}
              />
            </Routes>
          ) : (
            <Routes>
              <Route
                path="/projects/:projectId/reports"
                element={
                  <section className="card-list">
                    <PageHeader
                      title="報告"
                      action={
                        canManage && (
                          <a
                            className="btn btn-primary"
                            href={`${base}?mode=select`}
                          >
                            ＋ 新報告
                          </a>
                        )
                      }
                    />
                    <ReportList
                      projectId={projectId}
                      canCreate={canManage}
                      canReadHistory={!viewer}
                      canReadWorking={!viewer}
                      records={rows}
                      printReadyCount={
                        rows.filter((row) => row.print_ready).length
                      }
                      message=""
                    />
                  </section>
                }
              />
              <Route
                path="/projects/:projectId/reports/:reportId/history"
                element={<ReportHistoryPage />}
              />
              <Route
                path="/projects/:projectId/reports/:reportId"
                element={
                  <ReportDetailView
                    detail={currentDetail}
                    projectId={projectId}
                    canGenerate={!viewer}
                    busy={false}
                    generating={false}
                    failure={null}
                    error=""
                    message=""
                    generatedTick={0}
                    revisionMessage=""
                    onGenerate={() => {}}
                    onEditForm={() => {}}
                    onReselect={() => {}}
                    onBack={() => {
                      navigate(base)
                    }}
                    onChanged={changed}
                    onOpen={() => {}}
                    onBusyChange={() => {}}
                    archived={false}
                    onArchived={() => {}}
                    onUncertainChange={() => {}}
                    printPanel={(actions, hidden) => (
                      <ReportPrintPanel
                        canMark={
                          currentDetail.owner_response?.kind ===
                            'OWNER_ACCEPTED' &&
                          !currentDetail.paper_returned_on
                        }
                        secondaryActions={actions}
                        actionsHidden={hidden}
                        report={report}
                        notice={notice}
                        canManage={canManage}
                        href={`${location.origin}${base}/${detail.id}`}
                        hasOwnerForm={params.get('ownerForm') !== 'no'}
                        onMark={async () => {
                          setNotice({
                            markedOn: taipeiToday(),
                            expiresOn: expiry(taipeiToday()),
                          })
                          events.push({
                            id: `print-${Date.now()}`,
                            kind: 'PRINT_READY',
                            audience: 'INTERNAL',
                            actor_name: '示範經理',
                            note: null,
                            created_at: new Date().toISOString(),
                            report_id: detail.id,
                            file: {
                              downloadable: true,
                              name: `${detail.document_number}.pdf`,
                            },
                          })
                        }}
                        onWithdraw={async (reason) => {
                          setNotice(null)
                          events.push({
                            id: `withdraw-${Date.now()}`,
                            kind: 'EVENT_VOIDED',
                            audience: 'INTERNAL',
                            actor_name: '示範經理',
                            note: reason,
                            created_at: new Date().toISOString(),
                            file: { downloadable: false, name: null },
                          })
                        }}
                      />
                    )}
                  />
                }
              />
              <Route path="/defaults" element={<DefaultsPreview />} />
            </Routes>
          )}
        </ProjectSectionShell>
      </main>
    </div>
  )
}
function expiry(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 14)
  return date.toISOString().slice(0, 10)
}
const page = params.get('page')
const entry =
  page === 'list'
    ? base
    : page === 'history'
      ? `${base}/${detail.id}/history`
      : page === 'defaults'
        ? params.get('formal') === '1'
          ? `${base}?mode=settings`
          : '/defaults'
        : `${base}/${detail.id}`
const router = createMemoryRouter([{ path: '*', element: <Showcase /> }], {
  initialEntries: [entry],
})
Object.assign(window, { reportPreviewRouter: router })
createRoot(document.getElementById('root')!).render(
  <RouterProvider router={router} />,
)
