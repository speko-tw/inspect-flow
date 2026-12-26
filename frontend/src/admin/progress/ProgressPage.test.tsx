import { ProjectLifecycleContext } from '../projectHome/ProjectSectionShell'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { StrictMode } from 'react'
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import type { InspectionTask } from '../planning/api'
import type { WorkflowSummary } from '../projectHome/api'
import { ManagementApiError } from '../api'
import { markSignedOut, resetSessionMemory } from '../../auth/sessionMemory'
import { currentUserFixture } from '../../testing/contractFixtures'
import ProgressPage, { resetProgressListMemory } from './ProgressPage'
import progressContract from './fixtures/project-progress-contract.json'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  summary: vi.fn(),
}))

vi.mock('./api', () => ({ listProgressTasks: mocks.list }))
vi.mock('../planning/api', () => ({
  planningClient: { getTask: mocks.detail },
}))
vi.mock('../projectHome/api', () => ({
  getWorkflowSummary: mocks.summary,
}))
vi.mock('../../auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: currentUserFixture({ id: 'viewer' }) }),
}))

const projectId = '11111111-1111-7111-8111-111111111111'
const taskId = '22222222-2222-7222-8222-222222222222'

function task(): InspectionTask {
  return {
    id: taskId,
    project_id: projectId,
    plan_id: '33333333-3333-7333-8333-333333333333',
    plan: {
      id: '33333333-3333-7333-8333-333333333333',
      name: '北區計畫',
      archived: false,
    },
    item_summary: progressContract.item_summary,
    name: '表面檢查等 2 項',
    status: 'PENDING',
    inspection_level: 'self_inspection',
    items: [
      {
        id: 'item-1',
        status: 'PENDING',
        needs_reinspection: true,
        snapshots: [],
        current_snapshot: {
          revision: 1,
          source_standard_revision: 1,
          title: '表面檢查',
          instruction: '',
          source_template_name: '',
          is_current: true,
          inspection_points: [],
        },
      },
    ],
    assignee_id: null,
    assignee: null,
    zone_id: null,
    zone: null,
    location_text: null,
    cancellation_reason: null,
    cancelled_from: null,
    started_by: null,
    completed_by: null,
    started_by_user: null,
    completed_by_user: null,
    dispatched_at: '2026-10-01T00:00:00Z',
    created_at: '2026-09-30T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
  }
}

function summary(): WorkflowSummary {
  return {
    project: {
      id: projectId,
      project_code: 'P1',
      name: '示範',
      company_role: 'contractor',
    },
    member_count: 1,
    inspection_item_count: 2,
    zone_count: 0,
    plan_count: 1,
    task_counts: {
      DRAFT: 0,
      PENDING: 1,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    },
    pending_reinspection_task_count: 1,
    next_steps: [],
    primary_step: null,
    task_counts_visible: true,
    can_apply_templates: false,
    draft_tasks_missing_assignee: 0,
    viewer_permission_codes: ['inspection_task.read'],
  }
}

function page(
  initial: string,
  viewerPermissions = ['inspection_task.read'],
  strict = false,
  lifecycle: 'ACTIVE' | 'CLOSED' | 'ARCHIVED' = 'ACTIVE',
) {
  const tree = (
    <MemoryRouter initialEntries={[initial]}>
      <header>
        <h1>DEMO-001｜示範工程</h1>
        <Link to="/outside">離開進度</Link>
      </header>
      <Routes>
        <Route
          path="/outside"
          element={
            <>
              <p>其他頁面</p>
              <BrowserBack />
              <Link to={`/projects/${projectId}/progress?status=PENDING`}>
                返回進度
              </Link>
            </>
          }
        />
        <Route
          path="/projects/:projectId/progress"
          element={<ProgressPage viewerPermissions={viewerPermissions} />}
        />
        <Route
          path="/projects/:projectId/progress/tasks/:taskId"
          element={<ProgressPage viewerPermissions={viewerPermissions} />}
        />
      </Routes>
    </MemoryRouter>
  )
  // main.tsx 以 StrictMode 掛載；開發時 effect 會多執行一次。
  render(
    <ProjectLifecycleContext.Provider value={lifecycle}>
      {strict ? <StrictMode>{tree}</StrictMode> : tree}
    </ProjectLifecycleContext.Provider>,
  )
}

