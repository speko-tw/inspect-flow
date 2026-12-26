// 查驗單頁籤的開單入口（暫存）：只有能開單且專案進行中的人看到主按鈕，
// 其他人仍要走得到計畫頁，才查得到結果與照片，所以改成次要連結。

import { render, screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import type { ProjectLifecycleState } from '../../projects/lifecycle'
import ProjectSectionPage from './ProjectSectionPage'
import { canOpenSheet } from './permissions'
import { WorkflowSummaryProvider } from './WorkflowSummaryProvider'

const mocks = vi.hoisted(() => ({ getWorkflowSummary: vi.fn() }))
vi.mock('./api', () => ({ getWorkflowSummary: mocks.getWorkflowSummary }))
vi.mock('../progress/ProgressPage', () => ({
  default: () => <p>進度頁內容</p>,
}))

// 四層角色逐層包含（inspection_* 的 min_role：read＝查閱人員起、
// inspect＝查核人員起、create＝工程師起）。
const ROLE_CODES = {
  viewer: ['inspection_plan.read', 'inspection_task.read', 'project.read'],
  inspector: [
    'inspection_plan.read',
    'inspection_task.read',
    'inspection_task.inspect',
    'project.read',
  ],
  engineer: [
    'inspection_plan.read',
    'inspection_task.read',
    'inspection_task.inspect',
    'inspection_task.create',
    'project.read',
  ],
  manager: [
    'inspection_plan.read',
    'inspection_task.read',
    'inspection_task.inspect',
    'inspection_task.create',
    'project_member.manage',
    'project.read',
  ],
} as const

function renderSheets(
  role: keyof typeof ROLE_CODES,
  lifecycle: ProjectLifecycleState,
) {
  mocks.getWorkflowSummary.mockResolvedValue({
    project: {
      id: 'project-1',
      project_code: 'DEMO-001',
      name: '示範工程',
      company_role: 'contractor',
      lifecycle_state: lifecycle,
    },
    viewer_permission_codes: ROLE_CODES[role],
    can_apply_templates: false,
  })
  const user = currentUserFixture({
    has_office_access: true,
    has_project_access: true,
  })
  return render(
    <DataMemoryRouter initialEntries={['/projects/project-1/sheets']}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <WorkflowSummaryProvider>
          <Routes>
            <Route
              element={<ProjectSectionPage section="sheets" />}
              path="/projects/:projectId/sheets"
            />
          </Routes>
        </WorkflowSummaryProvider>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

const ROLES = ['viewer', 'inspector', 'engineer', 'manager'] as const
const STATES = ['ACTIVE', 'CLOSED', 'ARCHIVED'] as const

describe('查驗單頁籤的開單入口', () => {
  it.each(
    ROLES.flatMap((role) => STATES.map((state) => [role, state] as const)),
  )('%s × %s', async (role, state) => {
    renderSheets(role, state)
    await screen.findByText('進度頁內容')
    const primary = screen.queryByRole('link', { name: /開查驗單/ })
    const secondary = screen.getByRole('link', {
      name: primary ? /開查驗單/ : '查看查核計畫',
    })
    expect(secondary).toHaveAttribute(
      'href',
      '/projects/project-1/sheets/planning',
    )
    const canOpen =
      (role === 'engineer' || role === 'manager') && state === 'ACTIVE'
    // 能開單且進行中：主按鈕；其餘一律有連結，但不是主按鈕。
    expect(Boolean(primary)).toBe(canOpen)
    expect(secondary.classList.contains('btn-primary')).toBe(canOpen)
    expect(
      screen.getAllByRole('link', { name: /開查驗單|查看查核計畫/ }),
    ).toHaveLength(1)
  })

  it('canOpenSheet：沒有寫入權或專案不是進行中都不給主按鈕', () => {
    expect(canOpenSheet(['inspection_task.create'], undefined)).toBe(true)
    expect(canOpenSheet(['inspection_task.create'], 'CLOSED')).toBe(false)
    expect(canOpenSheet(['inspection_task.read'], 'ACTIVE')).toBe(false)
  })
})
