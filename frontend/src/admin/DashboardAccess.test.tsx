import { render, screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { currentUserFixture } from '../testing/contractFixtures'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { CurrentUserProvider } from '../auth/useCurrentUser'
// preload-exempt: 儀表板頁面已用 vi.mock 換掉，其餘路由不走 lazy。
import AdminPage from './AdminPage'

const mocks = vi.hoisted(() => ({
  hasGlobalDashboardAccess: vi.fn(),
}))

vi.mock('./dashboard/api', () => mocks)
vi.mock('./dashboard/DashboardPage', () => ({
  default: () => <h1>Dashboard 測試頁</h1>,
}))
vi.mock('./dashboard/DashboardTaskPage', () => ({
  default: () => <h1>任務明細測試頁</h1>,
}))

function renderAdmin(
  path: string,
  user: ReturnType<typeof currentUserFixture>,
) {
  return render(
    <DataMemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          element={
            <CurrentUserProvider value={{ user, clear: vi.fn() }}>
              <AdminPage />
            </CurrentUserProvider>
          }
          path="/*"
        />
      </Routes>
    </DataMemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hasGlobalDashboardAccess.mockImplementation(
    (user) => user.is_admin || user.management_rights?.all_projects === true,
  )
})

describe('Dashboard 導覽與路由權限', () => {
  it('專案範圍權限不能開啟總覽或顯示總覽導覽', async () => {
    const user = currentUserFixture({
      has_office_access: false,
    })
    renderAdmin('/overview', user)

    expect(await screen.findByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限',
    )
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/welcome',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.queryByRole('link', { name: '全部專案' }),
    ).not.toBeInTheDocument()
  })

  it('無效專案網址由 route guard 擋下', async () => {
    renderAdmin(
      '/projects/..%2Fcompanies%3F/sheets/planning',
      currentUserFixture({
        has_office_access: false,
      }),
    )

    expect(
      await screen.findByRole('heading', { name: '找不到這個專案' }),
    ).toBeInTheDocument()
  })

  it('全域讀取權限不需 inspection.use 即顯示入口', async () => {
    mocks.hasGlobalDashboardAccess.mockReturnValue(true)
    const user = currentUserFixture({
      has_office_access: false,
      management_rights: {
        people: false,
        all_projects: true,
        templates: false,
      },
    })
    renderAdmin('/overview', user)

    expect(
      await screen.findByRole('heading', { name: 'Dashboard 測試頁' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '全部專案' })).toBeInTheDocument()
  })

  it('專案範圍權限不能直開全部任務明細', async () => {
    const user = currentUserFixture({
      has_office_access: false,
    })
    renderAdmin('/overview/projects/project-1/sheets/task-1', user)

    expect(await screen.findByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限',
    )
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/welcome',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.queryByRole('heading', { name: '任務明細測試頁' }),
    ).not.toBeInTheDocument()
  })

  it('全部專案進度權限可直接開啟任務明細路由', async () => {
    mocks.hasGlobalDashboardAccess.mockReturnValue(true)
    const user = currentUserFixture({
      has_office_access: false,
      management_rights: {
        people: false,
        all_projects: true,
        templates: false,
      },
    })
    renderAdmin('/overview/projects/project-1/sheets/task-1', user)

    expect(
      await screen.findByRole('heading', { name: '任務明細測試頁' }),
    ).toBeInTheDocument()
  })
})
