import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import ProjectsConsole from './ProjectsConsole'
import { currentUserFixture } from '../../testing/contractFixtures'

const api = vi.hoisted(() => ({ listConsole: vi.fn() }))
vi.mock('./consoleApi', () => api)
vi.mock('./OverduePlans', () => ({ OverduePlans: () => null }))
vi.mock('../projectHome/ProjectLifecyclePanel', () => ({
  default: ({ onChanged }: { onChanged: (event: unknown) => void }) => (
    <>
      <button
        onClick={() =>
          onChanged({
            kind: 'changed',
            state: 'ARCHIVED',
            message: '專案已封存。',
          })
        }
      >
        模擬封存
      </button>
      <button
        onClick={() =>
          onChanged({
            kind: 'stale',
            state: 'CLOSED',
            message: '專案狀態已由其他人更新，請重新確認。',
          })
        }
      >
        模擬他人更新
      </button>
    </>
  ),
}))
const project = {
  project_id: 'demo-1',
  name: 'DEMO 甲工程',
  project_code: 'DEMO-1',
  lifecycle_state: 'ACTIVE',
  manager_count: 0,
  member_count: 3,
  managers: [],
  can_open_project: true,
  completion_rate: 0.5,
  completed_count: 2,
  completion_denominator_count: 4,
  overdue_count: 2,
  stalled_count: 1,
  undispatched_count: 3,
  updated_at: '2026-12-20T00:00:00Z',
  planned_completion_date: null,
}
const summary = {
  project_count: 2,
  active_project_count: 2,
  completion_rate: 0.5,
  pending_count: 1,
  in_progress_count: 1,
  completed_count: 2,
  overdue_count: 2,
  stalled_count: 1,
  undispatched_count: 3,
  no_manager_count: 1,
}
function Location() {
  const l = useLocation()
  return <output aria-label="網址">{l.search}</output>
}
function setup(search = '') {
  return render(
    <MemoryRouter initialEntries={['/overview' + search]}>
      <ProjectsConsole user={currentUserFixture()} />
      <Location />
    </MemoryRouter>,
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  api.listConsole.mockResolvedValue({
    summary,
    filtered_project_count: 1,
    items: [project],
    next_cursor: null,
  })
})
it('R3/R4：缺經理列顯示啟用成員、完成數與分母及長條', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  expect(screen.getByText('啟用成員 3 人')).toBeVisible()
  expect(screen.getByText('2／4・50%')).toBeVisible()
  expect(screen.getByRole('progressbar', { name: /完成率/ })).toHaveAttribute(
    'aria-valuenow',
    '50',
  )
  expect(screen.getByText('已篩選 1 個專案')).toBeVisible()
})
it('R5：晶片讀取期間保持掛載與焦點', async () => {
  setup()
  const chip = await screen.findByRole('button', { name: /逾期計畫 2/ })
  api.listConsole.mockReturnValue(new Promise(() => {}))
  chip.focus()
  fireEvent.click(chip)
  expect(await screen.findByText('數字更新中…')).toBeVisible()
  expect(chip).toBeInTheDocument()
  expect(chip).toHaveFocus()
  expect(screen.getByLabelText('概況')).toBeInTheDocument()
})
it('R6：封存結果有名稱、動作及去向，不能誤貼成其他專案成功', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '指定專案經理' }))
  api.listConsole.mockResolvedValue({
    summary,
    filtered_project_count: 0,
    items: [],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '模擬封存' }))
  expect(await screen.findByText(/DEMO 甲工程.*封存.*已封存/)).toBeVisible()
  expect(screen.queryByText('已更新專案。')).not.toBeInTheDocument()
})
it('R6：他人更新使用資訊回饋，不顯示假成功', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '指定專案經理' }))
  fireEvent.click(screen.getByRole('button', { name: '模擬他人更新' }))
  const message = await screen.findByText(/DEMO 甲工程.*其他人更新/)
  expect(message.closest('.notice')).not.toHaveClass('notice-success')
})
it('R7/R8：網址還原篩選，連結攜帶返回來源並標明經理', async () => {
  setup(
    '?view=projects&lifecycle=CLOSED&anomaly=stalled&sort=name' +
      '&q=DEMO&manager=none&managerName=沒有專案經理',
  )
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenCalledWith(
    expect.objectContaining({
      lifecycle: 'CLOSED',
      anomaly: 'stalled',
      sort: 'name',
      q: 'DEMO',
      managerId: 'none',
    }),
  )
  expect(screen.getByText('目前只看：沒有專案經理負責的專案')).toBeVisible()
  fireEvent.change(screen.getByLabelText('搜尋專案', { exact: true }), {
    target: { value: '新條件' },
  })
  expect(screen.getByLabelText('網址')).toHaveTextContent(
    'q=%E6%96%B0%E6%A2%9D%E4%BB%B6',
  )
})
it('R62：封存不顯示概況數字，全部狀態標明排除封存', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'ARCHIVED' },
  })
  expect(await screen.findByText('已封存的專案不列入統計')).toBeVisible()
  expect(
    within(screen.getByLabelText('概況')).queryByRole('definition'),
  ).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'all' },
  })
  expect(await screen.findByText('概況不含已封存')).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /逾期計畫/ })).toBeVisible(),
  )
})