function BrowserBack() {
  const navigate = useNavigate()
  return <button onClick={() => navigate(-1)}>瀏覽器上一頁</button>
}

beforeEach(() => {
  resetProgressListMemory()
  resetSessionMemory()
  mocks.list.mockReset()
  mocks.detail.mockReset()
  mocks.summary.mockReset()
  mocks.list.mockResolvedValue({ items: [task()], next_cursor: null })
  mocks.detail.mockResolvedValue(task())
  mocks.summary.mockResolvedValue(summary())
  vi.stubGlobal('scrollTo', vi.fn())
})

it('keeps filter focus and reloads when returning to the list directly', async () => {
  page(`/projects/${projectId}/progress`)
  const pending = await screen.findByRole('button', { name: '待開始 1' })
  pending.focus()
  fireEvent.click(pending)
  await waitFor(() => expect(pending).toHaveAttribute('aria-pressed', 'true'))
  expect(pending).toHaveFocus()
  expect(mocks.list).toHaveBeenCalledTimes(2)

  fireEvent.click(screen.getByRole('button', { name: '全部 1' }))
  await screen.findByRole('link', { name: /表面檢查等 2 項/ })
  expect(mocks.list).toHaveBeenCalledTimes(3)

  fireEvent.click(screen.getByRole('link', { name: '離開進度' }))
  fireEvent.click(await screen.findByRole('link', { name: '返回進度' }))
  await screen.findByRole('button', { name: '待開始 1' })
  expect(mocks.list).toHaveBeenCalledTimes(4)
})

it('refetches when browser Back revisits a consumed detail return entry', async () => {
  page(`/projects/${projectId}/progress`)
  fireEvent.click(await screen.findByRole('link', { name: /表面檢查等 2 項/ }))
  await screen.findByRole('heading', { name: '任務詳情' })
  fireEvent.click(screen.getByRole('link', { name: '返回進度' }))
  await screen.findByRole('link', { name: /表面檢查等 2 項/ })
  expect(mocks.list).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('link', { name: '離開進度' }))
  fireEvent.click(await screen.findByRole('button', { name: '瀏覽器上一頁' }))
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
  expect(
    await screen.findByRole('link', { name: /表面檢查等 2 項/ }),
  ).toBeVisible()
})

it('refetches after leaving detail through the header', async () => {
  page(`/projects/${projectId}/progress?status=PENDING`)
  fireEvent.click(
    await screen.findByRole('link', {
      name: /表面檢查等 2 項/,
    }),
  )
  await screen.findByRole('heading', { name: '任務詳情' })
  fireEvent.click(screen.getByRole('link', { name: '離開進度' }))
  fireEvent.click(await screen.findByRole('link', { name: '返回進度' }))
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
})

it('does not mark a modified card click as a detail return', async () => {
  page(`/projects/${projectId}/progress?status=PENDING`)
  const card = await screen.findByRole('link', {
    name: /表面檢查等 2 項/,
  })
  fireEvent.click(card, { ctrlKey: true })
  expect(screen.queryByRole('heading', { name: '任務詳情' })).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '離開進度' }))
  fireEvent.click(await screen.findByRole('link', { name: '返回進度' }))
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
})

it('uses the saved task name before the item summary', async () => {
  const renamed = { ...task(), name: '自訂巡檢任務' }
  mocks.list.mockResolvedValueOnce({ items: [renamed], next_cursor: null })
  mocks.detail.mockResolvedValueOnce(renamed)
  page(`/projects/${projectId}/progress`)
  const card = await screen.findByRole('link', { name: /自訂巡檢任務/ })
  expect(card).not.toHaveTextContent('表面檢查等 2 項')
  fireEvent.click(card)
  expect(
    await screen.findByRole('heading', {
      name: '自訂巡檢任務',
    }),
  ).toBeVisible()
})

