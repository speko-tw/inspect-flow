import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setSheetsTransport } from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import ChecklistEditorPage from './ChecklistEditorPage'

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
function mount(edit = false, permissions = ['project_inspection_item.edit']) {
  const world = mock.controls.world()
  const root = `/projects/${world.project.id}/checklists`
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/checklists/new',
        element: <ChecklistEditorPage viewerPermissions={permissions} />,
      },
      {
        path: '/projects/:projectId/checklists/:checklistId',
        element: <ChecklistEditorPage viewerPermissions={permissions} />,
      },
      { path: root, element: <p>已回檢查表</p> },
    ],
    {
      initialEntries: [
        edit ? `${root}/${world.checklists[0].id}` : `${root}/new`,
      ],
    },
  )
  render(<RouterProvider router={router} />)
  return router
}

it('無編輯權限不讀取資料', () => {
  mount(false, [])
  expect(screen.queryByLabelText('檢查表名稱')).not.toBeInTheDocument()
  expect(mock.controls.calls).toHaveLength(0)
})
it('新建時以資料層儲存預設類型與系統，只有明確儲存才寫入', async () => {
  mount()
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    { target: { value: 'DEMO 測試檢查表' } },
  )
  fireEvent.change(screen.getByLabelText('預設類型（選填）'), {
    target: { value: 'TEST' },
  })
  const select = screen.getByLabelText('預設系統（選填）') as HTMLSelectElement
  fireEvent.change(select, { target: { value: select.options[1].value } })
  fireEvent.change(
    screen.getByRole('textbox', { name: /檢查項目 新檢查項目/ }),
    {
      target: { value: '外觀' },
    },
  )
  fireEvent.change(screen.getByLabelText(/判定 第 1 項/), {
    target: { value: 'none' },
  })
  expect(
    mock.controls.calls.filter((call) => call.id === 'checklists.create'),
  ).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(mock.controls.world().checklists.at(-1)).toMatchObject({
    title: 'DEMO 測試檢查表',
    inspection_type: 'TEST',
    default_system: expect.objectContaining({ name: select.options[1].value }),
  })
})
it('八欄貼上先預覽，有錯不加入，逐格修正後才能帶入', async () => {
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '貼上 Excel 資料' }))
  fireEvent.change(screen.getByLabelText('貼上表格資料內容'), {
    target: {
      value: '開始時間\t亂填\t\t\t1\t\t日期時間\t是',
    },
  })
  expect(screen.getByRole('button', { name: '帶入 1 列' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('第 1 列 判定'), {
    target: { value: '無' },
  })
  expect(screen.getByRole('button', { name: '帶入 1 列' })).toBeEnabled()
  fireEvent.change(screen.getByLabelText('第 1 列 說明'), {
    target: { value: '有"引號"\n與\t換行' },
  })
  fireEvent.click(screen.getByRole('button', { name: '帶入 1 列' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '實測欄（1） 設定' }))
  expect(screen.getByLabelText('型別')).toHaveValue('datetime')
  expect(screen.getByRole('checkbox', { name: '選填' })).toBeChecked()
  expect(screen.getByLabelText('說明 第 1 項')).toHaveValue(
    '有"引號"\n與\t換行',
  )
})
it.each([false, true])(
  '先看未完成張數，再選擇套用 %s；已完成單不變',
  async (apply) => {
    mount(true)
    const world = mock.controls.world()
    const completed = structuredClone(
      world.sheets.filter((s) => s.status === 'COMPLETED'),
    )
    const title = await screen.findByLabelText('檢查表名稱', { exact: false })
    fireEvent.change(title, { target: { value: 'DEMO 修改後名稱' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(/張未完成的查驗單會受影響/),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: '儲存檢查表' }),
    ).toBeEnabled()
    expect(
      mock.controls.calls.filter((call) => call.id === 'checklists.update'),
    ).toHaveLength(0)
    fireEvent.click(
      within(dialog).getByLabelText(
        apply ? '一起更新未完成的查驗單' : '只改檢查表，現有查驗單不動',
      ),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: '儲存檢查表' }))
    await screen.findByText('已回檢查表')
    const call = mock.controls.calls.find(
      (entry) => entry.id === 'checklists.update',
    )!
    expect(call.args.body).toMatchObject({ apply_to_open_sheets: apply })
    expect(world.sheets.filter((s) => s.status === 'COMPLETED')).toEqual(
      completed,
    )
  },
)
it('載入失敗可重試；儲存失敗保留輸入', async () => {
  mock.controls.failNext('systems.list', { status: 503, code: 'server.busy' })
  mount()
  await screen.findByRole('button', { name: '重新讀取' })
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }))
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    { target: { value: '尚未完成' } },
  )
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  await screen.findByText('有尚未儲存的變更')
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(screen.getByLabelText('檢查表名稱', { exact: false })).toHaveValue(
    '尚未完成',
  )
})
it('快速重送只讀一次影響預覽', async () => {
  mock.controls.setLatency(20)
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  await act(async () => {
    const form = screen
      .getByRole('button', { name: '儲存檢查表' })
      .closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
  expect(
    mock.controls.calls.filter(
      (call) => call.id === 'checklists.preview_change',
    ),
  ).toHaveLength(1)
})

it.each([false, true])(
  '標準有變時必須明選重新查核 %s，再送出選擇',
  async (reinspect) => {
    const { checklistsApi } = await import('../../../sheets')
    const record = mock.controls.world().checklists[0]
    vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue({
      completed_sheet_count: 3,
      open_sheets: [
        {
          id: 'demo-open',
          name: '示範未完成單',
          status: 'IN_PROGRESS',
          points: [
            {
              point_id: record.points[0].id,
              change: 'STANDARD',
              has_result: true,
            },
            {
              point_id: record.points[1].id,
              change: 'STRUCTURAL',
              has_result: true,
            },
          ],
        },
      ],
    })
    mount(true)
    await screen.findByLabelText('檢查表名稱', { exact: false })
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByLabelText('一起更新未完成的查驗單'))
    const save = within(dialog).getByRole('button', { name: '儲存檢查表' })
    expect(save).toBeDisabled()
    expect(
      within(dialog).getByText(/實測欄、單位或照片張數有變的項目一律重新查核/),
    ).toBeInTheDocument()
    fireEvent.click(
      within(dialog).getByLabelText(
        reinspect
          ? '重新查核，舊結果、照片與草稿留作歷史'
          : '保留結果，只更新標準值',
      ),
    )
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await screen.findByText('已回檢查表')
    expect(
      mock.controls.calls.find((call) => call.id === 'checklists.update')!.args
        .body,
    ).toMatchObject({ apply_to_open_sheets: true, reinspect })
  },
)
it('儲存失敗可繼續編輯再試，內容不丟失', async () => {
  mount()
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    { target: { value: 'DEMO 保留輸入' } },
  )
  fireEvent.change(
    screen.getByRole('textbox', { name: /檢查項目 新檢查項目/ }),
    {
      target: { value: '外觀' },
    },
  )
  fireEvent.change(screen.getByLabelText(/判定 第 1 項/), {
    target: { value: 'none' },
  })
  mock.controls.failNext('checklists.create', {
    status: 503,
    code: 'server.busy',
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText(/尚未儲存/)
  expect(screen.getByLabelText('檢查表名稱', { exact: false })).toHaveValue(
    'DEMO 保留輸入',
  )
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
})
