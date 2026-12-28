import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { currentUserFixture } from '../../testing/contractFixtures'
import DashboardPage from './DashboardPage'

const api = vi.hoisted(() => ({
  listConsole: vi.fn(),
  listOverduePlans: vi.fn(),
  listOverdueSheets: vi.fn(),
}))
vi.mock('./overdueSheetsApi', () => ({
  listOverdueSheets: api.listOverdueSheets,
}))
vi.mock('./consoleApi', () => api)
vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  listOverduePlans: api.listOverduePlans,
}))
const summary = {
  project_count: 200,
  active_project_count: 180,
  completion_rate: 0.5,
  pending_count: 3,
  in_progress_count: 2,
  completed_count: 5,
  overdue_count: 2,
  stalled_count: 1,
  undispatched_count: 4,
  no_manager_count: 1,
}
const project = {
  project_id: 'demo-1',
  project_code: 'DEMO-001',
  name: 'DEMO 示範工程',
  lifecycle_state: 'ACTIVE',
  completion_rate: 0.5,
  pending_count: 3,
  in_progress_count: 2,
  completed_count: 5,
  overdue_count: 2,
  stalled_count: 1,
  undispatched_count: 4,
  member_count: 3,
  manager_count: 1,
  managers: [{ user_id: 'pm', name: 'DEMO 經理' }],
  can_open_project: false,
  planned_completion_date: null,
  updated_at: '2026-12-20T00:00:00Z',
}
beforeEach(() => {
  vi.clearAllMocks()
  api.listOverduePlans.mockResolvedValue({
    as_of_date: '2026-12-23',
    overdue_count: 2,
    undated_count: 1,
    items: [
      {
        plan_id: 'demo-plan',
        name: 'DEMO 逾期計畫',
        planned_completion_date: '2026-12-20',
        overdue_days: 3,
        unfinished_task_count: 4,
        reschedule_count: 1,
      },
    ],
    next_cursor: null,
  })
  api.listConsole.mockResolvedValue({
    summary,
    items: [project],
    next_cursor: 'next',
  })
})
function setup() {
  render(
    <MemoryRouter>
      <DashboardPage
        user={currentUserFixture({
          is_admin: false,
          management_rights: {
            people: false,
            templates: false,
            all_projects: true,
          },
        })}
      />
    </MemoryRouter>,
  )
}
it('固定頁名、三種檢視、後端摘要及純管理者唯讀入口', async () => {
  setup()
  expect(
    await screen.findByRole('link', { name: 'DEMO 示範工程' }),
  ).toHaveAttribute('href', '/overview/projects/demo-1/sheets')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    '全部專案',
  )
  expect(screen.getByRole('group', { name: '檢視方式' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '新增專案' })).toHaveAttribute(
    'href',
    '/projects/new',
  )
  expect(
    screen.queryByRole('link', { name: '專案管理' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /刪除|移出/ }),
  ).not.toBeInTheDocument()
  expect(
    within(screen.getByLabelText('概況')).getByText('180'),
  ).toBeInTheDocument()
})
it('篩選及排序交給 API，分頁保留條件', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'ARCHIVED' },
  })
  await waitFor(() =>
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ lifecycle: 'ARCHIVED', sort: 'anomalies' }),
    ),
  )
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  await waitFor(() =>
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ lifecycle: 'ARCHIVED', cursor: 'next' }),
    ),
  )
})
it('成員由專案名稱進完整頁籤；切換檢視保留固定 h1', async () => {
  api.listConsole.mockResolvedValue({
    summary,
    items: [{ ...project, can_open_project: true }],
    next_cursor: null,
  })
  setup()
  expect(
    await screen.findByRole('link', { name: project.name }),
  ).toHaveAttribute('href', '/projects/demo-1')
  api.listConsole.mockResolvedValue({ summary, items: [], next_cursor: null })
  fireEvent.click(screen.getByRole('button', { name: '依人員' }))
  await waitFor(() =>
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ view: 'people' }),
    ),
  )
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    '全部專案',
  )
})
it('失敗可就地重試，不顯示上一個條件的資料', async () => {
  api.listConsole.mockRejectedValueOnce(new Error('offline'))
  setup()
  expect(
    await screen.findByText('無法載入全部專案，請重新載入。'),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  expect(
    await screen.findByRole('link', { name: project.name }),
  ).toBeInTheDocument()
})

it('舊分頁晚回應不混入新搜尋結果', async () => {
  let resolve!: (page: unknown) => void
  const oldPage = new Promise((done) => {
    resolve = done
  })
  setup()
  await screen.findByRole('link', { name: project.name })
  api.listConsole.mockReturnValueOnce(oldPage)
  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  const nextProject = {
    ...project,
    project_id: 'demo-new',
    name: 'DEMO 新條件工程',
  }
  api.listConsole.mockResolvedValue({
    summary,
    items: [nextProject],
    next_cursor: null,
  })
  fireEvent.change(screen.getByLabelText('搜尋專案', { exact: true }), {
    target: { value: '新條件' },
  })
  await screen.findByRole('link', { name: nextProject.name })
  resolve({
    summary,
    items: [{ ...project, project_id: 'late', name: 'DEMO 過期分頁' }],
    next_cursor: null,
  })
  await waitFor(() =>
    expect(
      screen.queryByRole('link', { name: 'DEMO 過期分頁' }),
    ).not.toBeInTheDocument(),
  )
})

it('專案管理顯示逾期查驗單明細，用該專案範圍讀取', async () => {
  api.listOverdueSheets.mockResolvedValue({
    items: [
      {
        project_id: project.project_id,
        project_name: project.name,
        sheet_id: 's-overdue',
        name: 'DEMO 逾期查驗單',
        due_date: '2026-12-20',
        overdue_days: 8,
        status: 'IN_PROGRESS',
        assignee_name: '林查核',
      },
    ],
    next_cursor: null,
  })
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '管理專案' }))
  expect(
    await screen.findByRole('heading', { name: '查核逾期' }),
  ).toBeInTheDocument()
  expect(
    await screen.findByRole('link', { name: 'DEMO 逾期查驗單' }),
  ).toBeVisible()
  expect(api.listOverdueSheets).toHaveBeenCalledWith(project.project_id)
  expect(api.listOverduePlans).not.toHaveBeenCalled()
})
