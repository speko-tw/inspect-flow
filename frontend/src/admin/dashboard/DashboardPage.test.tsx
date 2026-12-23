import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { currentUserFixture } from '../../testing/contractFixtures'
import { ProjectProgressDashboard as DashboardPage } from './DashboardPage'

const navigateMock = vi.hoisted(() => vi.fn())

vi.mock('react-router', async (importOriginal) => {
  const router = await importOriginal<typeof import('react-router')>()
  return { ...router, useNavigate: () => navigateMock }
})

const api = vi.hoisted(() => ({
  listOverduePlans: vi.fn().mockResolvedValue({
    as_of_date: '2026-11-30',
    overdue_count: 0,
    undated_count: 0,
    items: [],
    next_cursor: null,
  }),
  getDashboardSummary: vi.fn(),
  hasGlobalDashboardAccess: vi.fn(
    (user: {
      is_admin: boolean
      management_rights?: { all_projects?: boolean }
    }) => user.is_admin || user.management_rights?.all_projects === true,
  ),
  listAllDashboardProjects: vi.fn(),
  listDashboardEngineers: vi.fn(),
  listDashboardProjects: vi.fn(),
}))

vi.mock('./api', () => api)

const projectOne = {
  project_id: 'project-1',
  name: '東區工程',
  pending_count: 2,
  in_progress_count: 1,
  completed_count: 3,
  completion_denominator_count: 6,
  completion_rate: 0.5,
}

const projectTwo = {
  ...projectOne,
  project_id: 'project-2',
  name: '西側工程',
}

const summary = {
  pending_count: 7,
  in_progress_count: 4,
  completed_count: 9,
  completion_rate: 0.45,
}

