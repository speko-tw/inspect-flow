import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import AppHeader from '../../../../layout/AppHeader'
import { keepTogether } from '../../../../components/NoBreak'
import { PageTabs } from '../../../../components/PageTabs'
import { ReportDeliveryPanel } from '../ReportDeliveryPanel'
import { ReportDefaultsPanel } from '../ReportDefaultsPanel'
import { ReportEventVoid } from '../ReportEventVoid'
import { exampleDefaults, exampleReport, exampleTemplates } from '../examples'
import type { DeliveryEvent } from '../types'
import '../../../../styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme =
  params.get('theme') ??
  localStorage.getItem('inspectflow.appearance') ??
  'light'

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
  const [events, setEvents] = useState<DeliveryEvent[]>(
    params.get('data') === 'many'
      ? Array.from({ length: 60 }, (_, i) => ({
          id: `demo-event-${i}`,
          kind: 'SENT',
          occurred_on: '2026-12-22',
          note: `DEMO 第 ${i + 1} 筆歷程`,
          actor_name: '示範經理',
          voided: true,
        }))
      : [],
  )
  return (
    <div style={{ maxWidth: 1040, margin: 'auto', padding: 16 }}>
      <AppHeader
        user={{
          id: 'demo-user',
          name_zh: '示範經理',
          username: 'demo-manager',
          is_admin: true,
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
      <h2>DEMO 示範工程</h2>
      <PageTabs
        label="專案頁籤"
        value="reports"
        onChange={() => {}}
        tabs={['概況', '查驗單', '檢查表', '報告', '設定'].map((label, i) => ({
          id: i === 3 ? 'reports' : String(i),
          label,
          panelId: 'demo-panel',
        }))}
      />
      <main>
        <p>
          <a href="#reports">← 返回報告</a>
        </p>
        <h1>{params.has('settings') ? '專案報告設定' : report.name}</h1>
        {params.has('settings') ? (
          <ReportDefaultsPanel
            value={defaults}
            templates={params.get('data') === 'zero' ? [] : exampleTemplates}
            highestAssigned={100}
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
              {!events.length && <p>還沒有送給業主。</p>}
              {events.map((event) => (
                <article key={event.id}>
                  <p
                    style={{
                      textDecoration: event.voided ? 'line-through' : '',
                    }}
                  >
                    {event.occurred_on} · {event.actor_name} ·{' '}
                    {keepTogether(event.note ?? '登記事件')}
                    {event.voided && '（已作廢）'}
                  </p>
                  <ReportEventVoid
                    event={event}
                    canManage
                    onVoid={async (id) => {
                      setEvents((items) =>
                        items.map((item) =>
                          item.id === id ? { ...item, voided: true } : item,
                        ),
                      )
                    }}
                  />
                </article>
              ))}
            </section>
          </>
        )}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <DeliveryShowcase />
  </MemoryRouter>,
)
