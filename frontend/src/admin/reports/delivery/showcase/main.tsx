import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, Link } from 'react-router'
import AppHeader from '../../../../layout/AppHeader'
import ProjectSectionShell from '../../../projectHome/ProjectSectionShell'
import { PageHeader } from '../../../../components'
import { ReportDetailView } from '../../ReportDetailView'
import ReportHistoryPage from '../../ReportHistoryPage'
import { ReportList } from '../../ReportList'
import { ReportDefaultsPanel } from '../ReportDefaultsPanel'
import { ReportPrintPanel, type PrintNotice } from '../ReportPrintPanel'
import { exampleDefaults, exampleReport, exampleTemplates,
  exampleHighestAssigned } from '../examples'
import { taipeiToday, type DeliveryReport } from '../types'
import type { ReportDetail, ReportEvent } from '../../api'
import contract from '../../fixtures/report-v2-contract.json'
import '../../../../styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme = params.get('theme') ??
  localStorage.getItem('inspectflow.appearance') ?? 'light'
const projectId = contract.detail.project_id
const base = `/projects/${projectId}/reports`
const detail = structuredClone(contract.detail) as unknown as ReportDetail
detail.next_letter = contract.delivery.next_letter
detail.working = null
detail.has_working_revision = false
detail.owner_response = params.get('state') === 'accepted' ? {
  kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-24', actor_name: '示範經理',
} : null
detail.sent_on = params.get('state') === 'unsent' ? null : '2026-12-24'
detail.name = params.get('data') === 'long' ? '示範查驗報告'.repeat(8) :
  '示範消防管線等3項查驗報告2026/12/24'
let events = structuredClone(contract.events.items) as ReportEvent[]
if (params.get('data') === 'zero') events = []
if (params.get('data') === 'many') events = Array.from({ length: 60 },
  (_, index) => ({ ...events[index % events.length], id: `demo-${index}` }))
const originalFetch = window.fetch.bind(window)
// 只有開發展示入口使用本機合成資料；正式入口不會載入這段程式。
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input :
    input instanceof URL ? input.href : input.url, location.href)
  if (!url.pathname.startsWith(`/api/v1${base}`)) {
    return originalFetch(input, init)
  }
  const data = init?.body ? JSON.parse(String(init.body)) : null
  let result: unknown = detail
  if (url.pathname.endsWith('/events') && init?.method === 'POST') {
    const event = { ...data, id: `demo-${Date.now()}`, report_id: detail.id,
      created_at: new Date().toISOString(), actor_name: '示範經理',
      audience: 'EXTERNAL', file: { downloadable: true,
        name: `${detail.document_number}.pdf` }, letter: 'A', send_no: 2 }
    events.push(event)
    if (data.kind === 'SENT') detail.sent_on = data.occurred_on
    else if (data.kind === 'PAPER_RETURNED')
      detail.paper_returned_on = data.occurred_on
    else detail.owner_response = { ...data, actor_name: '示範經理' }
    result = event
  } else if (url.pathname.endsWith('/events')) {
    result = { items: events.filter((event) => event.audience ===
      url.searchParams.get('audience')), next_cursor: null }
  } else if (url.pathname.endsWith(':void')) {
    const id = url.pathname.split('/').at(-1)?.replace(':void', '')
    const target = events.find((event) => event.id === id)
    if (target) { target.voided = true
      events.push({ ...target, id: `void-${Date.now()}`, kind: 'EVENT_VOIDED',
        note: data.note, void_of_event_id: target.id, voided: false }) }
    result = {}
  } else if (url.pathname.endsWith('/history')) {
    result = { items: [{ ...contract.history.items[0],
      sent_on: detail.sent_on }], next_cursor: null }
  }
  return new Response(JSON.stringify(result), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
}

