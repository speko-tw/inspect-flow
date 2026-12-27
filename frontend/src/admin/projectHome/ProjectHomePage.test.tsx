import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Link, Route, Routes } from 'react-router'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import type { Project } from '../projects/api'
import { ManagementApiError } from '../api'
import ProjectHomePage from './ProjectHomePage'
import sheetSummary from '../../sheets/fixtures/summary.get.response.json'
import ProjectSectionPage from './ProjectSectionPage'
import { WorkflowSummaryProvider } from './WorkflowSummaryProvider'
import type { WorkflowSummary } from './api'

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  getWorkflowSummary: vi.fn(),
  listCompanyRoles: vi.fn(),
}))

vi.mock('../projects/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projects/api')>()),
  getProject: mocks.getProject,
  listCompanyRoles: mocks.listCompanyRoles,
}))

vi.mock('./api', () => ({
  getWorkflowSummary: mocks.getWorkflowSummary,
}))

const project: Project = {
  id: 'project-1',
  project_code: 'DEMO-001',
  name: '示範工程',
  client_name: '示範業主',
  site_location: '示範工地',
  company_role: 'contractor',
  planned_start_date: null,
  planned_completion_date: null,
  warnings: [],
}
const otherProjectLabel = '測試導覽至另一專案'
const projectHomeLabel = '測試返回專案首頁'

function summary(overrides: Partial<WorkflowSummary> = {}): WorkflowSummary {
  return {
    project: {
      id: 'project-1',
      project_code: 'DEMO-001',
      name: '示範工程',
      company_role: 'contractor',
    },
    cards: sheetSummary.cards,
    matrix: { ...sheetSummary.matrix, types: ['INTAKE', 'BUILD', 'TEST'] },
    reports: sheetSummary.reports,
    onboarding: sheetSummary.onboarding,
    can_view_intake_quantities: false,
    member_count: 2,
    inspection_item_count: 3,
    zone_count: 1,

    task_counts: {
      DRAFT: 4,
      PENDING: 2,
      IN_PROGRESS: 1,
      COMPLETED: 5,
      CANCELLED: 0,
    },
    pending_reinspection_task_count: 1,

    task_counts_visible: true,
    can_apply_templates: false,

    viewer_permission_codes: [
      'project_member.manage',
      'project_inspection_item.edit',
      'project_zone.read',
      'inspection_task.read',
      'inspection_task.create',
      'inspection_task.read',
      'inspection_task.create',
      'inspection_task.dispatch',
    ],
    ...overrides,
  }
}

