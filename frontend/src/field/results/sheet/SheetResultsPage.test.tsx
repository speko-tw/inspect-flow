import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import FieldPage from '../../FieldPage'
import SheetResultsPage from './SheetResultsPage'

const state = vi.hoisted(() => ({
  user: { is_admin: false, can_inspect_tasks: true, project_roles: [] },
}))
vi.mock('../../../auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: state.user }),
}))
vi.mock('../../../layout/AppHeader', () => ({
  default: () => <header>DEMO 頁首</header>,
  memberNavItems: () => [],
}))
vi.mock('../../uploadQueue/UploadQueueProvider', () => ({
  useUploadCounts: () => ({ pending: 0, uploading: 0, failed: 0 }),
  useFailedUploads: () => ({ total: 0, groups: [] }),
}))
vi.mock('./SheetResultsRoute', () => ({
  default: () => <div>DEMO 填寫內容</div>,
}))
function open() {
  render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/sheets/:id/fill/:pointId',
            element: (
              <FieldPage>
                <SheetResultsPage />
              </FieldPage>
            ),
          },
        ],
        { initialEntries: ['/sheets/sheet-1/fill/point-1'] },
      )}
    />,
  )
}
beforeEach(() => {
  state.user.is_admin = false
  state.user.can_inspect_tasks = true
})
it('有現場權限時載入填寫內容，保留真正外殼', async () => {
  open()
  expect(await screen.findByText('DEMO 填寫內容')).toBeInTheDocument()
  expect(screen.getByText('DEMO 頁首')).toBeInTheDocument()
})
it('沒有現場權限時先顯示有出路的拒絕頁，不掛載資料表單', async () => {
  state.user.can_inspect_tasks = false
  open()
  expect(
    await screen.findByRole('heading', { name: '無權限' }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('link', { name: '前往我的首頁' }),
  ).toBeInTheDocument()
  expect(screen.queryByText('DEMO 填寫內容')).not.toBeInTheDocument()
})
it('嵌入現場外殼時只有一個頁首', async () => {
  open()
  expect(await screen.findByText('DEMO 填寫內容')).toBeInTheDocument()
  expect(screen.getAllByRole('banner')).toHaveLength(1)
})
