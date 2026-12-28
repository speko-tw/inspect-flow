import type { ComponentProps } from 'react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../../auth/useCurrentUser'
import { currentUserFixture } from '../../../testing/contractFixtures'
import { setSheetsTransport } from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import ChecklistEditorPage from './ChecklistEditorPage'

let initializing = true
let finishInitialization: (() => void) | undefined
let restore: (() => void) | undefined
let router: ReturnType<typeof createMemoryRouter> | undefined

afterEach(() => {
  restore?.()
  router?.dispose()
})

vi.mock('./shared/PointGrid', async (original) => {
  const actual = await original<typeof import('./shared/PointGrid')>()
  function DelayedInitialization(
    props: ComponentProps<typeof actual.PointGrid>,
  ) {
    return (
      <actual.PointGrid
        {...props}
        onRowsChange={(rows) => {
          // 只延後初次補列的通知，使用者操作仍走真實元件與正常回呼。
          if (initializing)
            finishInitialization = () => props.onRowsChange(rows)
          else props.onRowsChange(rows)
        }}
      />
    )
  }
  return { ...actual, PointGrid: DelayedInitialization }
})

it.each(['上移第 2 項', '複製第 2 項'])(
  '第一個 %s 不會被晚到的表格初始化更新蓋掉',
  async (action) => {
    initializing = true
    finishInitialization = undefined
    const mock = createMockSheets({ role: 'engineer' })
    restore = setSheetsTransport(mock.transport)
    const world = mock.controls.world()
    router = createMemoryRouter(
      [
        {
          path: '/projects/:projectId/checklists/:checklistId',
          element: (
            <ChecklistEditorPage
              viewerPermissions={['project_inspection_item.edit']}
            />
          ),
        },
      ],
      {
        initialEntries: [
          `/projects/${world.project.id}/checklists/${world.checklists[0].id}`,
        ],
      },
    )
    render(
      <CurrentUserProvider
        value={{
          user: currentUserFixture(),
          clear: vi.fn(),
        }}
      >
        <RouterProvider router={router} />
      </CurrentUserProvider>,
    )
    const source = await screen.findByLabelText('檢查項目 第 2 項')
    const original = (source as HTMLInputElement).value
    initializing = false
    fireEvent.click(screen.getByRole('button', { name: action }))
    await act(async () => {
      finishInitialization?.()
    })
    const index = action.startsWith('上移') ? 1 : 3
    await waitFor(() =>
      expect(screen.getByLabelText(`檢查項目 第 ${index} 項`)).toHaveValue(
        original,
      ),
    )
  },
)
