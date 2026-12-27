import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import ProjectSectionShell, {
  useProjectDetailCrumb,
  type ProjectSection,
} from './ProjectSectionShell'

const permissions = [
  'project_member.manage',
  'project_zone.read',
  'inspection_plan.read',
  'inspection_task.read',
  'inspection_result.read',
]
// [區段, 網址尾段, 選中的頁籤]：位置管理歸概況、過渡的計畫頁歸查驗單。
const sections = [
  ['home', '', '概況'],
  ['members', '/members', '成員'],
  ['checklists', '/checklists', '檢查表'],
  ['zones', '/zones', '概況'],
  ['planning', '/sheets/planning', '查驗單'],
  ['sheets', '/sheets', '查驗單'],
  ['reports', '/reports', '報告'],
] as const

function Harness({ viewerPermissions }: { viewerPermissions: string[] }) {
  const location = useLocation()
  const suffix = location.pathname.replace('/projects/project-1', '')
  const section: ProjectSection =
    sections.find(([, path]) => path && suffix.startsWith(path))?.[0] ?? 'home'
  return (
    <ProjectSectionShell
      activeSection={section}
      project={{ project_code: 'P-001', name: '示範工程' }}
      projectId="project-1"
      viewerPermissions={viewerPermissions}
    >
      <h2>區段內容</h2>
      <output data-testid="location">
        {location.pathname + location.search + location.hash}
      </output>
    </ProjectSectionShell>
  )
}

function open(path = '/projects/project-1', access = permissions) {
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/*',
        element: <Harness viewerPermissions={access} />,
      },
    ],
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}

afterEach(() => vi.unstubAllGlobals())

it.each(sections)(
  '區段 %s 只有一個選中頁籤與一組麵包屑',
  (_section, path, label) => {
    const { container } = renderWithPath(path)
    const nav = screen.getByRole('navigation', { name: '專案區段' })
    const selected = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
    expect(selected).toHaveLength(1)
    expect(selected[0]).toHaveTextContent(label)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const breadcrumbs = screen.getByRole('navigation', { name: '麵包屑' })
    expect(
      within(breadcrumbs).getByRole('link', {
        name: '我的專案',
      }),
    ).toHaveAttribute('href', '/projects')
    expect(screen.queryByRole('link', { name: '返回我的專案' })).toBeNull()
    expect(container.querySelector('aside')).toBeNull()
  },
)

function renderWithPath(path: string) {
  open('/projects/project-1' + path)
  return { container: document.body }
}

it.each([
  [[], ['概況', '檢查表', '成員']],
  [['project_member.manage'], ['概況', '檢查表', '成員']],
  [['project_zone.manage'], ['概況', '檢查表', '成員']],
  [['project_zone.read'], ['概況', '檢查表', '成員']],
  [['inspection_plan.read'], ['概況', '查驗單', '檢查表', '成員']],
  [['inspection_task.inspect'], ['概況', '檢查表', '成員']],
  [['inspection_task.read'], ['概況', '查驗單', '檢查表', '成員']],
  [['inspection_result.read'], ['概況', '檢查表', '報告', '成員']],
  [
    ['inspection_task.read', 'inspection_result.read'],
    ['概況', '查驗單', '檢查表', '報告', '成員'],
  ],
])(
  'SHT-R89：頁籤依序為概況、查驗單、檢查表、報告、成員：%j',
  (access, labels) => {
    open('/projects/project-1', access)
    const nav = screen.getByRole('navigation', { name: '專案區段' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(labels)
  },
)

it('位置管理的麵包屑是 概況／位置管理，頁籤停在概況', () => {
  open('/projects/project-1/zones')
  const crumbs = screen.getByRole('navigation', { name: '麵包屑' })
  expect(
    within(crumbs)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['我的專案', 'P-001', '概況', '位置管理'])
})

function DetailName({ name }: { name: string | null }) {
  useProjectDetailCrumb(name)
  return <p>單張頁</p>
}

it('單張詳情的麵包屑最後一層是這張單的名稱；離開後恢復成區段名稱', () => {
  const view = render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/*',
            element: (
              <ProjectSectionShell
                activeSection="sheets"
                project={{ project_code: 'P-001', name: '示範工程' }}
                projectId="project-1"
                viewerPermissions={permissions}
              >
                <DetailName name="DEMO 避震器 1F 機房" />
              </ProjectSectionShell>
            ),
          },
        ],
        { initialEntries: ['/projects/project-1/sheets/sheet-1'] },
      )}
    />,
  )
  const crumbs = screen.getByRole('navigation', { name: '麵包屑' })
  expect(
    within(crumbs)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['我的專案', 'P-001', '查驗單', 'DEMO 避震器 1F 機房'])
  expect(within(crumbs).getByText('DEMO 避震器 1F 機房')).toHaveAttribute(
    'aria-current',
    'page',
  )
  view.unmount()
})

it('深層查驗單切頁再點查驗單頁籤，一律回清單且不帶舊查詢', async () => {
  const router = open(
    '/projects/project-1/sheets/planning/plan-1/tasks/task-1?tab=photos#photo-1',
  )
  const nav = screen.getByRole('navigation', { name: '專案區段' })
  fireEvent.click(within(nav).getByRole('link', { name: '成員' }))
  await screen.findByText('/projects/project-1/members')
  fireEvent.click(within(nav).getByRole('link', { name: '查驗單' }))
  await screen.findByText('/projects/project-1/sheets')
  expect(router.state.location.search).toBe('')
  expect(router.state.location.hash).toBe('')
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/projects/project-1/members')
  await act(() => router.navigate(1))
  expect(router.state.location.pathname).toBe('/projects/project-1/sheets')
  // 已在分頁首頁再點同一分頁，也不恢復上次的單。
  fireEvent.click(within(nav).getByRole('link', { name: '查驗單' }))
  expect(router.state.location.pathname).toBe('/projects/project-1/sheets')
})

it('手機也直接顯示頁籤，不收進抽屜；目前頁籤用 aria-current', () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => Object.assign(new EventTarget(), { matches: true })),
  )
  open('/projects/project-1/checklists')
  expect(screen.queryByRole('button', { name: /切換專案頁面/ })).toBeNull()
  const nav = screen.getByRole('navigation', { name: '專案區段' })
  expect(nav).toBeVisible()
  expect(within(nav).getByRole('link', { name: '檢查表' })).toHaveAttribute(
    'aria-current',
    'page',
  )
})

it('只有 inspection_plan.read 時，查驗單頁籤連到過渡的計畫頁', () => {
  open('/projects/project-1', ['inspection_plan.read'])
  const nav = screen.getByRole('navigation', { name: '專案區段' })
  expect(within(nav).getByRole('link', { name: '查驗單' })).toHaveAttribute(
    'href',
    '/projects/project-1/sheets/planning',
  )
})
