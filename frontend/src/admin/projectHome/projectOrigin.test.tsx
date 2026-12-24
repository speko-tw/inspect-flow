import { act, fireEvent, render, screen } from '@testing-library/react'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import ProjectSectionShell from './ProjectSectionShell'
import {
  resetProjectOriginForTests,
  useProjectOriginTracking,
} from './projectOrigin'

const consoleState = {
  returnTo: '/overview',
  consoleSearch: '?anomaly=stalled&sort=name',
}

function Tracker() {
  useProjectOriginTracking()
  return null
}

/** 測試用導覽列：只用 navigate，不帶任何來源 state。 */
function Nav() {
  const navigate = useNavigate()
  const location = useLocation()
  const go = (to: string, state?: unknown) => (
    <button onClick={() => navigate(to, { state })} type="button">
      {to}
    </button>
  )
  return (
    <>
      <output aria-label="位置">{location.pathname}</output>
      {go('/projects/p1/planning/plans/a/tasks/b')}
      {go('/projects/p1/members/new')}
      {go('/projects/p1/reports?report=r1&revision=B')}
      {go('/projects/p1/edit')}
      {go('/projects/p1/inspection-items/zones/new')}
      {go('/projects/p1')}
      {go('/projects/p2')}
      {go('/projects')}
      {go('/overview')}
      {go('/projects/p1', consoleState)}
      {go('/projects/p2', {
        returnTo: '/projects/manage',
        returnQuery: 'DEMO',
      })}
      {go('/projects/p1', { returnTo: '/projects' })}
    </>
  )
}

function Page() {
  return (
    <Routes>
      <Route path="/projects/:projectId/*" element={<ProjectPage />} />
      <Route path="*" element={<p>其他頁</p>} />
    </Routes>
  )
}

import { useParams } from 'react-router'
function ProjectPage() {
  const { projectId = '' } = useParams()
  return (
    <ProjectSectionShell
      activeSection="home"
      project={{ project_code: projectId, name: projectId }}
      projectId={projectId}
      viewerPermissions={[]}
    >
      <p>內容</p>
    </ProjectSectionShell>
  )
}

function renderApp(userId = 'user-a', path = '/overview', state?: unknown) {
  return render(
    <CurrentUserProvider
      value={{
        user: { ...currentUserFixture(), id: userId },
        clear: () => {},
      }}
    >
      <MemoryRouter initialEntries={[{ pathname: path, state }]}>
        <Tracker />
        <Nav />
        <Page />
      </MemoryRouter>
    </CurrentUserProvider>,
  )
}
const go = (to: string, index = 0) =>
  act(() => {
    fireEvent.click(screen.getAllByRole('button', { name: to })[index])
  })
const crumb = () =>
  screen
    .getByRole('navigation', { name: '麵包屑' })
    .querySelector('a') as HTMLAnchorElement

beforeEach(() => resetProjectOriginForTests('navigate'))

describe('專案進入來源按專案記住', () => {
  it('專案內任何深度換頁（不帶 state）都回到原管理台篩選', () => {
    renderApp()
    go('/projects/p1', 1)
    expect(crumb().getAttribute('href')).toBe(
      '/overview?anomaly=stalled&sort=name',
    )
    for (const path of [
      '/projects/p1/planning/plans/a/tasks/b',
      '/projects/p1/members/new',
      '/projects/p1/reports?report=r1&revision=B',
      '/projects/p1/edit',
      '/projects/p1/inspection-items/zones/new',
      '/projects/p1',
    ]) {
      go(path)
      expect(crumb().getAttribute('href')).toBe(
        '/overview?anomaly=stalled&sort=name',
      )
      expect(crumb()).toHaveTextContent('全部專案')
    }
  })

  it('從我的專案或直接進入時更新或清掉舊的管理台篩選', () => {
    renderApp()
    go('/projects/p1', 1)
    expect(crumb()).toHaveTextContent('全部專案')
    // 離開專案區，再從我的專案進入：換成我的專案。
    go('/projects')
    go('/projects/p1', 2)
    expect(crumb()).toHaveTextContent('我的專案')
    go('/projects/p1/members/new')
    expect(crumb()).toHaveTextContent('我的專案')
    // 再次進入但沒有任何來源：不得沿用舊的管理台篩選。
    go('/overview')
    go('/projects/p1', 1)
    expect(crumb()).toHaveTextContent('全部專案')
    go('/overview')
    go('/projects/p1')
    expect(crumb()).toHaveTextContent('我的專案')
    expect(crumb().getAttribute('href')).toBe('/projects')
  })

  it('不同專案各自記住，互不影響', () => {
    renderApp()
    go('/projects/p1', 1)
    go('/overview')
    go('/projects/p2', 0)
    expect(crumb()).toHaveTextContent('我的專案')
    go('/overview')
    go('/projects/p2', 1)
    expect(crumb()).toHaveTextContent('專案管理')
    expect(crumb().getAttribute('href')).toBe('/projects/manage')
  })

  it('重新整理後沿用記住的來源；直接輸入網址則回預設', () => {
    renderApp()
    go('/projects/p1', 1)
    go('/projects/p1/members/new')
    document.body.innerHTML = ''
    // 重新整理：模組狀態清空，暫存保留。
    resetProjectOriginForTests('reload', true)
    const reloaded = renderApp('user-a', '/projects/p1/members/new')
    expect(crumb()).toHaveTextContent('全部專案')
    reloaded.unmount()
    // 同一分頁直接輸入網址：視為重新進入，沒有來源就是預設。
    resetProjectOriginForTests('navigate', true)
    renderApp('user-a', '/projects/p1/members/new')
    expect(crumb()).toHaveTextContent('我的專案')
  })

  it('換帳號不會看到前一個人的來源', () => {
    const first = renderApp('user-a')
    go('/projects/p1', 1)
    first.unmount()
    resetProjectOriginForTests('reload', true)
    renderApp('user-b', '/projects/p1/members/new')
    expect(crumb()).toHaveTextContent('我的專案')
  })
})
