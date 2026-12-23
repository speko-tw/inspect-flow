import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'

import ProjectSectionShell from './ProjectSectionShell'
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
    | 'inspection-items'
    | 'zones'
    | 'planning'
    | 'progress'
    | 'reports' = 'home',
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
  it('shows the current section and toggles the mobile menu label', () => {
    renderShell(
      '/projects/:projectId/planning',
      ['inspection_plan.read'],
      'planning',
    )

    const button = screen.getByRole('button', {
      name: '切換專案頁面，目前在查核計畫',
    })
    expect(button).toHaveTextContent('查核計畫 ▾')
    expect(button).toHaveAttribute('aria-controls', 'project-mobile-sections')
    expect(button).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(button)

    expect(button).toHaveTextContent('查核計畫 ▴')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const drawer = document.getElementById('project-mobile-sections')
    expect(drawer).not.toBeNull()
    const planningLink = within(drawer as HTMLElement).getByRole('link', {
      name: '查核計畫',
    })
    expect(planningLink).toBeVisible()
    expect(planningLink).toHaveAttribute(
      'href',
      '/projects/project-1/planning',
    )
  })

  it('uses the home section name in the accessible mobile menu label', () => {
    renderShell('/projects/:projectId/planning')

    expect(
      screen.getByRole('button', {
        name: '切換專案頁面，目前在概況',
      }),
    ).toHaveTextContent('概況 ▾')
  })

  it('passes applied item highlights to the inspection items section only', () => {
    renderShell('/projects/:projectId/inspection-items')

    fireEvent.click(screen.getByRole('link', { name: '查核項目' }))

    expect(screen.getByText('{"highlightedItemIds":["item-1"]}')).toBeVisible()
  })

  it('does not pass applied item highlights to other sections', () => {
    renderShell('/projects/:projectId/members')

    fireEvent.click(screen.getByRole('link', { name: '成員' }))

    expect(screen.getByText('null')).toBeVisible()
  })

  it('shows the inspection items section to a read-only project member', () => {
    renderShell('/projects/:projectId/inspection-items', [
      'inspection_plan.read',
    ])

    expect(screen.getByRole('link', { name: '查核項目' })).toBeInTheDocument()
  })

  it('shows member section without manage permission and planning with read access', () => {
    renderShell('/projects/:projectId/planning', [
      'project_member.manage',
      'inspection_plan.read',
    ])

    expect(screen.getByRole('link', { name: '成員' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查核計畫' })).toBeInTheDocument()
  })

  it('hides sections without their permissions', () => {
    renderShell('/projects/:projectId/planning', [])

    expect(screen.getByRole('link', { name: '成員' })).toBeVisible()
    expect(screen.queryByRole('link', { name: '查核計畫' })).toBeNull()
  })

  it.each([
    ['外部協作', ['inspection_result.read']],
    ['現場工程師', ['inspection_task.read']],
  ])('shows 成員 desktop link for %s permissions', (_role, permissions) => {
    renderShell('/projects/:projectId/planning', permissions)

    expect(screen.getByRole('link', { name: '成員' })).toBeVisible()
    expect(screen.getByRole('link', { name: '概況' })).toBeVisible()
  })

  it.each([
    ['外部協作', ['inspection_result.read']],
    ['現場工程師', ['inspection_task.read']],
  ])('shows 成員 mobile link for %s permissions', (_role, permissions) => {
    renderShell(
      '/projects/:projectId/inspection-items',
      [...permissions, 'project_inspection_item.read'],
      'inspection-items',
    )
    const button = screen.getByRole('button', { name: /切換專案頁面/ })
    fireEvent.click(button)
    const drawer = within(
      document.getElementById('project-mobile-sections') as HTMLElement,
    )

    expect(drawer.getByRole('link', { name: '成員' })).toBeVisible()
    expect(drawer.getByRole('link', { name: '查核項目' })).toBeVisible()
  })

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

  it('hides the zones section from a member who can only manage zones', () => {
    // 該 API 只讓 project_zone.read 讀列表，只有 manage 的人看到入口
    // 會得到 403，所以導覽不顯示（ADM-R17）。
    renderShell('/projects/:projectId/zones', ['project_zone.manage'])

    expect(
      screen.queryByRole('link', { name: '分區' }),
    ).not.toBeInTheDocument()
  })

  it('routes the legacy zones section under inspection items', () => {
    renderShell('/projects/:projectId/zones', ['project_zone.read'])

    expect(screen.queryByRole('link', { name: '分區' })).toBeNull()
    expect(screen.getByRole('link', { name: '查核項目' })).toBeInTheDocument()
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
                viewerPermissions={['inspection_plan.read']}
              >
                <p>概況內容</p>
              </ProjectSectionShell>
            }
          />
          <Route
            path="/projects/:projectId/planning"
            element={
              <ProjectSectionShell
                activeSection="planning"
                project={{ project_code: 'DEMO', name: 'DEMO' }}
                projectId="project-1"
                viewerPermissions={['inspection_plan.read']}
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
  fireEvent.click(screen.getByRole('link', { name: '查核計畫' }))
  expect(screen.getByRole('link', { name: '全部專案' })).toHaveAttribute(
    'href',
    '/overview?anomaly=stalled',
  )
})