const engineer = {
  user_id: 'user-1',
  username: 'engineer-1',
  name_zh: '陳工程師',
  assigned_pending_count: 2,
  assigned_in_progress_count: 3,
  started_in_progress_count: 4,
  completed_by_count: 5,
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function setup(global = true, isAdmin = false) {
  api.listAllDashboardProjects.mockResolvedValue([projectOne, projectTwo])
  api.getDashboardSummary.mockResolvedValue(summary)
  api.listDashboardProjects.mockResolvedValue({
    items: [projectOne],
    next_cursor: 'next-project',
  })
  api.listDashboardEngineers.mockResolvedValue({
    items: [engineer],
    next_cursor: 'next-engineer',
  })
  const user = currentUserFixture({
    has_office_access: true,
    is_admin: isAdmin,
    management_rights: {
      people: false,
      all_projects: global,
      templates: false,
    },
  })
  render(
    <MemoryRouter>
      <DashboardPage user={user} />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  api.hasGlobalDashboardAccess.mockImplementation(
    (user: {
      is_admin: boolean
      management_rights?: { all_projects?: boolean }
    }) => user.is_admin || user.management_rights?.all_projects === true,
  )
})
afterEach(() => vi.useRealTimers())

describe('Dashboard 頁面', () => {
  it('可從全部專案前往專案管理清單', () => {
    setup(true, true)

    expect(screen.getByRole('link', { name: '專案管理' })).toHaveAttribute(
      'href',
      '/projects/manage',
    )
  })

  it('專案管理鈕、說明與 h1 同一標題區，順序為 h1、說明、按鈕', () => {
    setup(true, true)

    const heading = screen.getByRole('heading', { level: 1 })
    const link = screen.getByRole('link', { name: '專案管理' })
    const description = screen.getByText(
      '顯示你有權限查看的專案進度與工程師工作量。',
    )
    // 手機版直接沿用 DOM 順序（不靠 CSS order），桌面由 grid 區域排版。
    expect(heading.parentElement).toBe(link.parentElement)
    expect(heading.parentElement).toBe(description.parentElement)
    expect(
      heading.compareDocumentPosition(description) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      description.compareDocumentPosition(link) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('全專案進度主管可從專案清單開啟任務清單', async () => {
    // 固定搜尋 debounce 的時間，避免完整套件併行時等待實際排程。
    vi.useFakeTimers()
    setup()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180)
    })
    fireEvent.click(screen.getByRole('button', { name: '東區工程' }))

    expect(navigateMock).toHaveBeenCalledWith(
      '/overview/projects/project-1/tasks',
    )
  })

  it('顯示 API 摘要並切換至單一專案範圍', async () => {
    setup()

    await act(async () => {
      await api.listAllDashboardProjects.mock.results[0]?.value
    })
    await act(async () => {
      await api.getDashboardSummary.mock.results[0]?.value
    })

    expect(await screen.findByText('45%')).toBeInTheDocument()
    expect(api.getDashboardSummary).toHaveBeenCalledWith(undefined)

    expect(
      screen.getByRole('heading', { name: '全部專案' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('管理後台')).not.toBeInTheDocument()
    expect(
      screen.getByText('只顯示進度，不含照片與查核結果。'),
    ).toBeInTheDocument()
    expect(await screen.findByLabelText('派出總數：6')).toHaveTextContent('6')
    expect(
      screen.getByText('顯示你有權限查看的專案進度與工程師工作量。'),
    ).toBeInTheDocument()
    // 全域範圍的同義反覆提示已移除；數字欄表頭與數字同為靠右。
    expect(screen.queryByText('範圍依你擁有的權限決定。')).toBeNull()
    expect(screen.getByRole('columnheader', { name: '派出總數' })).toHaveClass(
      'data-table-number',
    )
    expect(screen.getByRole('columnheader', { name: '專案' })).not.toHaveClass(
      'data-table-number',
    )
    expect(
      screen.getAllByRole('columnheader').map((node) => node.textContent),
    ).toEqual(['專案', '待開始', '進行中', '已完成', '派出總數', '完成率'])
    expect(
      within(screen.getByLabelText('進度摘要')).queryByText(
        '狀態為完成的任務',
      ),
    ).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('查看範圍'), {
      target: { value: 'project-1' },
    })

    await waitFor(() =>
      expect(api.getDashboardSummary).toHaveBeenLastCalledWith('project-1'),
    )
    expect(
      screen.getByRole('button', { name: '東區工程' }),
    ).toBeInTheDocument()
  })

  it('以 API 搜尋專案並載入下一頁', async () => {
    setup()
    await screen.findByText('東區工程')
    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: '西側' },
    })

    await waitFor(() =>
      expect(api.listDashboardProjects).toHaveBeenLastCalledWith({
        q: '西側',
        limit: 10,
      }),
    )

    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: '' },
    })
    const more = await screen.findByRole('button', {
      name: '載入更多專案',
    })
    fireEvent.click(more)
    await waitFor(() =>
      expect(api.listDashboardProjects).toHaveBeenLastCalledWith({
        q: '',
        cursor: 'next-project',
        limit: 10,
      }),
    )
  })

  it('搜尋改變後忽略較晚回來的舊專案分頁', async () => {
    setup()
    await screen.findByRole('button', { name: '東區工程' })
    const stalePage = deferred<{
      items: (typeof projectOne)[]
      next_cursor: string | null
    }>()
    api.listDashboardProjects
      .mockImplementationOnce(() => stalePage.promise)
      .mockResolvedValueOnce({ items: [projectTwo], next_cursor: null })

    fireEvent.click(
      await screen.findByRole('button', { name: '載入更多專案' }),
    )
    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: '西側' },
    })
    expect(
      await screen.findByRole('button', { name: '西側工程' }),
    ).toBeInTheDocument()

    await act(async () => {
      stalePage.resolve({ items: [projectOne], next_cursor: null })
    })
    expect(
      screen.queryByRole('button', { name: '東區工程' }),
    ).not.toBeInTheDocument()
  })

  it('專案搜尋在 debounce 期間隱藏舊列與舊分頁', async () => {
    setup()
    await screen.findByRole('button', { name: '載入更多專案' })
    vi.useFakeTimers()

    fireEvent.change(screen.getByLabelText('搜尋專案'), {
      target: { value: '西側' },
    })

    expect(
      screen.queryByRole('button', { name: '東區工程' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '載入更多專案' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('正在載入專案進度')
  })

  it('非全域範圍仍顯示只列出有權限專案的提示', async () => {
    setup(false)
    await screen.findByText('45%')

    expect(
      screen.getByText('只會列出你具備進度查看權限的專案。'),
    ).toBeInTheDocument()
  })

  it('保留四種工程師歸屬且以目前專案查詢', async () => {
    setup(false)
    await screen.findByText('45%')
    expect(api.getDashboardSummary).toHaveBeenCalledWith('project-1')
    fireEvent.click(screen.getByRole('button', { name: '工程師工作量' }))
    expect(
      screen.getByRole('heading', { level: 1, name: '工程師工作量' }),
    ).toBeInTheDocument()

    expect(
      await screen.findByText('陳工程師（engineer-1）'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: '待開始' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: '進行中' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: '實際進行' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: '累計完成' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '待開始：2' })).toHaveAttribute(
      'data-label',
      '待開始',
    )
    expect(screen.getByRole('cell', { name: '實際進行：4' })).toHaveAttribute(
      'data-label',
      '實際進行',
    )
    expect(screen.getByRole('cell', { name: '累計完成：5' })).toHaveAttribute(
      'data-label',
      '累計完成',
    )
    const workloadGuidance = screen.getByText(
      '前兩欄依建議指派人計，第三欄依實際開始的人計，最後一欄是實際完成的累計件數；同一件任務可能重複計入，不能加總。',
    )
    expect(workloadGuidance).toHaveTextContent(
      '前兩欄依建議指派人計，第三欄依實際開始的人計，最後一欄是實際完成的累計件數；同一件任務可能重複計入，不能加總。',
    )
    const workloadTable = screen.getByRole('table', {
      name: '工程師工作量清單',
    })
    // 說明句同時是表格的描述，輔助科技進表格時會一併讀出。
    expect(workloadTable).toHaveAccessibleDescription(
      workloadGuidance.textContent ?? '',
    )
    expect(
      workloadTable.compareDocumentPosition(workloadGuidance) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(api.listDashboardEngineers).toHaveBeenCalledWith({
      projectId: 'project-1',
      q: '',
      limit: 10,
    })

    fireEvent.change(screen.getByLabelText('搜尋工程師'), {
      target: { value: '陳' },
    })
    await waitFor(() =>
      expect(api.listDashboardEngineers).toHaveBeenLastCalledWith({
        projectId: 'project-1',
        q: '陳',
        limit: 10,
      }),
    )
  })

  it('專案切換後忽略較晚回來的舊工程師分頁', async () => {
    setup(false)
    fireEvent.click(screen.getByRole('button', { name: '工程師工作量' }))
    await screen.findByText('陳工程師（engineer-1）')
    const stalePage = deferred<{
      items: (typeof engineer)[]
      next_cursor: string | null
    }>()
    const projectTwoEngineer = {
      ...engineer,
      user_id: 'user-2',
      username: 'engineer-2',
      name_zh: '西側工程師',
    }
    api.listDashboardEngineers
      .mockImplementationOnce(() => stalePage.promise)
      .mockResolvedValueOnce({
        items: [projectTwoEngineer],
        next_cursor: null,
      })

    fireEvent.click(
      await screen.findByRole('button', { name: '載入更多工程師' }),
    )
    fireEvent.change(screen.getByLabelText('查看範圍'), {
      target: { value: 'project-2' },
    })
    expect(
      await screen.findByText('西側工程師（engineer-2）'),
    ).toBeInTheDocument()

    await act(async () => {
      stalePage.resolve({
        items: [
          {
            ...engineer,
            user_id: 'stale-user',
            username: 'stale-engineer',
            name_zh: '舊專案工程師',
          },
        ],
        next_cursor: null,
      })
    })
    expect(
      screen.queryByText('舊專案工程師（stale-engineer）'),
    ).not.toBeInTheDocument()
  })

  it('工程師搜尋與範圍切換在 debounce 期間隱藏舊列與分頁', async () => {
    setup(false)
    fireEvent.click(screen.getByRole('button', { name: '工程師工作量' }))
    await screen.findByRole('button', { name: '載入更多工程師' })
    vi.useFakeTimers()

    fireEvent.change(screen.getByLabelText('搜尋工程師'), {
      target: { value: '新名字' },
    })

    expect(
      screen.queryByText('陳工程師（engineer-1）'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '載入更多工程師' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      '正在載入工程師工作量',
    )

    fireEvent.change(screen.getByLabelText('查看範圍'), {
      target: { value: 'project-2' },
    })
    expect(
      screen.queryByText('陳工程師（engineer-1）'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '載入更多工程師' }),
    ).not.toBeInTheDocument()
  })

  it('以空狀態呈現無資料範圍', async () => {
    api.listAllDashboardProjects.mockResolvedValue([])
    api.getDashboardSummary.mockResolvedValue(summary)
    api.listDashboardProjects.mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    render(
      <MemoryRouter>
        <DashboardPage
          user={currentUserFixture({
            is_admin: false,
            management_rights: {
              people: false,
              all_projects: true,
              templates: false,
            },
          })}
        />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText('目前沒有可查看的專案進度。'),
    ).toBeInTheDocument()
  })

  it('錯誤後可重新載入摘要與清單', async () => {
    api.listAllDashboardProjects.mockResolvedValue([projectOne])
    api.getDashboardSummary
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(summary)
    api.listDashboardProjects.mockRejectedValueOnce(new Error('network'))
    render(
      <MemoryRouter>
        <DashboardPage
          user={currentUserFixture({
            is_admin: false,
            management_rights: {
              people: false,
              all_projects: true,
              templates: false,
            },
          })}
        />
      </MemoryRouter>,
    )

    const retry = await screen.findAllByRole('button', { name: '重新載入' })
    fireEvent.click(retry[0])

    await waitFor(() =>
      expect(api.getDashboardSummary).toHaveBeenCalledTimes(2),
    )
    expect(await screen.findByText('45%')).toBeInTheDocument()
  })
})

it('逾期區塊依全域與專案範圍掛載，切換會清除舊明細', async () => {
  setup()
  await screen.findByRole('region', { name: '查核逾期' })
  await waitFor(() =>
    expect(api.listOverduePlans).toHaveBeenCalledWith(undefined),
  )
  fireEvent.click(await screen.findByText('展開逾期明細'))
  expect(document.querySelector('.dashboard-overdue details')).toHaveAttribute(
    'open',
  )
  fireEvent.change(screen.getByLabelText('查看範圍'), {
    target: { value: 'project-1' },
  })
  await waitFor(() =>
    expect(api.listOverduePlans).toHaveBeenLastCalledWith('project-1'),
  )
  expect(
    document.querySelector('.dashboard-overdue details'),
  ).not.toHaveAttribute('open')
  fireEvent.change(screen.getByLabelText('查看範圍'), {
    target: { value: '' },
  })
  await waitFor(() =>
    expect(api.listOverduePlans).toHaveBeenLastCalledWith(undefined),
  )
})

it('專案檢視者將 projectId 傳給逾期區塊', async () => {
  setup(false)
  await screen.findByRole('region', { name: '查核逾期' })
  await waitFor(() =>
    expect(api.listOverduePlans).toHaveBeenCalledWith('project-1'),
  )
  expect(api.listOverduePlans).not.toHaveBeenCalledWith(undefined)
})

it('無專案範圍不掛載逾期區塊也不發送全域查詢', async () => {
  api.listDashboardProjects.mockResolvedValue({ items: [], next_cursor: null })
  api.listAllDashboardProjects.mockResolvedValue([])
  render(
    <MemoryRouter>
      <DashboardPage
        user={currentUserFixture({
          is_admin: false,
          has_office_access: true,
        })}
      />
    </MemoryRouter>,
  )
  await act(async () => {
    await api.listAllDashboardProjects.mock.results[0]?.value
  })
  expect(api.listAllDashboardProjects).toHaveBeenCalledOnce()
  expect(screen.getByRole('heading', { name: '全部專案' })).toBeVisible()
  expect(screen.queryByRole('region', { name: '查核逾期' })).toBeNull()
  expect(api.listOverduePlans).not.toHaveBeenCalled()
})

it('B4a 分段篩選使用 pressed 與勾選線索，鍵盤可切換工作量', async () => {
  setup()
  const filter = screen.getByRole('group', { name: '全部專案查看範圍' })
  const projects = within(filter).getByRole('button', { name: '專案進度' })
  expect(projects).toHaveAttribute('aria-pressed', 'true')
  expect(projects).toHaveTextContent('✓')
  fireEvent.keyDown(projects, { key: 'ArrowRight' })
  expect(
    within(filter).getByRole('button', { name: '工程師工作量' }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(
    await screen.findByRole('table', { name: '工程師工作量清單' }),
  ).toHaveAccessibleDescription(ENGINEER_DESCRIPTION)
})
const ENGINEER_DESCRIPTION =
  '前兩欄依建議指派人計，第三欄依實際開始的人計，最後一欄是實際完成的累計件數；同一件任務可能重複計入，不能加總。'
