import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { enableSheetsMock, checklistsApi } from '../../../../sheets'
import ChecklistEditorPage from '../ChecklistEditorPage'
import { newField } from '../model'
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
      id: crypto.randomUUID(),
      sequence: i + 1,
      title: `示範檢查項目 ${i + 1}`,
      measurement_fields: [],
      numeric_standard: null,
    }))
  }
  if (params.get('data') === 'time' && record) {
    await checklistsApi.update(world.project.id, record.id, {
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
    })
  }
  const edit = params.has('edit') && record
  const actual = `/projects/${world.project.id}/checklists/${
    edit ? record.id : 'new'
  }`
  // 此開發入口使用 memory router 保留網址查詢參數供量測器切換場景。
  const memory = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/checklists/new',
        element: (
          <ChecklistEditorPage
            viewerPermissions={['project_inspection_item.edit']}
          />
        ),
      },
      {
        path: '/projects/:projectId/checklists/:checklistId',
        element: (
          <ChecklistEditorPage
            viewerPermissions={['project_inspection_item.edit']}
          />
        ),
      },
      {
        path: '/projects/:projectId/checklists',
        element: <p role="status">檢查表已儲存</p>,
      },
    ],
    { initialEntries: [actual] },
  )
  createRoot(document.getElementById('root')!).render(
    <main style={{ maxWidth: 1200, margin: 'auto', padding: 16 }}>
      <RouterProvider router={memory} />
    </main>,
  )
}
void start()