function renderAt(
  path = '/projects/project-1',
  access: {
    has_office_access: boolean
    has_field_access: boolean
    has_project_access?: boolean
    can_manage_project_planning_or_members?: boolean
  } = {
    has_office_access: false,
    has_field_access: true,
  },
) {
  return render(
    <DataMemoryRouter initialEntries={[path]}>
      <CurrentUserProvider
        value={{ user: currentUserFixture(access), clear: vi.fn() }}
      >
        <WorkflowSummaryProvider>
          <main>
            <Link aria-label={otherProjectLabel} to="/projects/project-2">
              切換專案
            </Link>
            <Link
              aria-label="測試導覽至查驗單區段"
              to="/projects/project-1/sheets"
            >
              開啟查驗單區段
            </Link>
            <Link
              aria-label="測試導覽至報告區段"
              to="/projects/project-1/reports"
            >
              開啟報告區段
            </Link>
            <Link
              aria-label="測試導覽至成員區段"
              to="/projects/project-1/members"
            >
              開啟成員區段
            </Link>
            <Link aria-label="測試離開專案" to="/projects">
              離開專案
            </Link>
            <Link aria-label={projectHomeLabel} to="/projects/project-1">
              返回專案首頁
            </Link>
            <Routes>
              <Route
                element={<ProjectHomePage />}
                path="/projects/:projectId"
              />
              <Route
                element={<ProjectSectionPage section="members" />}
                path="/projects/:projectId/members"
              />
              <Route
                element={<ProjectSectionPage section="checklists" />}
                path="/projects/:projectId/checklists"
              />
              <Route
                element={<ProjectSectionPage section="zones" />}
                path="/projects/:projectId/zones"
              />
              <Route
                element={<ProjectSectionPage section="sheets" />}
                path="/projects/:projectId/sheets"
              />
              <Route
                element={<ProjectSectionPage section="reports" />}
                path="/projects/:projectId/reports"
              />
              <Route
                element={
                  <ProjectSectionPage section="checklists">
                    <p>查核項目細節</p>
                  </ProjectSectionPage>
                }
                path="/projects/:projectId/checklists/:itemId"
              />
              <Route element={<p>Field 工作台</p>} path="/sheets" />
              <Route element={<p>我的專案清單</p>} path="/projects" />
            </Routes>
          </main>
        </WorkflowSummaryProvider>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listCompanyRoles.mockResolvedValue([
    {
      value: 'contractor',
      label: '承攬施工方',
      inspection_level: 'self_inspection',
    },
    { value: 'supervisor', label: '監造方', inspection_level: 'spot_check' },
  ])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('project home', () => {
  // ADM-AC40：首頁顯示本公司角色標籤，資料取自流程摘要，不另呼叫專案詳情。
  it.each([
    ['contractor', '承攬施工方'],
    ['supervisor', '監造方'],
  ])('shows the company role label for %s', async (value, label) => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({
        project: {
          id: 'project-1',
          project_code: 'DEMO-001',
          name: '示範工程',
          company_role: value,
        },
      }),
    )

    renderAt()

    fireEvent.click(await screen.findByText('專案資料與相關公司'))
    expect(await screen.findByText(label)).toBeVisible()
    expect(screen.getByText(/本公司角色：/)).toBeVisible()
    expect(
      screen.getByText('這是專案設定的本公司角色，與成員所屬公司無關。'),
    ).toBeVisible()
    expect(mocks.getProject).not.toHaveBeenCalled()
  })

  it('leaves the role blank while the label list is loading', async () => {
    let resolveRoles: (roles: unknown[]) => void = () => {}
    mocks.listCompanyRoles.mockReturnValue(
      new Promise((resolve) => {
        resolveRoles = resolve
      }),
    )
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    fireEvent.click(await screen.findByText('專案資料與相關公司'))
    expect(await screen.findByText(/本公司角色：/)).toBeVisible()
    // 登記表還沒回來：不顯示英文值，也沒有中文標籤。
    expect(screen.queryByText('contractor')).toBeNull()
    expect(screen.queryByText('承攬施工方')).toBeNull()

    resolveRoles([
      {
        value: 'contractor',
        label: '承攬施工方',
        inspection_level: 'self_inspection',
      },
    ])
    expect(await screen.findByText('承攬施工方')).toBeVisible()
    expect(screen.queryByText('contractor')).toBeNull()
  })

  it('falls back to the role value when the label list cannot load', async () => {
    mocks.listCompanyRoles.mockRejectedValue(new Error('offline'))
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    fireEvent.click(await screen.findByText('專案資料與相關公司'))
    expect(await screen.findByText('contractor')).toBeVisible()
  })

  it('reuses the home summary when navigating into a section', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    fireEvent.click(screen.getByRole('link', { name: '測試導覽至查驗單區段' }))

    expect(
      await screen.findByRole('heading', { name: '查驗單' }),
    ).toBeVisible()
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(1)
  })

  it('loads a fresh summary when navigating from one section to another', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    fireEvent.click(screen.getByRole('link', { name: '查驗單' }))
    await screen.findByRole('heading', { name: '查驗單' })
    fireEvent.click(screen.getByRole('link', { name: '成員' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '成員' })).toBeVisible(),
    )
    // 首頁 1 次、成員頁 1 次；新的查驗單清單由區段殼帶權限，不再自己取摘要。
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(2)
  })

  it('clears the summary after leaving and returning to a project route', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    fireEvent.click(screen.getByRole('link', { name: '測試離開專案' }))
    expect(await screen.findByText('我的專案清單')).toBeVisible()
    fireEvent.click(screen.getByRole('link', { name: '測試返回專案首頁' }))

    expect(
      await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' }),
    ).toBeVisible()
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(2)
  })

  it('shares a pending home summary with the first section request', async () => {
    let resolveSummary!: (value: WorkflowSummary) => void
    const pendingSummary = new Promise<WorkflowSummary>((resolve) => {
      resolveSummary = resolve
    })
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockReturnValue(pendingSummary)

    renderAt()

    await waitFor(() =>
      expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(1),
    )
    fireEvent.click(screen.getByRole('link', { name: '測試導覽至查驗單區段' }))
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(1)
    resolveSummary(summary())

    expect(
      await screen.findByRole('heading', { name: '查驗單' }),
    ).toBeVisible()
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(1)
  })

  it('does not reuse a completed summary for a later home visit', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    fireEvent.click(screen.getByRole('link', { name: '測試離開專案' }))
    expect(await screen.findByText('我的專案清單')).toBeVisible()
    fireEvent.click(screen.getByRole('link', { name: '測試返回專案首頁' }))

    expect(
      await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' }),
    ).toBeVisible()
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(2)
  })

  it('does not share a summary between different project routes', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockImplementation(async (projectId: string) =>
      summary({
        project: {
          id: projectId,
          project_code: projectId === 'project-1' ? 'DEMO-001' : 'DEMO-002',
          name: projectId === 'project-1' ? '示範工程' : '另一個工程',
          company_role: 'contractor',
        },
      }),
    )

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    fireEvent.click(screen.getByRole('link', { name: '測試導覽至另一專案' }))

    expect(
      await screen.findByRole('heading', { name: 'DEMO-002｜另一個工程' }),
    ).toBeVisible()
    expect(mocks.getWorkflowSummary).toHaveBeenNthCalledWith(1, 'project-1')
    expect(mocks.getWorkflowSummary).toHaveBeenNthCalledWith(2, 'project-2')
  })

  it('refreshes permissions after the short summary cache expires', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(0))
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    vi.setSystemTime(new Date(30_001))
    fireEvent.click(screen.getByRole('link', { name: '查驗單' }))

    expect(
      await screen.findByRole('heading', { name: '查驗單' }),
    ).toBeVisible()
    // 過期後區段殼重取 1 次；查驗單清單沿用區段殼的權限，不另取摘要。
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(2)
  })

  it('retries after a failed home summary instead of reusing the failure', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(summary())

    renderAt()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '無法連線到伺服器，請稍後再試。',
    )
    fireEvent.click(screen.getByRole('link', { name: '測試導覽至查驗單區段' }))

    expect(
      await screen.findByRole('heading', { name: '查驗單' }),
    ).toBeVisible()
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(2)
  })

  describe('專案狀態區塊（DOM-R94）', () => {
    function managed(state: 'ACTIVE' | 'CLOSED' | 'ARCHIVED') {
      return summary({
        can_manage_lifecycle: true,
        project: {
          id: 'project-1',
          project_code: 'DEMO-001',
          name: '示範工程',
          company_role: 'contractor',
          lifecycle_state: state,
        },
      })
    }

    it('結案公司設定入口使用獨立能力，不依查核唯讀權限碼', async () => {
      mocks.getWorkflowSummary.mockResolvedValue({
        ...managed('CLOSED'),
        can_update_companies: true,
        viewer_permission_codes: ['project.read'],
      })
      renderAt()
      expect(
        await screen.findByRole('link', { name: '修改相關公司' }),
      ).toHaveAttribute('href', '/projects/project-1/edit')
    })

    it('五卡、矩陣與報告卡在前，生命週期是報告下面獨立一塊', async () => {
      mocks.getWorkflowSummary.mockResolvedValue(managed('ACTIVE'))
      renderAt()
      const matrix = await screen.findByRole('heading', {
        name: '進度',
      })
      const state = screen.getByRole('heading', { name: '專案狀態' })
      expect(
        screen.getByText('工程做完後可以結案。結案前會先列出還沒做完的事。'),
      ).toBeVisible()
      const cards = screen.getByRole('list', { name: '專案進度摘要' })
      // 結案是經理會找的動作：獨立一塊，不收進「專案資料與相關公司」。
      expect(state.closest('details')).toBeNull()
      expect(
        state.compareDocumentPosition(screen.getByText('專案資料與相關公司')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        matrix.compareDocumentPosition(state) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        cards.compareDocumentPosition(matrix) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('標題與狀態徽章同一列，徽章不另起一行縮排', async () => {
      mocks.getWorkflowSummary.mockResolvedValue(managed('CLOSED'))
      renderAt()
      const heading = await screen.findByRole('heading', {
        name: 'DEMO-001｜示範工程',
      })
      const row = heading.parentElement as HTMLElement
      expect(row).toHaveClass('project-home-title-row')
      expect(within(row).getByText('已結案')).toBeVisible()
    })

    it.each(['CLOSED', 'ARCHIVED'] as const)(
      '%s 時說明條內有「恢復專案」，按下移到專案狀態區塊',
      async (state) => {
        mocks.getWorkflowSummary.mockResolvedValue(managed(state))
        renderAt()
        const notice = (await screen.findByText(/專案已(結案|封存)/))
          .parentElement as HTMLElement
        fireEvent.click(
          within(notice).getByRole('button', { name: '恢復專案' }),
        )
        expect(screen.getByRole('heading', { name: '專案狀態' })).toHaveFocus()
      },
    )

    it('沒有管理權的成員不會看到恢復專案', async () => {
      mocks.getWorkflowSummary.mockResolvedValue({
        ...managed('CLOSED'),
        can_manage_lifecycle: false,
      })
      renderAt()
      await screen.findByText(/專案已結案/)
      expect(screen.queryByRole('button', { name: '恢復專案' })).toBeNull()
    })
  })

  it.each([
    ['/projects/project-1', '概況'],
    ['/projects/project-1/members', '成員'],
    ['/projects/project-1/checklists', '檢查表'],
    ['/projects/project-1/sheets', '查驗單'],
  ])('marks only %s as the current project section', async (path, label) => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt(path)

    await screen.findByRole('heading', { name: /DEMO-001｜示範工程/ })
    const currentLinks = screen.getAllByRole('link', { current: 'page' })
    expect(currentLinks).toHaveLength(1)
    expect(currentLinks[0]).toHaveAccessibleName(label)
  })

  it('shows the report tab and page to a report-readable member', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({ viewer_permission_codes: ['inspection_result.read'] }),
    )

    renderAt('/projects/project-1/reports')

    expect(await screen.findByRole('heading', { name: '報告' })).toBeVisible()
    expect(screen.getByRole('link', { name: '報告' })).toBeVisible()
  })

  it('denies a direct report route without inspection result permission', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({ viewer_permission_codes: ['project.read'] }),
    )

    renderAt('/projects/project-1/reports')

    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: '報告' })).toBeNull()
  })

  it('keeps the item list visible without edit permission', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({
        viewer_permission_codes: ['project_zone.read', 'inspection_task.read'],
      }),
    )

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    expect(screen.getByRole('link', { name: '成員' })).toBeVisible()
    expect(screen.getByRole('link', { name: '檢查表' })).toBeVisible()
    // 內業唯讀成員以正式 task.read 進入查驗單清單。
    expect(screen.getByRole('link', { name: '查驗單' })).toHaveAttribute(
      'href',
      '/projects/project-1/sheets',
    )
  })

  it('shows progress only with task read permission', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    expect(screen.getByRole('link', { name: '查驗單' })).toHaveAttribute(
      'href',
      '/projects/project-1/sheets',
    )
  })

  it('hides the zones section without zone read or manage permission', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({
        viewer_permission_codes: ['project.read', 'inspection_task.read'],
      }),
    )

    renderAt()

    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    expect(
      screen.queryByRole('link', { name: '分區' }),
    ).not.toBeInTheDocument()
  })

  it('routes field-only permission sets to Field and skips project detail reads', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({
        viewer_permission_codes: [
          'inspection_task.inspect',
          'inspection_task.read',
        ],
      }),
    )

    renderAt()

    expect(await screen.findByText('Field 工作台')).toBeVisible()
    expect(mocks.getProject).not.toHaveBeenCalled()
  })

  it('office access alone keeps field users on task home', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({ viewer_permission_codes: ['inspection_task.inspect'] }),
    )

    renderAt('/projects/project-1', {
      has_office_access: true,
      has_field_access: true,
      has_project_access: true,
    })

    expect(await screen.findByText('Field 工作台')).toBeVisible()
  })

  it('shows the section tabs directly on mobile as keyboard-accessible links', async () => {
    mocks.getProject.mockResolvedValue(project)
    mocks.getWorkflowSummary.mockResolvedValue(summary())

    renderAt()
    await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' })
    // SHT-R89：手機也直接顯示頁籤，不收進抽屜。
    expect(screen.queryByRole('button', { name: /切換專案頁面/ })).toBeNull()
    const nav = screen.getByRole('navigation', { name: '專案區段' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['概況', '查驗單', '檢查表', '成員'])
    expect(within(nav).getByRole('link', { name: '概況' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('redirects field-only users from deep-linked indoor sections', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({ viewer_permission_codes: ['inspection_task.inspect'] }),
    )

    renderAt('/projects/project-1/members')

    expect(await screen.findByText('Field 工作台')).toBeVisible()
    expect(mocks.getProject).not.toHaveBeenCalled()
  })

  it.each([
    { codes: ['inspection_task.inspect', 'inspection_task.correct'] },
    {
      codes: [
        'inspection_task.inspect',
        'inspection_task.read',
        'inspection_task.correct',
      ],
    },
  ])(
    'redirects correcting field users from indoor sections ($codes)',
    async ({ codes }) => {
      mocks.getWorkflowSummary.mockResolvedValue(
        summary({ viewer_permission_codes: codes }),
      )

      renderAt('/projects/project-1/members')

      expect(await screen.findByText('Field 工作台')).toBeVisible()
      expect(mocks.getProject).not.toHaveBeenCalled()
      expect(
        screen.queryByRole('heading', { name: 'DEMO-001｜示範工程' }),
      ).not.toBeInTheDocument()
    },
  )

  // CMV D14：讀取與複查仍可進內業，與 correct 的分類例外分開驗證。
  it.each(['inspection_result.read', 'inspection_result.follow_up'])(
    'keeps %s in indoor sections',
    async (code) => {
      mocks.getWorkflowSummary.mockResolvedValue(
        summary({ viewer_permission_codes: [code] }),
      )

      renderAt()

      expect(
        await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' }),
      ).toBeVisible()
      expect(screen.queryByText('Field 工作台')).not.toBeInTheDocument()
    },
  )

  it('redirects field-only users from the deep-linked zones section', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({ viewer_permission_codes: ['inspection_task.inspect'] }),
    )

    renderAt('/projects/project-1/zones')

    expect(await screen.findByText('Field 工作台')).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: '分區' }),
    ).not.toBeInTheDocument()
  })

  it('redirects field-only users from an item detail deep link', async () => {
    mocks.getWorkflowSummary.mockResolvedValue(
      summary({ viewer_permission_codes: ['inspection_task.inspect'] }),
    )

    renderAt('/projects/project-1/checklists/item-1')

    expect(await screen.findByText('Field 工作台')).toBeVisible()
    expect(screen.queryByText('查核項目細節')).not.toBeInTheDocument()
  })

  it('shows the project access denied page for a forbidden summary', async () => {
    mocks.getWorkflowSummary.mockRejectedValue(
      new ManagementApiError(403, 'permission.denied'),
    )

    renderAt()

    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/sheets',
    )
  })

  it('does not invent project permissions when a section summary fails', async () => {
    mocks.getWorkflowSummary
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(summary())

    renderAt('/projects/project-1/sheets')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('無法連線到伺服器')
    expect(screen.getByRole('button', { name: '重新載入' })).toBeVisible()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: '查驗單' }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    expect(
      await screen.findByRole('heading', { name: 'DEMO-001｜示範工程' }),
    ).toBeVisible()
  })
})

