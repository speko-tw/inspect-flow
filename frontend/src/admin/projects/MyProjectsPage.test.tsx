import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import {
  createProject,
  listCompanyRoles,
  searchManagerCandidates,
  listMyProjects,
  type MyProject,
  type Project,
} from './api'
import MyProjectsPage from './MyProjectsPage'
import ProjectCreatePage from './ProjectCreatePage'

vi.mock('./api', () => ({
  createProject: vi.fn(),
  DEFAULT_COMPANY_ROLE: 'contractor',
  hasDuplicateCodeWarning: vi.fn(() => false),
  listCompanyRoles: vi.fn(),
  searchManagerCandidates: vi.fn(),
  listMyProjects: vi.fn(),
  personLabel: (person: { username: string }) => person.username,
}))

const PROJECT: MyProject = {
  id: 'project-1',
  project_code: 'DEMO-001',
  name: '示範工程甲',
  client_name: '示範業主',
  site_location: '示範地點',
  planned_start_date: null,
  planned_completion_date: null,
  role_id: 'inspector',
  role_name: '專案查核人員',
  has_office_access: true,
  can_apply_templates: true,
}

const CREATED_PROJECT: Project = {
  id: 'project-2',
  project_code: 'DEMO-002',
  name: '新建工程',
  client_name: '示範業主',
  site_location: '新建工地',
  company_role: 'contractor',
  planned_start_date: null,
  planned_completion_date: null,
  warnings: [],
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}</output>
}

