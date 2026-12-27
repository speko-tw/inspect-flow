import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../../auth/useCurrentUser'
import { setSheetsTransport } from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import {
  clearProjectItemDrafts,
  projectItemDraftKey,
  readProjectItemDraft,
  writeProjectItemDraft,
} from '../../../shared/projectItemDraftStorage'
import { currentUserFixture } from '../../../testing/contractFixtures'
import ChecklistEditorPage from './ChecklistEditorPage'
import { blankRows } from './model'

let mock: ReturnType<typeof createMockSheets>
let restore: () => void
beforeEach(() => {
  mock = createMockSheets({ role: 'engineer' })
  restore = setSheetsTransport(mock.transport)
  localStorage.clear()
})
afterEach(() => {
  restore()
  vi.restoreAllMocks()
})

const USER = 'draft-user-1'

function mount({
  edit = false,
  userId = USER,
}: { edit?: boolean; userId?: string } = {}) {
  const world = mock.controls.world()
  const root = `/projects/${world.project.id}/checklists`
  const page = (
    <ChecklistEditorPage
      viewerPermissions={['project_inspection_item.edit']}
    />
  )
  const router = createMemoryRouter(
    [
      { path: '/projects/:projectId/checklists/new', element: page },
      { path: '/projects/:projectId/checklists/:checklistId', element: page },
      { path: root, element: <p>已回檢查表</p> },
    ],
    {
      initialEntries: [
        edit ? `${root}/${world.checklists[0].id}` : `${root}/new`,
      ],
    },
  )
  const view = render(
    <CurrentUserProvider
      value={{ user: currentUserFixture({ id: userId }), clear: vi.fn() }}
    >
      <RouterProvider router={router} />
    </CurrentUserProvider>,
  )
  return { ...view, projectId: world.project.id }
}

/** 一份格式正確的草稿（標題與第一個項目有內容）。 */
function storedDraft(title = 'DEMO 暫存檢查表') {
  const rows = blankRows()
  rows[0] = { ...rows[0], title: '暫存的項目', judgment: 'none' }
  return {
    title,
    inspectionType: 'TEST',
    system: '',
    instruction: '',
    rows,
  }
}

it('輸入後一會兒就暫存在這台裝置，依專案與使用者分開', async () => {
  const { projectId } = mount()
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    {
      target: { value: 'DEMO 當機前的檢查表' },
    },
  )
  await waitFor(
    () =>
      expect(
        readProjectItemDraft<{ title: string }>(projectId, USER)?.value.title,
      ).toBe('DEMO 當機前的檢查表'),
    { timeout: 3000 },
  )
  expect(readProjectItemDraft(projectId, 'someone-else')).toBeNull()
  expect(await screen.findByText(/草稿已暫存/)).toBeVisible()
})

it('離開或當機後回來：問要繼續還是捨棄；繼續會把內容放回表單', async () => {
  const { projectId } = mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  cleanupAndStore(projectId, storedDraft())
  const second = mount()
  const dialog = await screen.findByRole('dialog', { name: '找到暫存的草稿' })
  expect(dialog).toHaveTextContent('草稿只保存在這台裝置')
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(await screen.findByDisplayValue('DEMO 暫存檢查表')).toBeVisible()
  expect(screen.getByDisplayValue('暫存的項目')).toBeVisible()
  expect(screen.getByLabelText('預設類型（選填）')).toHaveValue('TEST')
  expect(screen.queryByRole('dialog', { name: '找到暫存的草稿' })).toBeNull()
  second.unmount()
})

function cleanupAndStore(projectId: string, value: unknown) {
  document.body.innerHTML = ''
  writeProjectItemDraft(projectId, USER, value)
}

it('捨棄草稿：表單是空的，儲存空間也清掉', async () => {
  const first = mount()
  const { projectId } = first
  first.unmount()
  writeProjectItemDraft(projectId, USER, storedDraft())
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '捨棄草稿' }))
  const name = await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(name).toHaveValue('')
  expect(localStorage.getItem(projectItemDraftKey(projectId, USER))).toBeNull()
})

it('問的時候不覆寫舊草稿：還沒選之前儲存空間的內容不變', async () => {
  const first = mount()
  const { projectId } = first
  first.unmount()
  writeProjectItemDraft(projectId, USER, storedDraft('DEMO 舊草稿'))
  mount()
  await screen.findByRole('dialog', { name: '找到暫存的草稿' })
  await new Promise((resolve) => setTimeout(resolve, 700))
  // sleep-sync: 驗證「沒有寫入」——睡過寫入延遲後內容仍是舊草稿。
  expect(
    readProjectItemDraft<{ title: string }>(projectId, USER)?.value.title,
  ).toBe('DEMO 舊草稿')
})