it('shows six available status filters and a single keyboard reachable card', async () => {
  page(`/projects/${projectId}/progress?status=reinspection`)
  const current = await screen.findByRole('button', { name: '待重查 1' })
  expect(current).toHaveAttribute('aria-pressed', 'true')
  // IP-R35／UDS-R34：與「我的任務」同一套切換按鈕，不再是帶底線的連結。
  const group = screen.getByRole('group', { name: '任務狀態' })
  expect(group.querySelectorAll('button')).toHaveLength(6)
  expect(group.querySelectorAll('a')).toHaveLength(0)
  expect(within(group).getAllByRole('button', { pressed: true })).toHaveLength(
    1,
  )
  expect(mocks.list).toHaveBeenCalledWith(projectId, 'reinspection')
  const card = await screen.findByRole('link', {
    name: /表面檢查等 2 項/,
  })
  expect(card.querySelectorAll('a')).toHaveLength(0)
  expect(card.querySelector('.badge')).toBeVisible()
  expect(card.querySelector('.badge')?.parentElement).toBe(card)
  expect(card).toHaveAttribute(
    'href',
    `/projects/${projectId}/progress/tasks/${taskId}` + '?status=reinspection',
  )
  expect(card).toHaveTextContent('未填地點')
  expect(card).toHaveTextContent('未指派')
  expect(card).toHaveTextContent('待重查')
})