it('結案回應成功即更新全頁狀態，摘要重讀完成前不能再開單', async () => {
  const active = summary({
    can_manage_lifecycle: true,
    project: { ...summary().project, lifecycle_state: 'ACTIVE' },
  })
  const closed: WorkflowSummary = {
    ...active,
    project: { ...active.project, lifecycle_state: 'CLOSED' },
  }
  let finish!: (value: WorkflowSummary) => void
  mocks.getWorkflowSummary
    .mockResolvedValueOnce(active)
    .mockImplementationOnce(
      () =>
        new Promise<WorkflowSummary>((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValue(closed)
  const { lifecycleApi } = await import('../../sheets')
  vi.spyOn(lifecycleApi, 'get').mockResolvedValue({
    state: 'ACTIVE',
    archived_at: null,
    revision: 0,
    unfinished_task_count: 0,
    member_count: 1,
    completed_unreported_task_count: 0,
    pending_issue_report_count: 0,
  })
  const management = await import('../api')
  vi.spyOn(management, 'request').mockResolvedValue({ state: 'CLOSED' })
  renderAt()
  fireEvent.click(await screen.findByRole('button', { name: '結案專案' }))
  const box = await screen.findByRole('dialog', { name: '結案專案？' })
  fireEvent.click(within(box).getByRole('button', { name: '確認結案' }))
  await screen.findByText('專案已結案。')
  expect(screen.getByText('已結案', { exact: true })).toBeVisible()
  expect(screen.queryByRole('link', { name: /＋ 開查驗單/ })).toBeNull()
  expect(screen.queryByRole('button', { name: '結案專案' })).toBeNull()
  finish(closed)
  await waitFor(() =>
    expect(mocks.getWorkflowSummary).toHaveBeenCalledTimes(2),
  )
  fireEvent.click(screen.getByRole('link', { name: '測試導覽至查驗單區段' }))
  expect(await screen.findByText(/專案已結案/)).toBeVisible()
})