function renderCreateFlow(canCreateProject: boolean) {
  const user = currentUserFixture({
    can_create_project: canCreateProject,
    has_project_access: true,
  })
  return render(
    <DataMemoryRouter initialEntries={['/projects']}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <Routes>
          <Route
            element={<MyProjectsPage canCreateProject={canCreateProject} />}
            path="/projects"
          />
          <Route element={<ProjectCreatePage />} path="/projects/new" />
        </Routes>
        <LocationProbe />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

beforeEach(() => {
  vi.mocked(listMyProjects).mockReset()
  vi.mocked(listCompanyRoles).mockResolvedValue([])
  vi.mocked(searchManagerCandidates).mockResolvedValue({
    items: [
      {
        id: 'user-1',
        username: 'demo',
        name_zh: '示範使用者',
        company_name: null,
      },
    ],
    hasMore: false,
  })
  vi.mocked(createProject).mockReset()
})

describe('我的專案頁', () => {
  it('包含唯讀專案並以中性文字說明清單', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([PROJECT])
    render(
      <MemoryRouter>
        <MyProjectsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('你參與的專案會列在這裡。')).toBeVisible()
    expect(screen.queryByText(/有內業權限的專案/)).not.toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: '示範工程甲' }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '套用範本' })).toHaveAttribute(
      'href',
      '/projects/project-1/checklists/library',
    )
    // #1195：套用範本與開啟專案並排，同為次要（外框）按鈕，不是文字連結。
    for (const name of ['套用範本', '開啟專案']) {
      const link = screen.getByRole('link', { name })
      expect(link).toHaveClass('btn', 'btn-secondary')
      expect(link).not.toHaveClass('btn-text')
    }
  })

  it('沒有套用能力時不顯示範本入口', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([
      { ...PROJECT, can_apply_templates: false },
    ])
    render(
      <MemoryRouter>
        <MyProjectsPage />
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: '示範工程甲' })
    expect(screen.queryByRole('link', { name: '套用範本' })).toBeNull()
  })

  it('可開設專案但尚未加入者看得到新增入口與下一步說明', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    render(
      <MemoryRouter>
        <MyProjectsPage canCreateProject />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText('你還沒有參與的專案，可新增專案。'),
    ).toBeVisible()
    const createLink = screen.getByRole('link', { name: '新增專案' })
    expect(createLink).toHaveAttribute('href', '/projects/new')
    expect(createLink).toHaveClass('btn', 'btn-primary')
  })

  it('沒有專案或開案權限者看到空清單說明且沒有新增入口', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    render(
      <MemoryRouter>
        <MyProjectsPage />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(
        '目前沒有可查閱的專案。請聯絡系統管理員，將你加入專案。',
      ),
    ).toBeVisible()
    expect(screen.queryByRole('link', { name: '新增專案' })).toBeNull()
  })

  it('系統管理員沒有 membership 時保留我的專案空狀態並可前往全部專案', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    render(
      <MemoryRouter>
        <MyProjectsPage isSystemAdmin />
      </MemoryRouter>,
    )

    expect(
      await screen.findByRole('link', { name: '前往全部專案' }),
    ).toHaveAttribute('href', '/overview')
    expect(screen.getByText(/目前沒有可查閱的專案/)).toBeVisible()
    expect(
      screen.queryByRole('link', { name: '專案管理' }),
    ).not.toBeInTheDocument()
  })

  it('非 Admin 的建立表單不顯示 Admin 專用建立者人選', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    renderCreateFlow(true)
    fireEvent.click(await screen.findByRole('link', { name: '新增專案' }))

    expect(
      await screen.findByRole('heading', { name: '新增專案' }),
    ).toBeVisible()
    expect(screen.queryByLabelText(/建立者角色人選/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(await screen.findByTestId('location')).toHaveTextContent(
      /^\/projects$/,
    )
  })

  it('非 Admin 建立成功後導向新專案首頁', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    vi.mocked(listCompanyRoles).mockResolvedValue([
      {
        value: 'contractor',
        label: '承攬施工方',
        inspection_level: 'self_inspection',
      },
    ])
    vi.mocked(createProject).mockResolvedValue(CREATED_PROJECT)
    renderCreateFlow(true)
    fireEvent.click(await screen.findByRole('link', { name: '新增專案' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '新增專案' })).toBeEnabled(),
    )

    fireEvent.change(screen.getByLabelText(/專案代號/), {
      target: { value: 'DEMO-002' },
    })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '新建工程' },
    })
    fireEvent.change(screen.getByLabelText(/業主／委託單位/), {
      target: { value: '示範業主' },
    })
    fireEvent.change(screen.getByLabelText(/整體工程地點/), {
      target: { value: '新建工地' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/projects/project-2',
      ),
    )
    expect(createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        project_code: 'DEMO-002',
        company_role: 'contractor',
      }),
    )
    expect(vi.mocked(createProject).mock.calls[0][0]).not.toHaveProperty(
      'creator_role_user_id',
    )
  })

  it('保存中的新增表單停用取消並在完成後導向專案首頁', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    vi.mocked(listCompanyRoles).mockResolvedValue([
      {
        value: 'contractor',
        label: '承攬施工方',
        inspection_level: 'self_inspection',
      },
    ])
    let finishCreate!: (project: Project) => void
    vi.mocked(createProject).mockReturnValue(
      new Promise((resolve) => {
        finishCreate = resolve
      }),
    )
    renderCreateFlow(true)
    fireEvent.click(await screen.findByRole('link', { name: '新增專案' }))
    await screen.findByRole('heading', { name: '新增專案' })
    fireEvent.change(screen.getByLabelText(/專案代號/), {
      target: { value: 'DEMO-002' },
    })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '新建工程' },
    })
    fireEvent.change(screen.getByLabelText(/業主／委託單位/), {
      target: { value: '示範業主' },
    })
    fireEvent.change(screen.getByLabelText(/整體工程地點/), {
      target: { value: '新建工地' },
    })
    fireEvent.click(screen.getByRole('button', { name: '新增專案' }))
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()

    finishCreate(CREATED_PROJECT)

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/projects/project-2',
      ),
    )
  })

  it('捨棄新增草稿後重新開啟會清空欄位', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([])
    vi.mocked(listCompanyRoles).mockResolvedValue([
      {
        value: 'contractor',
        label: '承攬施工方',
        inspection_level: 'self_inspection',
      },
    ])
    renderCreateFlow(true)
    fireEvent.click(await screen.findByRole('link', { name: '新增專案' }))
    await screen.findByRole('heading', { name: '新增專案' })
    fireEvent.change(screen.getByLabelText(/專案代號/), {
      target: { value: 'DEMO-002' },
    })
    fireEvent.change(screen.getByLabelText(/工程名稱/), {
      target: { value: '新建工程' },
    })
    fireEvent.change(screen.getByLabelText(/業主／委託單位/), {
      target: { value: '示範業主' },
    })
    fireEvent.change(screen.getByLabelText(/整體工程地點/), {
      target: { value: '新建工地' },
    })
    fireEvent.change(screen.getByLabelText(/專案代號/), {
      target: { value: '待捨棄' },
    })
    fireEvent.click(await screen.findByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    fireEvent.click(await screen.findByRole('link', { name: '新增專案' }))
    expect(await screen.findByLabelText(/專案代號/)).toHaveValue('')
  })

  it('只顯示有日期的預定日期列', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([
      {
        ...PROJECT,
        planned_start_date: '2026-02-01',
        planned_completion_date: null,
      },
      {
        ...PROJECT,
        id: 'project-2',
        name: '含完工日的示範專案',
        planned_start_date: null,
        planned_completion_date: '2027-03-31',
      },
    ])
    renderCreateFlow(false)

    const startCard = (
      await screen.findByRole('heading', { name: '示範工程甲' })
    ).closest('tr')
    expect(startCard).not.toBeNull()
    expect(within(startCard!).getByText('預定開工：2026/2/1')).toBeVisible()
    expect(
      within(startCard!).queryByText('預定完工：—'),
    ).not.toBeInTheDocument()

    const completionCard = screen
      .getByRole('heading', { name: '含完工日的示範專案' })
      .closest('tr')
    expect(completionCard).not.toBeNull()
    expect(
      within(completionCard!).getByText('預定完工：2027/3/31'),
    ).toBeVisible()
    expect(
      within(completionCard!).queryByText('預定開工：—'),
    ).not.toBeInTheDocument()
  })

  it('列出唯讀專案，但不提供範本套用入口', async () => {
    vi.mocked(listMyProjects).mockResolvedValue([
      { ...PROJECT, has_office_access: false, can_apply_templates: true },
    ])
    renderCreateFlow(false)

    expect(
      await screen.findByRole('heading', { name: '示範工程甲' }),
    ).toBeVisible()
    const open = screen.getByRole('link', { name: '開啟專案' })
    expect(open).toHaveAttribute('href', '/projects/project-1')
    // 卡片內的開啟用外框強調，實心主要按鈕留給頁級的新增專案。
    expect(open).toHaveClass('btn')
    expect(open).not.toHaveClass('btn-primary')
    expect(screen.queryByRole('link', { name: '套用範本' })).toBeNull()
    fireEvent.click(open)
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/projects/project-1',
    )
  })
})