it('別人的、別的專案的、損壞的草稿都不會冒出來', async () => {
  const first = mount()
  const { projectId } = first
  first.unmount()
  writeProjectItemDraft(projectId, 'someone-else', storedDraft('別人的'))
  writeProjectItemDraft('other-project', USER, storedDraft('別專案'))
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(screen.queryByRole('dialog', { name: '找到暫存的草稿' })).toBeNull()
  document.body.innerHTML = ''
  writeProjectItemDraft(projectId, USER, { title: 42, rows: 'x' })
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(screen.queryByRole('dialog', { name: '找到暫存的草稿' })).toBeNull()
})

it('登出清掉草稿：下一個人（或同一人再登入）看不到', async () => {
  const first = mount()
  const { projectId } = first
  first.unmount()
  writeProjectItemDraft(projectId, USER, storedDraft())
  clearProjectItemDrafts()
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(screen.queryByRole('dialog', { name: '找到暫存的草稿' })).toBeNull()
})

it('儲存成功後草稿清掉；修改既有檢查表不會問草稿', async () => {
  const first = mount()
  const { projectId } = first
  first.unmount()
  writeProjectItemDraft(projectId, USER, storedDraft())
  mount({ edit: true })
  await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(screen.queryByRole('dialog', { name: '找到暫存的草稿' })).toBeNull()
  document.body.innerHTML = ''
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '繼續編輯' }))
  await screen.findByDisplayValue('DEMO 暫存檢查表')
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(localStorage.getItem(projectItemDraftKey(projectId, USER))).toBeNull()
})

it('另一個分頁存了較新的草稿：這一頁提示並讓使用者選，選之前兩份都在', async () => {
  const first = mount()
  const { projectId } = first
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    {
      target: { value: '這一頁輸入的' },
    },
  )
  await waitFor(
    () =>
      expect(
        readProjectItemDraft<{ title: string }>(projectId, USER)?.value.title,
      ).toBe('這一頁輸入的'),
    { timeout: 3000 },
  )
  // 另一個分頁（較新）存了別的草稿。
  const other = storedDraft('另一個分頁的')
  await new Promise((resolve) => setTimeout(resolve, 5))
  writeProjectItemDraft(projectId, USER, other)
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: projectItemDraftKey(projectId, USER),
      newValue: localStorage.getItem(projectItemDraftKey(projectId, USER)),
    }),
  )
  expect(await screen.findByText(/另一個分頁有較新的草稿/)).toBeVisible()
  // 這一頁繼續輸入也不覆蓋。
  fireEvent.change(screen.getByLabelText('檢查表名稱', { exact: false }), {
    target: { value: '這一頁又改了' },
  })
  await new Promise((resolve) => setTimeout(resolve, 700))
  // sleep-sync: 驗證「沒有寫入」，睡過寫入延遲後儲存空間仍是另一個分頁的。
  expect(
    readProjectItemDraft<{ title: string }>(projectId, USER)?.value.title,
  ).toBe('另一個分頁的')
  fireEvent.click(screen.getByRole('button', { name: '用另一個分頁的' }))
  expect(await screen.findByDisplayValue('另一個分頁的')).toBeVisible()
  expect(screen.queryByText(/另一個分頁有較新的草稿/)).toBeNull()
})

it('這一頁建立成功時，只清自己那一版；另一個分頁較新的草稿留著', async () => {
  const first = mount()
  const { projectId } = first
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    {
      target: { value: 'DEMO 這一頁建立的' },
    },
  )
  fireEvent.change(
    screen.getByRole('textbox', { name: /檢查項目 新檢查項目/ }),
    {
      target: { value: '外觀' },
    },
  )
  fireEvent.change(screen.getByLabelText(/標準方式 第 1 項/), {
    target: { value: 'none' },
  })
  await waitFor(
    () =>
      expect(
        readProjectItemDraft<{ title: string }>(projectId, USER)?.value.title,
      ).toBe('DEMO 這一頁建立的'),
    { timeout: 3000 },
  )
  // 另一個分頁在這一頁不知道的情況下存了更新的草稿（沒有送出 storage 事件）。
  await new Promise((resolve) => setTimeout(resolve, 5))
  writeProjectItemDraft(projectId, USER, storedDraft('另一個分頁較新的草稿'))
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(
    readProjectItemDraft<{ title: string }>(projectId, USER)?.value.title,
  ).toBe('另一個分頁較新的草稿')
})
