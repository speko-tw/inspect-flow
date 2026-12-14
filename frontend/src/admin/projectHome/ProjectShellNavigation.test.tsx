import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import ProjectSectionShell, {
  type ProjectSection,
} from './ProjectSectionShell'

const permissions = [
  'project_member.manage',
  'project_zone.read',
  'inspection_plan.read',
  'inspection_task.read',
  'inspection_result.read',
]
const sections = [
  ['home', '', '概況'],
  ['members', '/members', '成員'],
  ['inspection-items', '/inspection-items', '查核項目'],
  ['zones', '/zones', '查核項目'],
  ['planning', '/planning', '查核計畫'],
  ['progress', '/progress', '進度'],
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
  [[], ['概況', '查核項目', '成員']],
  [['project_member.manage'], ['概況', '查核項目', '成員']],
  [['project_zone.manage'], ['概況', '查核項目', '成員']],
  [['project_zone.read'], ['概況', '查核項目', '成員']],
  [['inspection_plan.read'], ['概況', '查核計畫', '查核項目', '成員']],
  [['inspection_task.inspect'], ['概況', '查核項目', '成員']],
  [['inspection_task.read'], ['概況', '進度', '查核項目', '成員']],
  [['inspection_result.read'], ['概況', '報告', '查核項目', '成員']],
  [
    ['inspection_task.read', 'inspection_result.read'],
    ['概況', '進度', '報告', '查核項目', '成員'],
  ],
])('只顯示讀取摘要允許的區段：%j', (access, labels) => {
  open('/projects/project-1', access)
  const nav = screen.getByRole('navigation', { name: '專案區段' })
  expect(
    within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(labels)
})

it('T19-1 深層任務切頁再點計畫分頁，一律回首頁且不帶舊查詢', async () => {
  const router = open(
    '/projects/project-1/planning/plan-1/tasks/task-1?tab=photos#photo-1',
  )
  const nav = screen.getByRole('navigation', { name: '專案區段' })
  fireEvent.click(within(nav).getByRole('link', { name: '成員' }))
  await screen.findByText('/projects/project-1/members')
  fireEvent.click(within(nav).getByRole('link', { name: '查核計畫' }))
  await screen.findByText('/projects/project-1/planning')
  expect(router.state.location.search).toBe('')
  expect(router.state.location.hash).toBe('')
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/projects/project-1/members')
  await act(() => router.navigate(1))
  expect(router.state.location.pathname).toBe('/projects/project-1/planning')
  // 已在分頁首頁再點同一分頁，也不恢復上次的任務畫面。
  fireEvent.click(within(nav).getByRole('link', { name: '查核計畫' }))
  expect(router.state.location.pathname).toBe('/projects/project-1/planning')
})

it('手機抽屜開啟後聚焦目前頁，Esc 關閉並還焦點；轉桌機不重複導覽', () => {
  const media = Object.assign(new EventTarget(), { matches: true })
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => media),
  )
  open('/projects/project-1/planning/plan-1')
  const button = screen.getByRole('button', {
    name: '切換專案頁面，目前在查核計畫',
  })
  expect(screen.queryByRole('navigation', { name: '專案區段' })).toBeNull()
  fireEvent.click(button)
  const nav = screen.getByRole('navigation', { name: '專案區段' })
  expect(within(nav).getByRole('link', { name: '查核計畫' })).toHaveFocus()
  fireEvent.keyDown(window, { key: 'Escape', isComposing: true })
  expect(button).toHaveAttribute('aria-expanded', 'true')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(button).toHaveFocus()
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(nav.parentElement).toHaveAttribute('hidden')
  fireEvent.click(button)
  act(() => {
    media.matches = false
    media.dispatchEvent(new Event('change'))
  })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getAllByRole('navigation', { name: '專案區段' })).toHaveLength(
    1,
  )
  expect(nav.parentElement).not.toHaveAttribute('hidden')
  act(() => {
    media.matches = true
    media.dispatchEvent(new Event('change'))
  })
  expect(nav.parentElement).toHaveAttribute('hidden')
  expect(button).toHaveFocus()
})

it('手機點選區段後關閉抽屜，重新開啟時聚焦新區段', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => Object.assign(new EventTarget(), { matches: true })),
  )
  const router = open()
  fireEvent.click(screen.getByRole('button', { name: /切換專案頁面/ }))
  fireEvent.click(screen.getByRole('link', { name: '成員' }))
  await screen.findByText('/projects/project-1/members')
  expect(screen.queryByRole('navigation', { name: '專案區段' })).toBeNull()
  await act(() => router.navigate(-1))
  expect(screen.queryByRole('navigation', { name: '專案區段' })).toBeNull()
  await act(() => router.navigate(1))
  fireEvent.click(screen.getByRole('button', { name: /目前在成員/ }))
  expect(screen.getByRole('link', { name: '成員' })).toHaveFocus()
})
