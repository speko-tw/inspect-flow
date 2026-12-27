import { newIdempotencyKey } from '../../../../field/uploadQueue/idempotencyKey'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import {
  enableSheetsMock,
  checklistsApi,
  type ChecklistPatch,
} from '../../../../sheets'
import ChecklistEditorPage from '../ChecklistEditorPage'
import { newField } from '../model'
import AppHeader from '../../../../layout/AppHeader'
import { CurrentUserProvider } from '../../../../auth/useCurrentUser'
import { currentUserFixture } from '../../../../testing/contractFixtures'
import ProjectSectionShell from '../../../projectHome/ProjectSectionShell'
import '../../../../styles.css'

/** T22 的開發驗收入口，僅由本 HTML 引用；T40 切換完成時移除。 */
async function start() {
  if (!import.meta.env.DEV) return
  const params = new URLSearchParams(location.search)
  document.documentElement.dataset.theme =
    params.get('theme') === 'dark' ? 'dark' : 'light'
  const controls = await enableSheetsMock({
    role: 'engineer',
    longNames: params.get('data') === 'long',
    scenario: params.get('data') === 'zero' ? 'empty' : 'demo',
  })
  if (!controls) return
  controls.setLatency(Number(params.get('latency') ?? 0))
  if (params.get('failure') === 'load')
    controls.failNext('systems.list', { status: 503, code: 'server.busy' })
  const world = controls.world()
  const record = world.checklists[0]
  if (params.get('data') === 'many' && record) {
    const prototype = record.points[0]
    record.points = Array.from({ length: 200 }, (_, i) => ({
      ...structuredClone(prototype),
      id: newIdempotencyKey(),
      sequence: i + 1,
      title: `示範檢查項目 ${i + 1}`,
      measurement_fields: [],
      numeric_standard: null,
    }))
  }
  if (params.get('data') === 'time' && record) {
    const patch: Omit<ChecklistPatch, 'content_version' | 'preview_token'> = {
      inspection_points: [
        {
          sequence: 1,
          title: '測試時間',
          instruction: '',
          measurement_fields: [
            {
              ...newField('開始時間'),
              field_type: 'datetime',
              time_role: 'START',
              required: false,
            },
          ],
          evidence_requirements: [{ min_count: 1 }],
        },
      ],
      apply_to_open_sheets: false,
    }
    // 契約要求帶內容版本與預覽 token：先讀目前版本，再取預覽。
    const page = await checklistsApi.list(world.project.id, { limit: 100 })
    const current = page.items.find((item) => item.id === record.id)!
    const impact = await checklistsApi.previewChange(
      world.project.id,
      record.id,
      {
        inspection_points: patch.inspection_points,
        content_version: current.content_version,
      },
    )
    await checklistsApi.update(world.project.id, record.id, {
      ...patch,
      content_version: current.content_version,
      preview_token: impact.preview_token,
    })
  }
  const edit = params.has('edit') && record
  const actual = `/projects/${world.project.id}/checklists/${
    edit ? record.id : 'new'
  }`
  // 此開發入口使用 memory router 保留網址查詢參數供量測器切換場景。
  const permissions = [
    'project_inspection_item.edit',
    'inspection_task.read',
    'inspection_result.read',
  ]
  const user = currentUserFixture({
    id: 'demo-user',
    is_admin: false,
    can_inspect_tasks: true,
    can_create_project: true,
    has_project_access: true,
    project_roles: ['engineer'],
    appearance: params.get('theme') === 'dark' ? 'dark' : 'light',
  })
  function editor() {
    return (
      <CurrentUserProvider value={{ user, clear: () => {} }}>
        <div className="app-shell">
          <AppHeader
            user={user}
            navLabel="主要導覽"
            navItems={[
              { to: '/projects', label: '我的專案' },
              { to: '/field/tasks', label: '我的查驗單' },
            ]}
          />
          <main>
            <ProjectSectionShell
              project={{
                project_code: world.project.code,
                name: world.project.name,
                lifecycle_state: world.project.lifecycle,
              }}
              projectId={world.project.id}
              activeSection="checklists"
              viewerPermissions={permissions}
            >
              <ChecklistEditorPage viewerPermissions={permissions} />
            </ProjectSectionShell>
          </main>
        </div>
      </CurrentUserProvider>
    )
  }
  const memory = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/checklists/new',
        element: editor(),
      },
      {
        path: '/projects/:projectId/checklists/:checklistId',
        element: editor(),
      },
      {
        path: '/projects/:projectId/checklists',
        element: <p role="status">檢查表已儲存</p>,
      },
    ],
    { initialEntries: [actual] },
  )
  createRoot(document.getElementById('root')!).render(
    <RouterProvider router={memory} />,
  )
}
void start()
