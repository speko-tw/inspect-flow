import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DataMemoryRouter } from './testing/DataMemoryRouter'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import App from './App'
import type { FieldSheet } from './sheets'
import { preloadLazyRoutes } from './testing/preloadRoutes'
import { currentUserFixture } from './testing/contractFixtures'
import fieldSheetFixture from './sheets/fixtures/field.sheets.list.response.json'
import { summaryResponse } from './testing/summaryFixture'

// 有指派資料，任務頁才會依 FUI-R02 停在「我的任務」；沒有指派時
// 預設改成「全部」並重掛清單，先抓到的標題節點會被換掉。
const ASSIGNED_TASK: FieldSheet = {
  ...(fieldSheetFixture.items[1] as FieldSheet),
  id: '6c1f0e0a-0000-4000-8000-000000000067',
  name: '路由測試的指派任務',
  project_id: '6c1f0e0a-0000-4000-8000-000000000001',
  project_name: '示範工程',
  assignee: {
    id: '6c1f0e0a-0000-4000-8000-00000000000d',
    name_zh: '測試使用者',
  },
}

// 加上 RequireAuth 之後，/admin、/field 會先呼叫目前使用者 API
// （AUT-R08）。這裡只驗證路由本身接得到正確的畫面，所以提供一個
// 一律回傳「已登入」的替身，讓兩個測試維持原本只測路由的範圍；
// 未登入時的導向行為由 RequireAuth.test.tsx 驗證。
function stubAuthenticatedFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/auth/me')) {
        return Response.json({
          id: '6c1f0e0a-0000-4000-8000-00000000000d',
          username: 'user',
          email: 'user@example.com',
          name_en: 'Test User',
          name_zh: '測試使用者',
          is_admin: true,
          must_change_password: false,
          has_office_access: true,
          has_field_access: true,
          can_inspect_tasks: true,
          has_template_access: true,
        })
      }
      if (/\/(users|companies|projects)\?/.test(url)) {
        return Response.json({ items: [], next_cursor: null })
      }
      if (url.includes('/field/inspection-tasks?')) {
        return Response.json({
          items: [ASSIGNED_TASK],
          next_cursor: null,
          header: {
            counts: { WAITING: 1, INCOMPLETE: 0, DONE: 0 },
            floors: [],
            needs_after_photos: 0,
          },
        })
      }
      return Response.json([])
    }),
  )
}

// 拆包模組的首次載入成本放在 hook，不佔各測試斷言的 1 秒（#295）。
beforeAll(preloadLazyRoutes)

describe('App routing', () => {
  beforeEach(() => {
    stubAuthenticatedFetch()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders the admin user management page on /admin', async () => {
    await act(async () => {
      render(
        <DataMemoryRouter initialEntries={['/accounts']}>
          <App />
        </DataMemoryRouter>,
      )
    })

    expect(
      await screen.findByRole('heading', { name: '人員與公司' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(`InspectFlow v${__INSPECTFLOW_VERSION__}`),
    ).toBeInTheDocument()
    expect(screen.queryByText('今日任務')).not.toBeInTheDocument()
  })

  it('renders Field tasks on /field', async () => {
    render(
      <DataMemoryRouter initialEntries={['/sheets']}>
        <App />
      </DataMemoryRouter>,
    )

    // 等指派資料出現代表預設範圍已定，標題才是穩定狀態。
    await screen.findByText(ASSIGNED_TASK.name)
    expect(
      screen.getByRole('heading', { name: '我的查驗單' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(`InspectFlow v${__INSPECTFLOW_VERSION__}`),
    ).toBeInTheDocument()
    expect(screen.queryByText('帳號')).not.toBeInTheDocument()
  })

  it('returns not found for the removed Field project URL', async () => {
    render(
      <DataMemoryRouter initialEntries={['/field/projects/project-1']}>
        <App />
      </DataMemoryRouter>,
    )

    expect(
      await screen.findByRole('heading', { name: '找不到這個頁面' }),
    ).toBeVisible()
  })

  it('shows the release version on the login page', async () => {
    render(
      <DataMemoryRouter initialEntries={['/login']}>
        <App />
      </DataMemoryRouter>,
    )

    expect(
      await screen.findByRole('heading', { name: '登入' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(`InspectFlow v${__INSPECTFLOW_VERSION__}`),
    ).toBeInTheDocument()
  })

  it('login sends a project.read-only member to the readable project overview', async () => {
    const viewer = currentUserFixture({
      id: 'read-only-user',
      username: 'viewer',
      email: 'viewer@example.com',
      has_project_access: true,
    })
    const summary = {
      project: {
        id: 'project-1',
        project_code: 'DEMO-001',
        name: '示範工程',
        company_role: 'contractor',
      },
      member_count: 1,
      inspection_item_count: 0,
      zone_count: 0,
      plan_count: 0,
      task_counts: {
        DRAFT: 0,
        PENDING: 0,
        IN_PROGRESS: 0,
        COMPLETED: 0,
        CANCELLED: 0,
      },
      pending_reinspection_task_count: 0,
      next_steps: [],
      primary_step: null,
      task_counts_visible: false,
      draft_tasks_missing_assignee: 0,
      viewer_permission_codes: ['project.read'],
      can_apply_templates: false,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/setup/status')) {
          return Response.json({ setup_required: false })
        }
        if (url.endsWith('/auth/login')) return Response.json(viewer)
        if (url.endsWith('/auth/me')) return Response.json(viewer)
        if (url.endsWith('/me/projects')) {
          return Response.json([
            {
              id: 'project-1',
              project_code: 'DEMO-001',
              name: '示範工程',
              client_name: '示範業主',
              site_location: '示範工地',
              planned_start_date: null,
              planned_completion_date: null,
              role_names: [],
              has_office_access: true,
              can_apply_templates: false,
            },
          ])
        }
        if (url.endsWith('/projects/project-1/workflow-summary')) {
          return Response.json(summaryResponse(summary))
        }
        return Response.json(
          { error: { code: 'test.unexpected_request' } },
          { status: 404 },
        )
      }),
    )
    render(
      <DataMemoryRouter initialEntries={['/login']}>
        <App />
      </DataMemoryRouter>,
    )

    await screen.findByLabelText('帳號名稱或 Email')
    fireEvent.change(screen.getByLabelText('帳號名稱或 Email'), {
      target: { value: 'viewer' },
    })
    fireEvent.change(screen.getByLabelText('密碼'), {
      target: { value: 'password' },
    })
    fireEvent.click(screen.getByRole('button', { name: '登入' }))

    expect(await screen.findByRole('heading', { name: '概況' })).toBeVisible()
    const overview = screen.getByRole('region', { name: '概況' })
    expect(
      await within(overview).findByText(/目前無法查看查驗單進度/),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: '無權限' })).toBeNull()
  })

  it('shows the release version on the first setup page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ setup_required: true })),
    )
    render(
      <DataMemoryRouter initialEntries={['/setup']}>
        <App />
      </DataMemoryRouter>,
    )

    expect(await screen.findByLabelText('首次登入碼')).toBeInTheDocument()
    expect(
      await screen.findByText(`InspectFlow v${__INSPECTFLOW_VERSION__}`),
    ).toBeInTheDocument()
  })
})
