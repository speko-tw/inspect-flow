import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import AppHeader from '../../../../layout/AppHeader'
import { NoBreak, keepTogether } from '../../../../components/NoBreak'
import ProjectSectionShell from '../../../projectHome/ProjectSectionShell'
import { ReportDeliveryPanel } from '../ReportDeliveryPanel'
import { ReportDefaultsPanel } from '../ReportDefaultsPanel'
import { ReportEventVoid } from '../ReportEventVoid'
import {
  exampleDefaults,
  exampleReport,
  exampleTemplates,
  exampleHighestAssigned,
} from '../examples'
import type { DeliveryEvent, EventKind } from '../types'
import '../../../../styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme =
  params.get('theme') ??
  localStorage.getItem('inspectflow.appearance') ??
  'light'

type HistoryEntry = Omit<DeliveryEvent, 'kind'> & {
  kind: EventKind | 'EVENT_VOIDED'
  title: string
}
const eventLabels = {
  SENT: '登記送出',
  OWNER_ACCEPTED: '業主接受查驗',
  OWNER_REJECTED: '業主不接受查驗',
  PAPER_RETURNED: '紙本退回',
}

/** 僅開發用合成驗收入口；B2/B5 接線移除，不進正式路由。 */
function DeliveryShowcase() {
  const [report, setReport] = useState({
    ...exampleReport,
    name:
      params.get('data') === 'long'
        ? 'DEMO 地下層與地上各樓層管線安裝自主檢查及設備測試報告'.repeat(3)
        : exampleReport.name,
  })
  const [defaults, setDefaults] = useState(exampleDefaults)
  const [events, setEvents] = useState<HistoryEntry[]>(
    params.get('data') === 'many'
      ? Array.from({ length: 60 }, (_, i) => ({
          id: `demo-event-${i}`,
          kind: 'SENT',
          title: `登記送出（版次 A 第 ${i + 1} 次）`,
          occurred_on: '2026-12-22',
          note: `DEMO 第 ${i + 1} 筆歷程`,
          actor_name: '示範經理',
          voided: true,
        }))
      : [],
  )
  const templates = Array.from(
    { length: params.get('data') === 'many' ? 60 : exampleTemplates.length },
    (_, i) => ({
      ...exampleTemplates[i % exampleTemplates.length],
      id: i === 0 ? 'demo-template' : `demo-template-${i}`,
      name:
        params.get('data') === 'long'
          ? 'DEMO 地下層與地上各樓層管線安裝自主檢查報告樣板'.repeat(4)
          : exampleTemplates[i % exampleTemplates.length].name,
    }),
  )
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
          projectId="demo-project"
          activeSection="reports"
          viewerPermissions={[
            'inspection_task.read',
            'inspection_result.read',
          ]}
        >
          <p>
            <a href="#reports">← 返回報告</a>
          </p>
          <h1>{params.has('settings') ? '專案報告設定' : report.name}</h1>
          {params.has('settings') ? (
            <ReportDefaultsPanel
              value={defaults}
              templates={params.get('data') === 'zero' ? [] : templates}
              highestAssigned={exampleHighestAssigned}
              canManage
              onSave={async (input) => {
                if (params.has('error'))
                  throw new Error('report.template_unavailable')
                setDefaults(input)
              }}
            />
          ) : (
            <>
              <ReportDeliveryPanel
                report={report}
                canManage
                canReadHistory
                historyHref="#history"
                onRegister={async (input) => {
                  if (params.has('error'))
                    throw new Error(
                      input.kind === 'SENT'
                        ? 'report.send_already_registered'
                        : 'NOT_LATEST_SENT',
                    )
                  setEvents((items) => [
                    ...items,
                    {
                      ...input,
                      title:
                        input.kind === 'SENT'
                          ? `登記送出（版次 ${report.letter} 第 ${report.send_no} 次）`
                          : eventLabels[input.kind],
                      id: `demo-${items.length}`,
                      note: input.note ?? null,
                      actor_name: '示範經理',
                      voided: false,
                    },
                  ])
                  setReport((current) => ({
                    ...current,
                    ...(input.kind === 'SENT'
                      ? {
                          sent_on: input.occurred_on,
                          is_latest_sent: true,
                        }
                      : input.kind === 'PAPER_RETURNED'
                        ? {
                            paper_returned_on: input.occurred_on,
                          }
                        : {
                            owner_response: {
                              kind: input.kind,
                              occurred_on: input.occurred_on,
                              note: input.note,
                            },
                          }),
                  }))
                }}
              />
              <section id="history">
                <h2>版次與更正紀錄</h2>
                <p>紀錄只會增加，不會改掉；業主看不到這一頁。</p>
                <h3>對外版次</h3>
                <p>什麼時候送出、業主怎麼回覆。</p>
                {!events.length && <p>還沒有送給業主。</p>}
                {[...events].reverse().map((event) => (
                  <article className="delivery-history-row" key={event.id}>
                    <time dateTime={event.occurred_on}>
                      <NoBreak>{event.occurred_on}</NoBreak>
                    </time>
                    <span>{event.actor_name}</span>
                    <div className="delivery-history-content">
                      <strong>
                        {keepTogether(event.title)}
                        {event.voided && '（已作廢）'}
                      </strong>
                      {event.note && <p>{event.note}</p>}
                    </div>
                    {event.kind !== 'EVENT_VOIDED' && (
                      <ReportEventVoid
                        event={{ ...event, kind: event.kind }}
                        canManage
                        onVoid={async (id, input) => {
                          if (
                            event.kind === 'SENT' &&
                            events.some(
                              (item) =>
                                !item.voided &&
                                item.kind !== 'SENT' &&
                                item.kind !== 'EVENT_VOIDED',
                            )
                          ) {
                            throw new Error(
                              'report.void_blocked_by_dependents',
                            )
                          }
                          setReport((current) => ({
                            ...current,
                            ...(event.kind === 'SENT'
                              ? { sent_on: null, is_latest_sent: false }
                              : event.kind === 'PAPER_RETURNED'
                                ? { paper_returned_on: null }
                                : { owner_response: null }),
                          }))
                          setEvents((items) => [
                            ...items.map((item) =>
                              item.id === id
                                ? { ...item, voided: true }
                                : item,
                            ),
                            {
                              id: `void-${id}`,
                              kind: 'EVENT_VOIDED',
                              title: `作廢：${event.title}`,
                              occurred_on: new Intl.DateTimeFormat('sv-SE', {
                                timeZone: 'Asia/Taipei',
                              }).format(new Date()),
                              actor_name: '示範經理',
                              note: input.note,
                              voided: false,
                            },
                          ])
                        }}
                      />
                    )}
                  </article>
                ))}
                <h3>內部更正與送出次數</h3>
                <p>預覽 1、2、3 只在這裡看得到。換掉的舊檔也留在這裡。</p>
                {params.get('data') === 'zero' ? (
                  <p>還沒有內部更正紀錄。</p>
                ) : (
                  <article className="delivery-history-row">
                    <time dateTime={report.issued_on}>
                      <NoBreak>{report.issued_on}</NoBreak>
                    </time>
                    <span>示範經理</span>
                    <strong>
                      核發（版次 {report.letter} 第 {report.send_no} 次）
                    </strong>
                  </article>
                )}
              </section>
            </>
          )}
        </ProjectSectionShell>
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/projects/demo-project/reports']}>
    <DeliveryShowcase />
  </MemoryRouter>,
)