it('我的專案初載錯誤不搶焦點，主動重試同文失敗才聚焦', async () => {
  vi.mocked(listMyProjects).mockRejectedValue(new Error('DEMO offline'))
  render(
    <MemoryRouter>
      <MyProjectsPage />
    </MemoryRouter>,
  )
  expect(await screen.findByRole('alert')).not.toHaveFocus()
  for (let attempt = 0; attempt < 2; attempt += 1) {
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
  }
})

it('新增專案選項初載失敗不搶焦點，重試後錯誤聚焦', async () => {
  vi.mocked(listMyProjects).mockResolvedValue([])
  vi.mocked(listCompanyRoles).mockRejectedValue(new Error('DEMO offline'))
  renderCreateFlow(true)
  fireEvent.click(await screen.findByRole('link', { name: '新增專案' }))
  expect(await screen.findByRole('alert')).not.toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: '重新載入選項' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
})

it('封存專案預設收合，展開仍能查看，沒有套用範本入口', async () => {
  vi.mocked(listMyProjects).mockResolvedValue([
    { ...PROJECT, lifecycle_state: 'ARCHIVED', name: '封存示範工程' },
  ])
  render(
    <MemoryRouter>
      <MyProjectsPage />
    </MemoryRouter>,
  )
  const toggle = await screen.findByRole('checkbox', {
    name: '顯示已封存專案（1）',
  })
  expect(screen.queryByText('封存示範工程')).not.toBeInTheDocument()
  expect(toggle).not.toBeChecked()
  expect(toggle.closest('label')).not.toHaveClass('is-selected')
  fireEvent.click(toggle)
  expect(toggle).toBeChecked()
  expect(toggle.closest('label')).toHaveClass('is-selected')
  expect(screen.getByText('封存示範工程')).toBeVisible()
  expect(screen.getByText('已封存')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: '套用範本' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '開啟專案' })).toBeVisible()
})