it.each([
  ['project engineer', ['inspection_task.read', 'inspection_task.dispatch']],
  ['Admin effective permissions', ['inspection_task.dispatch']],
])('shows the draft filter to %s', async (_role, viewerPermissions) => {
  page(`/projects/${projectId}/progress?status=DRAFT`, viewerPermissions)
  const group = await screen.findByRole('group', { name: '任務狀態' })
  expect(
    within(group).getByRole('button', { name: '草稿 0' }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(mocks.list).toHaveBeenCalledWith(projectId, 'DRAFT')
})

it.each([
  ['read-only member', ['inspection_task.read']],
  ['field inspector', ['inspection_task.read', 'inspection_task.inspect']],
])(
  'hides draft filter and normalizes a draft URL for a %s',
  async (_role, viewerPermissions) => {
    page(`/projects/${projectId}/progress?status=DRAFT`, viewerPermissions)
    const group = await screen.findByRole('group', { name: '任務狀態' })
    expect(within(group).queryByRole('button', { name: /草稿/ })).toBeNull()
    expect(
      within(group).getByRole('button', { name: '全部 1' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(mocks.list).toHaveBeenCalledWith(projectId, 'all')
  },
)

it('treats an unknown URL filter as all without hiding the list', async () => {
  page(`/projects/${projectId}/progress?status=BOGUS`)
  expect(
    await screen.findByRole('button', { name: '全部 1' }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(mocks.list).toHaveBeenCalledWith(projectId, 'all')
  expect(
    await screen.findByRole('link', {
      name: /表面檢查等 2 項/,
    }),
  ).toBeVisible()
})

it('keeps cards visible when summary counts fail', async () => {
  mocks.summary.mockRejectedValueOnce(new Error('network'))
  page(`/projects/${projectId}/progress?status=CANCELLED`)
  expect(
    await screen.findByRole('link', {
      name: /表面檢查等 2 項/,
    }),
  ).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('無法載入任務數字')
  expect(screen.getByRole('button', { name: '重新載入數字' })).toBeVisible()
})

it('沒有計畫欄位的查驗單仍可顯示進度與詳情', async () => {
  const sheet = task()
  delete sheet.plan
  delete sheet.plan_id
  mocks.list.mockResolvedValueOnce({ items: [sheet], next_cursor: null })
  mocks.detail.mockResolvedValueOnce(sheet)
  page(`/projects/${projectId}/progress?status=PENDING`)
  const card = await screen.findByRole('link', { name: /表面檢查等 2 項/ })
  expect(card).not.toHaveTextContent('計畫')
  fireEvent.click(card)
  expect(
    await screen.findByRole('heading', { name: '任務詳情' }),
  ).toBeVisible()
  expect(screen.queryByText('計畫')).toBeNull()
})

it('does not render a task from a different project', async () => {
  mocks.detail.mockResolvedValueOnce({
    ...task(),
    project_id: 'another-project',
  })
  page(`/projects/${projectId}/progress/tasks/${taskId}`)
  expect(
    await screen.findByRole('heading', {
      name: '找不到這筆任務',
    }),
  ).toBeVisible()
  expect(screen.getByRole('link', { name: '前往我的首頁' })).toBeVisible()
})

it.each([404, 422])(
  'renders a missing task as a page-level 404 (%s)',
  async (status) => {
    mocks.detail.mockRejectedValueOnce(
      new ManagementApiError(status, 'resource.not_found'),
    )
    page(`/projects/${projectId}/progress/tasks/${taskId}`)
    expect(
      await screen.findByRole('heading', { name: '找不到這筆任務' }),
    ).toHaveProperty('tagName', 'H2')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  },
)

it('renders a forbidden task with a section heading', async () => {
  mocks.detail.mockRejectedValueOnce(
    new ManagementApiError(403, 'permission.denied'),
  )
  page(`/projects/${projectId}/progress/tasks/${taskId}`)
  expect(
    await screen.findByRole('heading', { name: '無權限' }),
  ).toHaveProperty('tagName', 'H2')
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
})

it('shows an empty-state message when the selected filter has no tasks', async () => {
  mocks.list.mockResolvedValueOnce({ items: [], next_cursor: null })
  page(`/projects/${projectId}/progress?status=CANCELLED`)
  expect(await screen.findByText('這個狀態目前沒有任務。')).toBeVisible()
})

it('restores multiple loaded pages and the scroll position after task detail', async () => {
  const second = {
    ...task(),
    id: '44444444-4444-7444-8444-444444444444',
    name: '鋼筋檢查',
    item_summary: { first_title: '鋼筋檢查', count: 1 },
  }
  mocks.list
    .mockResolvedValueOnce({ items: [task()], next_cursor: 'next-page' })
    .mockResolvedValueOnce({ items: [second], next_cursor: null })
  page(`/projects/${projectId}/progress?status=PENDING`)
  fireEvent.click(await screen.findByRole('button', { name: '載入更多' }))
  expect(await screen.findByRole('link', { name: /鋼筋檢查/ })).toBeVisible()

  Object.defineProperty(window, 'scrollY', {
    configurable: true,
    value: 720,
  })
  fireEvent.click(screen.getByRole('link', { name: /表面檢查等 2 項/ }))
  await screen.findByRole('heading', { name: '任務詳情' })
  fireEvent.click(screen.getByRole('link', { name: '返回進度' }))

  expect(await screen.findByRole('link', { name: /鋼筋檢查/ })).toBeVisible()
  expect(mocks.list).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith(0, 720))
})

it.each([false, true])(
  'ADM-R44：清單畫出來之後才還原捲動位置（StrictMode：%s）',
  async (strict) => {
    // 頁面還沒長高就捲動，瀏覽器會把位置夾在頂端附近。
    const cardsAtScroll: number[] = []
    vi.stubGlobal(
      'scrollTo',
      vi.fn(() => {
        cardsAtScroll.push(document.querySelectorAll('.progress-card').length)
      }),
    )
    page(`/projects/${projectId}/progress`, ['inspection_task.read'], strict)
    const card = await screen.findByRole('link', { name: /表面檢查等 2 項/ })
    const reads = mocks.list.mock.calls.length
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 720,
    })
    fireEvent.click(card)
    await screen.findByRole('heading', { name: '任務詳情' })
    cardsAtScroll.length = 0
    fireEvent.click(screen.getByRole('link', { name: '返回進度' }))

    await screen.findByRole('link', { name: /表面檢查等 2 項/ })
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith(0, 720))
    expect(cardsAtScroll.length).toBeGreaterThan(0)
    expect(cardsAtScroll.every((count) => count === 1)).toBe(true)
    // 沿用已載入的卡片，不重讀第一頁。
    expect(mocks.list).toHaveBeenCalledTimes(reads)
  },
)

it('clears saved progress pages when the user signs out', async () => {
  page(`/projects/${projectId}/progress`)
  fireEvent.click(await screen.findByRole('link', { name: /表面檢查等 2 項/ }))
  await screen.findByRole('heading', { name: '任務詳情' })
  markSignedOut()
  fireEvent.click(screen.getByRole('link', { name: '返回進度' }))
  await screen.findByRole('button', { name: '全部 1' })
  expect(mocks.list).toHaveBeenCalledTimes(2)
})

it('preserves loaded cards after a load more error and retries the cursor', async () => {
  mocks.list.mockReset()
  mocks.list
    .mockResolvedValueOnce({
      items: [task()],
      next_cursor: 'next-page',
    })
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ items: [], next_cursor: null })
  page(`/projects/${projectId}/progress?status=COMPLETED`)
  fireEvent.click(
    await screen.findByRole('button', {
      name: '載入更多',
    }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('無法載入任務')
  expect(
    screen.getByRole('link', {
      name: /表面檢查等 2 項/,
    }),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(3))
  expect(mocks.list).toHaveBeenLastCalledWith(
    projectId,
    'COMPLETED',
    'next-page',
  )
})

it('returns to the saved filter and cards after opening read only detail', async () => {
  page(`/projects/${projectId}/progress?status=PENDING`)
  fireEvent.click(
    await screen.findByRole('link', {
      name: /表面檢查等 2 項/,
    }),
  )
  expect(
    await screen.findByRole('heading', {
      name: '任務詳情',
    }),
  ).toBeInTheDocument()
  expect(screen.getByText('尚未開始')).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /修改|派出|取消/ }),
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: '返回進度' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '待開始 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    ),
  )
  expect(mocks.list).toHaveBeenCalledTimes(1)
})

