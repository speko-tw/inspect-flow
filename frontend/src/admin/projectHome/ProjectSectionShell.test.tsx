import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, Link } from 'react-router'
import { describe, expect, it } from 'vitest'

import ProjectSectionShell, {
  useProjectBreadcrumbLabel,
} from './ProjectSectionShell'
import { useProjectOriginTracking } from './projectOrigin'
import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'

function LocationState() {
  const location = useLocation()
  return <output>{JSON.stringify(location.state ?? null)}</output>
}

function renderShell(
  target: string,
  viewerPermissions = [
    'project_member.manage',
    'project_inspection_item.edit',
  ],
  activeSection:
    | 'home'
    | 'members'
    | 'checklists'
    | 'zones'
    | 'planning'
    | 'sheets'
    | 'reports' = 'home',
  printReadyCount?: number,
) {
  return render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/projects/project-1',
          state: {
            notice: '已新增項目',
            highlightedItemIds: ['item-1'],
          },
        },
      ]}
    >
      <Routes>
        <Route
          element={
            <ProjectSectionShell
              activeSection={activeSection}
              printReadyCount={printReadyCount}
              project={{ project_code: 'DEMO-001', name: '示範工程' }}
              projectId="project-1"
              viewerPermissions={viewerPermissions}
            >
              <p>專案首頁</p>
            </ProjectSectionShell>
          }
          path="/projects/:projectId"
        />
        <Route element={<LocationState />} path={target} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('project section navigation state', () => {
  it('marks the sheets tab current on the transitional planning page', () => {
    renderShell(
      '/projects/:projectId/sheets/planning',
      ['inspection_task.read'],
      'planning',
    )

    const nav = screen.getByRole('navigation', { name: '專案區段' })
    const tab = within(nav).getByRole('link', { name: '查驗單' })
    expect(tab).toHaveAttribute('aria-current', 'page')
    expect(tab).toHaveAttribute('href', '/projects/project-1/sheets')
    // 手機也直接顯示頁籤，不再有抽屜按鈕。
    expect(screen.queryByRole('button', { name: /切換專案頁面/ })).toBeNull()
  })

  it('passes applied item highlights to the inspection items section only', () => {
    renderShell('/projects/:projectId/checklists')

    fireEvent.click(screen.getByRole('link', { name: '檢查表' }))

    expect(screen.getByText('{"highlightedItemIds":["item-1"]}')).toBeVisible()
  })

  it('does not pass applied item highlights to other sections', () => {
    renderShell('/projects/:projectId/members')

    fireEvent.click(screen.getByRole('link', { name: '成員' }))

    expect(screen.getByText('null')).toBeVisible()
  })

  it('shows the inspection items section to a read-only project member', () => {
    renderShell('/projects/:projectId/checklists', ['inspection_task.read'])

    expect(screen.getByRole('link', { name: '檢查表' })).toBeInTheDocument()
  })

  it('shows member section without manage permission and planning with read access', () => {
    renderShell('/projects/:projectId/sheets/planning', [
      'project_member.manage',
      'inspection_task.read',
    ])

    expect(screen.getByRole('link', { name: '成員' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查驗單' })).toBeInTheDocument()
  })

  it('hides sections without their permissions', () => {
    renderShell('/projects/:projectId/sheets/planning', [])

    expect(screen.getByRole('link', { name: '成員' })).toBeVisible()
    expect(screen.queryByRole('link', { name: '查驗單' })).toBeNull()
  })

  it.each([
    ['外部協作', ['inspection_result.read']],
    ['現場工程師', ['inspection_task.read']],
  ])('shows 成員 desktop link for %s permissions', (_role, permissions) => {
    renderShell('/projects/:projectId/sheets/planning', permissions)

    expect(screen.getByRole('link', { name: '成員' })).toBeVisible()
    expect(screen.getByRole('link', { name: '概況' })).toBeVisible()
  })

  it.each([
    ['外部協作', ['inspection_result.read']],
    ['現場工程師', ['inspection_task.read']],
  ])(
    'shows 成員 and 檢查表 tabs directly on mobile for %s',
    (_role, permissions) => {
      renderShell(
        '/projects/:projectId/checklists',
        [...permissions, 'project_inspection_item.read'],
        'checklists',
      )

      expect(screen.getByRole('link', { name: '成員' })).toBeVisible()
      expect(screen.getByRole('link', { name: '檢查表' })).toBeVisible()
    },
  )

  it('shows the reports tab only with inspection result read permission', () => {
    renderShell(
      '/projects/:projectId/reports',
      ['inspection_result.read'],
      'reports',
    )
    expect(screen.getByRole('link', { name: '報告' })).toBeInTheDocument()
  })

  it('hides the reports tab without inspection result read permission', () => {
    renderShell('/projects/:projectId/reports', [], 'reports')
    expect(screen.queryByRole('link', { name: '報告' })).toBeNull()
  })

  it.each([['project_zone.manage'], ['project_zone.read']])(
    'never lists 位置管理 as a tab, whatever the zone permission (%s)',
    (code) => {
      // 位置管理放在概況內「管理」，不是頁籤（SHT 路由表）。
      renderShell('/projects/:projectId/zones', [code], 'zones')

      const nav = screen.getByRole('navigation', { name: '專案區段' })
      for (const link of within(nav).getAllByRole('link')) {
        expect(link.getAttribute('href')).not.toMatch(/\/zones/)
      }
    },
  )

  it('routes the zones section under the overview tab', () => {
    renderShell('/projects/:projectId/zones', ['project_zone.read'], 'zones')

    const nav = screen.getByRole('navigation', { name: '專案區段' })
    expect(screen.queryByRole('link', { name: '位置' })).toBeNull()
    expect(within(nav).getByRole('link', { name: '概況' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

function Tracker() {
  useProjectOriginTracking()
  return null
}

it('R7：全部專案來源經換頁仍可返回原篩選', () => {
  render(
    <CurrentUserProvider
      value={{ user: currentUserFixture(), clear: () => {} }}
    >
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/projects/project-1',
            state: {
              returnTo: '/overview',
              consoleSearch: '?anomaly=stalled',
            },
          },
        ]}
      >
        <Tracker />
        <Routes>
          <Route
            path="/projects/:projectId"
            element={
              <ProjectSectionShell
                activeSection="home"
                project={{ project_code: 'DEMO', name: 'DEMO' }}
                projectId="project-1"
                viewerPermissions={['project.read', 'inspection_task.read']}
              >
                <p>概況內容</p>
              </ProjectSectionShell>
            }
          />
          <Route
            path="/projects/:projectId/sheets"
            element={
              <ProjectSectionShell
                activeSection="planning"
                project={{ project_code: 'DEMO', name: 'DEMO' }}
                projectId="project-1"
                viewerPermissions={['project.read', 'inspection_task.read']}
              >
                <p>計畫內容</p>
              </ProjectSectionShell>
            }
          />
        </Routes>
      </MemoryRouter>
    </CurrentUserProvider>,
  )
  expect(screen.getByRole('link', { name: '全部專案' })).toHaveAttribute(
    'href',
    '/overview?anomaly=stalled',
  )
  fireEvent.click(screen.getByRole('link', { name: '查驗單' }))
  expect(screen.getByRole('link', { name: '全部專案' })).toHaveAttribute(
    'href',
    '/overview?anomaly=stalled',
  )
})

// 每個專案區段共用同一個報告頁籤文字，零筆不增加雜訊。
it.each(['home', 'members', 'checklists', 'sheets', 'reports'] as const)(
  '%s 區段的報告頁籤在零份時不顯示數字',
  (section) => {
    renderShell(
      '/projects/:projectId/reports',
      [
        'inspection_result.read',
        'inspection_task.read',
        'inspection_plan.read',
        'project_inspection_item.read',
      ],
      section,
      0,
    )
    const navigation = screen.getByRole('navigation', { name: '專案區段' })
    expect(
      within(navigation)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['概況', '查驗單', '檢查表', '報告', '成員'])
    expect(screen.getByRole('link', { name: '報告' })).toBeVisible()
    expect(screen.queryByText(/0 份可列印/)).toBeNull()
  },
)
it('有可列印份數時在報告頁籤顯示實際數字', () => {
  renderShell(
    '/projects/:projectId/reports',
    ['inspection_result.read'],
    'reports',
    3,
  )
  expect(
    screen.getByRole('link', { name: '報告（3 份可列印）' }),
  ).toBeVisible()
})

/** 模擬報告容器發布已讀取的名稱，不增加外殼 API 查詢。 */
function ReportCrumb() {
  const { pathname } = useLocation()
  useProjectBreadcrumbLabel(
    pathname.endsWith('/first')
      ? 'DEMO 第一份報告'
      : pathname.endsWith('/second')
        ? 'DEMO 第二份報告'
        : null,
  )
  return (
    <>
      <Link to="/projects/demo/reports">回清單</Link>
      <Link to="/projects/demo/reports/second">第二份</Link>
    </>
  )
}
it('麵包屑以目前報告名稱結尾，回清單與換報告不沿用舊名稱', async () => {
  render(
    <MemoryRouter initialEntries={['/projects/demo/reports/first']}>
      <ProjectSectionShell
        activeSection="reports"
        projectId="demo"
        project={{ project_code: 'DEMO', name: '示範工程' }}
        viewerPermissions={['inspection_result.read']}
      >
        <ReportCrumb />
      </ProjectSectionShell>
    </MemoryRouter>,
  )
  const crumb = screen.getByRole('navigation', { name: '麵包屑' })
  expect(await within(crumb).findByText('DEMO 第一份報告')).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(within(crumb).getByRole('link', { name: '報告' })).toHaveAttribute(
    'href',
    '/projects/demo/reports',
  )
  fireEvent.click(screen.getByRole('link', { name: '回清單' }))
  expect(within(crumb).getByText('報告')).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(within(crumb).queryByText('DEMO 第一份報告')).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '第二份' }))
  expect(await within(crumb).findByText('DEMO 第二份報告')).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(within(crumb).queryByText('DEMO 第一份報告')).toBeNull()
})