it('R6：第二頁操作後重新載入已讀頁數，保留該專案列', async () => {
  const second = { ...project, project_id: 'demo-2', name: 'DEMO 第二頁工程' }
  api.listConsole.mockImplementation(async (options) => ({
    summary,
    filtered_project_count: 2,
    items: options.cursor ? [second] : [project],
    next_cursor: options.cursor ? null : 'page-2',
  }))
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  await screen.findByRole('link', { name: second.name })
  fireEvent.click(screen.getAllByRole('button', { name: '指定專案經理' })[1])
  fireEvent.click(screen.getByRole('button', { name: '模擬封存' }))
  expect(await screen.findByText(/DEMO 第二頁工程.*已封存/)).toBeVisible()
  await waitFor(() =>
    expect(
      api.listConsole.mock.calls.filter(([o]) => o.cursor === 'page-2'),
    ).toHaveLength(2),
  )
  expect(await screen.findByRole('link', { name: second.name })).toBeVisible()
})

it('R8：未知網址值回預設', async () => {
  setup('?view=unknown&lifecycle=bad&sort=bad&anomaly=bad&manager=bad')
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenCalledWith(
    expect.objectContaining({
      view: 'projects',
      lifecycle: 'current',
      anomaly: '',
      sort: 'anomalies',
      managerId: undefined,
    }),
  )
})

it('R8：實際32碼經理識別字在網址與重新進入後仍保留', async () => {
  const managerId = '0123456789abcdef0123456789abcdef'
  api.listConsole.mockImplementation(async (options) => ({
    summary,
    filtered_project_count: 1,
    items:
      options.view === 'managers'
        ? [
            {
              manager_id: managerId,
              name: 'DEMO 真實經理',
              project_count: 1,
              completed_count: 2,
              completion_denominator_count: 4,
              completion_rate: 0.5,
              overdue_count: 2,
              stalled_count: 1,
              undispatched_count: 3,
            },
          ]
        : [project],
    next_cursor: null,
  }))
  const rendered = setup('?view=managers')
  await screen.findByText('DEMO 真實經理')
  fireEvent.click(screen.getByRole('button', { name: '查看負責專案' }))
  await screen.findByRole('link', { name: project.name })
  await waitFor(() =>
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ managerId }),
    ),
  )
  expect(screen.getByText('目前只看：DEMO 真實經理負責的專案')).toBeVisible()
  const search = screen.getByLabelText('網址').textContent ?? ''
  rendered.unmount()
  setup(search)
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenLastCalledWith(
    expect.objectContaining({ managerId }),
  )
  expect(screen.getByText('目前只看：DEMO 真實經理負責的專案')).toBeVisible()
})