it.each([
  ['事件當時快照', 'event_time', '工程師甲'],
  ['刪除前最後可得姓名', 'pre_deletion_last_known_name', '工程師乙'],
  ['來源缺漏', undefined, '工程師丙'],
  ['來源未註記', undefined, '工程師丁'],
] as const)('任務開始者姓名來源：%s', async (_label, nameSource, name) => {
  const value = task()
  value.started_by = 'actor-id'
  value.started_by_user = {
    id: 'actor-id',
    name_zh: name,
    ...(nameSource ? { name_source: nameSource } : {}),
  }
  mocks.list.mockResolvedValue({ items: [value], next_cursor: null })
  mocks.detail.mockResolvedValue(value)
  mocks.summary.mockResolvedValue(summary())
  page(`/projects/${projectId}/progress?status=PENDING`)
  fireEvent.click(await screen.findByRole('link', { name: /表面檢查等 2 項/ }))
  const detail = await screen.findByRole('heading', { name: '任務詳情' })
  expect(detail).toBeVisible()
  expect(screen.getByText(name, { exact: true })).toBeInTheDocument()
  if (nameSource === 'pre_deletion_last_known_name') {
    expect(
      screen.getByText('（刪除前最後可得姓名，非開始當時快照）'),
    ).toBeInTheDocument()
  }
  if (!nameSource) {
    expect(screen.getByText('（姓名來源未註記）')).toBeInTheDocument()
  }
  expect(screen.queryByText('尚未開始')).not.toBeInTheDocument()
})

it.each([
  ['事件當時快照', 'event_time', '完成者甲'],
  ['刪除前最後可得姓名', 'pre_deletion_last_known_name', '完成者乙'],
] as const)('任務完成者姓名來源：%s', async (_label, nameSource, name) => {
  const value = task()
  value.status = 'COMPLETED'
  value.completed_by = 'completed-id'
  value.completed_by_user = {
    id: 'completed-id',
    name_zh: name,
    name_source: nameSource,
  }
  mocks.list.mockResolvedValue({ items: [value], next_cursor: null })
  mocks.detail.mockResolvedValue(value)
  mocks.summary.mockResolvedValue(summary())
  page(`/projects/${projectId}/progress?status=COMPLETED`)
  fireEvent.click(await screen.findByRole('link', { name: /表面檢查等 2 項/ }))
  await screen.findByRole('heading', { name: '任務詳情' })
  expect(screen.getByText(name, { exact: true })).toBeInTheDocument()
  if (nameSource === 'pre_deletion_last_known_name') {
    expect(
      screen.getByText('（刪除前最後可得姓名，非完成當時快照）'),
    ).toBeInTheDocument()
  } else {
    expect(screen.queryByText(/刪除前最後可得姓名/)).not.toBeInTheDocument()
  }
})