/** 合併 F1/F3/F4/F5 的唯一開發驗收入口；B2/B5 整合時移除。 */
function Showcase() {
  const [, refresh] = useState(0)
  const [notice, setNotice] = useState<PrintNotice | null>(
    params.get('state') === 'print' ? {
      markedOn: taipeiToday(), expiresOn: expiry(taipeiToday()),
    } : null,
  )
  const [defaults, setDefaults] = useState(exampleDefaults)
  const viewer = params.get('role') === 'viewer'
  const engineer = params.get('role') === 'engineer'
  const canManage = !viewer && !engineer
  const report: DeliveryReport = { ...exampleReport,
    name: detail.name!, sent_on: detail.sent_on ?? null,
    is_latest_sent: Boolean(detail.sent_on),
    owner_response: detail.owner_response ?? null }
  const currentDetail = { ...detail, can_issue: canManage,
    can_revise: canManage, can_read_history: !viewer }
  const rows = params.get('data') === 'zero' ? [] :
    Array.from({ length: params.get('data') === 'many' ? 60 : 3 },
      (_, index) => ({ ...currentDetail,
        id: index === 0 ? detail.id : `demo-report-${index}`,
        series_id: `demo-series-${index}`, print_ready: index === 0 && !!notice,
        name: index === 0 ? detail.name : `DEMO 第 ${index + 1} 份查驗報告` }))
  const changed = () => refresh((value) => value + 1)
  return <div className="app-shell"><AppHeader user={{
    id: 'demo-user', name_zh: '示範經理', username: 'demo-manager',
    is_admin: false, can_inspect_tasks: true, can_create_project: true,
    has_project_access: true, can_manage_template_library: true,
    project_roles: [], must_change_password: false,
    email_verification_prompt: false,
  }} navLabel="主要導覽" navItems={[{ to: '/projects', label: '專案' }]} />
    <main><ProjectSectionShell project={{ project_code: 'DEMO',
      name: '示範工程' }} projectId={projectId} activeSection="reports"
      printReadyCount={notice ? 1 : 0}
      viewerPermissions={['inspection_task.read', 'inspection_result.read']}>
      <Routes>
        <Route path={base} element={<section className="card-list">
          <PageHeader title="報告" action={canManage &&
            <Link className="btn-primary" to={`${base}/${detail.id}`}>
              ＋ 新報告</Link>} />
          <ReportList projectId={projectId} canReadHistory={!viewer}
            canReadWorking={!viewer} records={rows} message="" />
        </section>} />
        <Route path={`${base}/:reportId/history`} element={<ReportHistoryPage />} />
        <Route path={`${base}/:reportId`} element={<ReportDetailView
          detail={currentDetail} projectId={projectId} canGenerate={!viewer}
          busy={false} generating={false} failure={null} error="" message=""
          generatedTick={0} revisionMessage="" onGenerate={() => {}}
          onEditForm={() => {}} onReselect={() => {}} onBack={() => {
            location.href = '?page=list'
          }} onChanged={changed} onOpen={() => {}} onBusyChange={() => {}}
          archived={false} onArchived={() => {}} onUncertainChange={() => {}}
          printPanel={<ReportPrintPanel report={report} notice={notice}
            canManage={canManage} href={`${location.origin}${base}/${detail.id}`}
            hasOwnerForm={params.get('ownerForm') !== 'no'}
            onMark={async () => {
              setNotice({ markedOn: taipeiToday(), expiresOn: expiry(taipeiToday()) })
              events.push({ id: `print-${Date.now()}`, kind: 'PRINT_READY',
                audience: 'INTERNAL', actor_name: '示範經理', note: null,
                created_at: new Date().toISOString(), report_id: detail.id,
                file: { downloadable: true, name: `${detail.document_number}.pdf` } })
            }} onWithdraw={async (reason) => { setNotice(null)
              events.push({ id: `withdraw-${Date.now()}`, kind: 'EVENT_VOIDED',
                audience: 'INTERNAL', actor_name: '示範經理', note: reason,
                created_at: new Date().toISOString(),
                file: { downloadable: false, name: null } })
            }} />} />} />
        <Route path="/defaults" element={<ReportDefaultsPanel value={defaults}
          highestAssigned={exampleHighestAssigned} templates={exampleTemplates}
          canManage onSave={async (value) => setDefaults(value)} />} />
      </Routes>
    </ProjectSectionShell></main></div>
}
function expiry(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 14)
  return date.toISOString().slice(0, 10)
}
const page = params.get('page')
const entry = page === 'list' ? base : page === 'history'
  ? `${base}/${detail.id}/history` : page === 'defaults' ? '/defaults'
    : `${base}/${detail.id}`
createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={[entry]}><Showcase /></MemoryRouter>,
)