it('有開始者識別但姓名缺漏時不冒稱尚未開始', async () => {
  const value = task()
  value.started_by = 'actor-id'
  value.started_by_user = { id: 'actor-id', name_zh: null }
  value.completed_by = 'completed-id'
  value.completed_by_user = { id: 'completed-id', name_zh: null }
  mocks.list.mockResolvedValue({ items: [value], next_cursor: null })
  mocks.detail.mockResolvedValue(value)
  mocks.summary.mockResolvedValue(summary())
  page(`/projects/${projectId}/progress?status=PENDING`)
  fireEvent.click(await screen.findByRole('link', { name: /表面檢查等 2 項/ }))
  await screen.findByRole('heading', { name: '任務詳情' })
  expect(screen.getAllByText('姓名未留存')).toHaveLength(2)
  expect(screen.queryByText('尚未開始')).not.toBeInTheDocument()
  expect(screen.queryByText('尚未完成')).not.toBeInTheDocument()
})

it.each(['COMPLETED', 'CANCELLED', 'PENDING'] as const)(
  '進度頁停用提醒依 %s 判斷',
  async (status) => {
    const value = task()
    value.status = status
    value.assignee = {
      id: 'inactive',
      username: 'demo-inactive',
      name_zh: '示範同事',
      is_active: false,
    }
    mocks.list.mockResolvedValue({ items: [value], next_cursor: null })
    mocks.detail.mockResolvedValue(value)
    page(`/projects/${projectId}/progress/tasks/${taskId}?status=${status}`)
    const warning = status === 'PENDING'
    expect(
      (
        await screen.findAllByText(
          warning ? '（已停用，請改派）' : '（已停用）',
        )
      ).length,
    ).toBeGreaterThan(0)
    if (!warning) expect(screen.queryByText(/請改派/)).toBeNull()
  },
)

it('數字初載失敗不搶焦點，主動重試同文失敗每次都聚焦', async () => {
  mocks.summary.mockRejectedValue(new Error('network'))
  page(`/projects/${projectId}/progress`)
  const initial = await screen.findByRole('alert')
  expect(initial).not.toHaveFocus()
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const retry = screen.getByRole('button', { name: '重新載入數字' })
    retry.focus()
    fireEvent.click(retry)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    expect(screen.getByRole('alert')).toHaveAttribute('tabindex', '-1')
  }
})

it('手動失敗後 A→B→A 的自動載入不沿用手動身分或搶走篩選焦點', async () => {
  mocks.list.mockImplementation((_project, filter) =>
    filter === 'PENDING'
      ? new Promise(() => undefined)
      : Promise.reject(new Error('DEMO offline')),
  )
  page(`/projects/${projectId}/progress`)
  expect(await screen.findByRole('alert')).not.toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
  const pending = screen.getByRole('button', { name: '待開始 1' })
  pending.focus()
  fireEvent.click(pending)
  await waitFor(() =>
    expect(mocks.list).toHaveBeenLastCalledWith(projectId, 'PENDING'),
  )
  // B 保持請求中就返回 A，來源必須在路由提交前清除。
  expect(pending).toHaveFocus()
  const all = screen.getByRole('button', { name: '全部 1' })
  all.focus()
  fireEvent.click(all)
  await waitFor(() =>
    expect(mocks.list).toHaveBeenLastCalledWith(projectId, 'all'),
  )
  await screen.findByRole('alert')
  expect(all).toHaveFocus()
})

it.each(['CLOSED', 'ARCHIVED'] as const)(
  '無計畫資料的進度在 %s 專案不提示改派',
  async (lifecycle) => {
    const sheet = task()
    delete sheet.plan
    delete sheet.plan_id
    sheet.assignee = {
      id: 'inactive',
      username: 'demo-inactive',
      name_zh: '示範同事',
      is_active: false,
    }
    mocks.list.mockResolvedValueOnce({ items: [sheet], next_cursor: null })
    mocks.detail.mockResolvedValueOnce(sheet)
    page(
      `/projects/${projectId}/progress/tasks/${taskId}`,
      undefined,
      false,
      lifecycle,
    )
    expect((await screen.findAllByText('（已停用）')).length).toBeGreaterThan(
      0,
    )
    expect(screen.queryByText(/請改派/)).toBeNull()
  },
)
