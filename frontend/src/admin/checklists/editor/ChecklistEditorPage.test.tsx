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
  expect(screen.getByLabelText('預設類型（選填）')).toHaveValue('INTAKE')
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
  fireEvent.change(screen.getByLabelText(/標準方式 第 1 項/), {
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
  fireEvent.click(screen.getByRole('button', { name: '貼上' }))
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
  fireEvent.click(screen.getByRole('button', { name: '實測 1 欄' }))
  expect(screen.getByLabelText('怎麼記錄', { exact: true })).toHaveValue(
    'datetime',
  )
  expect(screen.getByRole('checkbox', { name: '選填' })).toBeChecked()
  expect(screen.getByLabelText('說明（選填） 第 1 項')).toHaveValue(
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
    ).toBeDisabled()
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
  fireEvent.change(screen.getByLabelText(/標準方式 第 1 項/), {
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

it('列內實測入口展開在同一項目，排序與複製移除同一組', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(
    screen.queryByLabelText('怎麼記錄', { exact: true }),
  ).not.toBeInTheDocument()
  const group = screen.getByRole('group', { name: '第 1 項操作' })
  expect(within(group).getAllByRole('button')).toHaveLength(4)
  expect(
    within(group).getByRole('button', { name: '上移第 1 項' }),
  ).toBeDisabled()
  const toggle = screen.getAllByRole('button', { name: /實測 \d+ 欄/ })[0]
  const owner = toggle.closest('article, tr')!
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(
    owner.tagName === 'TR' ? owner.nextElementSibling : owner,
  ).toContainElement(panel)
  fireEvent.click(toggle)
  expect(
    document.getElementById(toggle.getAttribute('aria-controls')!),
  ).toBeNull()
})

it.each(['text', 'number', 'datetime'])(
  '怎麼記錄 %s 對應實測型別，保留獨立標準設定',
  async (type) => {
    mount()
    await screen.findByLabelText('檢查表名稱', { exact: false })
    fireEvent.change(screen.getByLabelText(/檢查項目 新檢查項目/), {
      target: { value: 'DEMO 記錄項目' },
    })
    fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
      target: { value: type },
    })
    expect(screen.getByLabelText('標準方式 第 1 項')).toHaveValue('none')
    fireEvent.click(screen.getByRole('button', { name: '實測 1 欄' }))
    expect(screen.getByLabelText('怎麼記錄', { exact: true })).toHaveValue(
      type,
    )
    if (type === 'number') {
      fireEvent.change(screen.getByLabelText('單位 第 1 項'), {
        target: { value: 'm' },
      })
      expect(
        screen.getByLabelText('單位', {
          exact: false,
          selector: '[id^="measurement-"]',
        }),
      ).toHaveValue('m')
    }
  },
)

it('使用張數、來源、影響提示與停用確認；使用過不能刪除', async () => {
  mount(true)
  await screen.findByText('本專案自建')
  expect(screen.getByText(/已有 .* 張查驗單用到這張表/)).toHaveTextContent(
    /會問你要不要一起更新.*已完成的單永遠留著開單當時的項目/,
  )
  expect(screen.getByRole('button', { name: '刪除這張檢查表' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '停用這張檢查表' }))
  expect(
    mock.controls.calls.filter((c) => c.id === 'checklists.deactivate'),
  ).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: '確認停用' }))
  await screen.findByText('已回檢查表')
  expect(mock.controls.world().checklists[0].is_active).toBe(false)
})

it('未使用的表刪除前顯示後果；失敗保留內容，可取消再重試', async () => {
  const world = mock.controls.world()
  world.sheets = world.sheets.filter(
    (s) => s.checklist.id !== world.checklists[0].id,
  )
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const remove = screen.getByRole('button', { name: '刪除這張檢查表' })
  expect(remove).toBeEnabled()
  fireEvent.click(remove)
  expect(
    screen.getByText('這張檢查表未被任何查驗單用過。刪除後無法復原。'),
  ).toBeInTheDocument()
  mock.controls.failNext('checklists.delete', {
    status: 503,
    code: 'server.busy',
  })
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: '確認刪除',
      }),
    ).toBeEnabled(),
  )
  expect(world.checklists[0]).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
  await screen.findByText('已回檢查表')
})

it('恢復入口依資料呈現，確認前不改狀態', async () => {
  const record = mock.controls.world().checklists[0]
  record.is_active = false
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '恢復這張檢查表' }))
  expect(record.is_active).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '確認恢復' }))
  await screen.findByText('已回檢查表')
  expect(record.is_active).toBe(true)
})

it('複製、上下移與移除不丟其他項目的內容', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const original = (
    screen.getByLabelText('檢查項目 第 2 項') as HTMLInputElement
  ).value
  fireEvent.click(screen.getByRole('button', { name: '複製第 2 項' }))
  expect(screen.getByLabelText('檢查項目 第 3 項')).toHaveValue(original)
  fireEvent.click(screen.getByRole('button', { name: '上移第 3 項' }))
  expect(screen.getByLabelText('檢查項目 第 2 項')).toHaveValue(original)
  fireEvent.click(screen.getByRole('button', { name: '移除第 2 項' }))
  expect(screen.getByLabelText('檢查項目 第 2 項')).toHaveValue(original)
})

it('實測欄錯誤會展開並聚焦，修正時保持展開', async () => {
  mount()
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', {
      exact: false,
    }),
    { target: { value: 'DEMO 數值表' } },
  )
  fireEvent.change(screen.getByLabelText(/檢查項目 新檢查項目/), {
    target: { value: '長度' },
  })
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'number' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const unit = screen.getByLabelText('單位', {
    exact: false,
    selector: '[id^="measurement-"]',
  })
  expect(unit).toHaveFocus()
  fireEvent.change(unit, { target: { value: 'cm' } })
  expect(unit).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '實測 1 欄' })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
})

it('停用表單須先恢復，仍保留恢復入口', async () => {
  mock.controls.world().checklists[0].is_active = false
  mount(true)
  expect(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
  ).toBeDisabled()
  expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
  expect(screen.getByText(/檢查表已停用，請先恢復/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '恢復這張檢查表' })).toBeEnabled()
})
it('改選沒有代碼的系統不沿用原代碼', async () => {
  const { systemsApi } = await import('../../../sheets')
  const world = mock.controls.world()
  world.checklists[0].default_system = { name: '原系統', code: 'OLD' }
  vi.spyOn(systemsApi, 'list').mockResolvedValue({
    items: [{ name: '無代碼系統', code: null, source: 'PROJECT' }],
  })
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.change(screen.getByLabelText('預設系統（選填）'), {
    target: { value: '無代碼系統' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByRole('dialog')
  const call = mock.controls.calls.find(
    (c) => c.id === 'checklists.preview_change',
  )!
  expect(call.args.body).toMatchObject({
    default_system: { name: '無代碼系統', code: null },
  })
})
it('選過重查再改為不套用時不送 reinspect', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue({
    completed_sheet_count: 0,
    open_sheets: [
      {
        id: 'open',
        name: '示範單',
        status: 'IN_PROGRESS',
        points: [{ point_id: 'point', change: 'STANDARD', has_result: true }],
      },
    ],
  })
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockResolvedValue({} as Awaited<ReturnType<typeof checklistsApi.update>>)
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('一起更新未完成的查驗單'))
  fireEvent.click(dialog.getByLabelText('保留結果，只更新標準值'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(update.mock.calls[0][2]).not.toHaveProperty('reinspect')
})
it.each([
  ['inactive_name', 'checklist-name', '同名檢查表已停用'],
  ['inactive', 'checklist-name', '檢查表已停用'],
  ['structure_locked', 'checklist-points', '實測欄或項目結構有變'],
  ['points_required', 'checklist-points', '請至少填寫一個檢查項目'],
])('伺服器 %s 錯誤就地顯示並保留輸入', async (code, id, message) => {
  mock.controls.failNext('checklists.preview_change', {
    status: 422,
    code: `project_inspection_item.${code}`,
  })
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await waitFor(() =>
    expect(document.getElementById(`${id}-error`)).toHaveTextContent(message),
  )
  expect(mock.controls.calls.some((c) => c.id === 'checklists.update')).toBe(
    false,
  )
})
it('上移到首項後焦點留在同一項可用的移動按鈕', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const button = screen.getByRole('button', { name: '上移第 2 項' })
  button.focus()
  fireEvent.click(button)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '下移第 1 項' })).toHaveFocus(),
  )
})
it('卡片模式第二項標準方式 Enter 前進同一張卡', async () => {
  const point = mock.controls.world().checklists[0].points[1]
  point.numeric_standard = null
  point.text_standard = null
  localStorage.setItem('inspect-flow:project-item-grid-mode', 'strip')
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const select = screen.getByLabelText('標準方式 第 2 項')
  select.focus()
  fireEvent.keyDown(select, { key: 'Enter' })
  expect(select.closest('article')).toContainElement(
    document.activeElement as HTMLElement,
  )
  expect(document.activeElement).not.toBe(select)
})
it('記錄方式清除實測資料前保留內容並就地確認', async () => {
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.change(screen.getByLabelText(/檢查項目 新檢查項目/), {
    target: { value: 'DEMO 內容' },
  })
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'datetime' },
  })
  fireEvent.click(screen.getByRole('button', { name: '實測 1 欄' }))
  fireEvent.change(screen.getByLabelText('日期用途（選填）'), {
    target: { value: 'START' },
  })
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'judge' },
  })
  expect(screen.getByLabelText('日期用途（選填）')).toHaveValue('START')
  fireEvent.click(screen.getByRole('button', { name: '保留原設定' }))
  expect(screen.getByLabelText('日期用途（選填）')).toHaveValue('START')
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'judge' },
  })
  fireEvent.click(screen.getByRole('button', { name: '確認切換並清除' }))
  expect(screen.queryByLabelText('日期用途（選填）')).not.toBeInTheDocument()
})
it('實測欄型別切換須先確認才清除單位', async () => {
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.change(screen.getByLabelText(/檢查項目 新檢查項目/), {
    target: { value: 'DEMO 長度' },
  })
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'number' },
  })
  fireEvent.change(screen.getByLabelText('單位 第 1 項'), {
    target: { value: 'm' },
  })
  fireEvent.click(screen.getByRole('button', { name: '實測 1 欄' }))
  fireEvent.change(screen.getByLabelText('怎麼記錄', { exact: true }), {
    target: { value: 'text' },
  })
  expect(screen.getByLabelText('單位 第 1 項')).toHaveValue('m')
  fireEvent.click(screen.getByRole('button', { name: '確認切換並清除' }))
  expect(screen.getByLabelText('怎麼記錄', { exact: true })).toHaveValue(
    'text',
  )
})
it('切換標準前先確認，取消保留既有標準', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const select = screen.getByLabelText('標準方式 第 2 項')
  fireEvent.change(select, { target: { value: 'none' } })
  expect(select).not.toHaveValue('none')
  fireEvent.click(screen.getByRole('button', { name: '保留原設定' }))
  expect(select).not.toHaveValue('none')
})
it('危險區使用共用元件，說明緊接刪除按鈕', async () => {
  mount(true)
  const section = (
    await screen.findByRole('heading', { name: '弄錯了？' })
  ).closest('section')!
  expect(within(section).getByRole('list')).toBeInTheDocument()
  const remove = screen.getByRole('button', { name: '刪除這張檢查表' })
  expect(remove.closest('li')).toHaveTextContent('不能刪除')
})
it('說明位於卡片中，名稱提示與預設說明分區', async () => {
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  expect(
    screen
      .getByText('說明（選填）', { selector: 'summary' })
      .closest('details')?.parentElement?.className,
  ).toMatch(/card/i)
  expect(
    screen.getByText('預設值只在開單時帶入，開單時可以改。').parentElement,
  ).toHaveClass('checklist-default-section')
})

it.each(['CLOSED', 'ARCHIVED'] as const)(
  '專案 %s 唯讀且不讀取編輯資料',
  async (state) => {
    const { ProjectLifecycleContext } =
      await import('../../projectHome/ProjectSectionShell')
    const router = createMemoryRouter([
      {
        path: '/',
        element: (
          <ProjectLifecycleContext.Provider value={state}>
            <ChecklistEditorPage
              viewerPermissions={['project_inspection_item.edit']}
            />
          </ProjectLifecycleContext.Provider>
        ),
      },
    ])
    render(<RouterProvider router={router} />)
    expect(screen.getByText(/專案目前唯讀/)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '儲存檢查表' }),
    ).not.toBeInTheDocument()
    expect(mock.controls.calls).toHaveLength(0)
  },
)

it('既有項目重排的預覽與儲存都送回原 id', async () => {
  const { checklistsApi } = await import('../../../sheets')
  const points = mock.controls.world().checklists[0].points
  const ids = points.map((point) => point.id)
  const preview = vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue({
    completed_sheet_count: 0,
    open_sheets: [],
  })
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockResolvedValue({} as Awaited<ReturnType<typeof checklistsApi.update>>)
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '上移第 2 項' }))
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  const expected = [ids[1], ids[0], ...ids.slice(2)]
  for (const spy of [preview, update]) {
    expect(
      spy.mock.calls[0][2].inspection_points!.map((p) => Reflect.get(p, 'id')),
    ).toEqual(expected)
  }
})
it('儲存競態發現停用時關閉套用框並停用表單', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  mock.controls.failNext('checklists.update', {
    status: 409,
    code: 'project_inspection_item.inactive',
  })
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
  expect(screen.getByLabelText('檢查表名稱', { exact: false })).toBeDisabled()
  expect(screen.getByRole('button', { name: '恢復這張檢查表' })).toBeEnabled()
})

it('切換確認期間修改名稱，確認後保留最新輸入', async () => {
  mount()
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.change(screen.getByLabelText(/檢查項目 新檢查項目/), {
    target: { value: '原名稱' },
  })
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'text' },
  })
  fireEvent.change(screen.getByLabelText('怎麼記錄 第 1 項'), {
    target: { value: 'judge' },
  })
  fireEvent.change(screen.getByLabelText('檢查項目 第 1 項'), {
    target: { value: '最新名稱' },
  })
  fireEvent.click(screen.getByRole('button', { name: '確認切換並清除' }))
  expect(screen.getByLabelText('檢查項目 第 1 項')).toHaveValue('最新名稱')
})
it('套用儲存的欄位錯誤收起確認框並就地提示', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  mock.controls.failNext('checklists.update', {
    status: 422,
    code: 'project_inspection_item.structure_locked',
  })
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
  expect(document.getElementById('checklist-points-error')).toHaveTextContent(
    '實測欄或項目結構有變',
  )
})

// ── preview_token（預留）：後端補上契約前，有給就帶、沒給就不帶 ──
type ChangeKind = 'TEXT_ONLY' | 'STANDARD' | 'STRUCTURAL' | 'REMOVED' | 'ADDED'
const open = (id: string, change: ChangeKind = 'TEXT_ONLY') => ({
  id,
  name: `示範單 ${id}`,
  status: 'IN_PROGRESS' as const,
  points: [{ point_id: 'p', change, has_result: false }],
})
function previewOf(token?: string, openSheets = [open('a')]) {
  return {
    completed_sheet_count: 2,
    open_sheets: openSheets,
    ...(token ? { preview_token: token } : {}),
  } as Awaited<
    ReturnType<
      (typeof import('../../../sheets'))['checklistsApi']['previewChange']
    >
  >
}

it('預覽附的 token 在選完套用範圍後原樣帶進儲存', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue(
    previewOf('tok-1'),
  )
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockResolvedValue({} as Awaited<ReturnType<typeof checklistsApi.update>>)
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(update.mock.calls[0][2]).toMatchObject({ preview_token: 'tok-1' })
})

it('沒有影響任何單的修改也帶 token，直接儲存', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue(
    previewOf('tok-2', []),
  )
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockResolvedValue({} as Awaited<ReturnType<typeof checklistsApi.update>>)
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(update.mock.calls[0][2]).toMatchObject({ preview_token: 'tok-2' })
})

it('後端還沒給 token 時照舊儲存，不送空的 preview_token', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue(previewOf())
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockResolvedValue({} as Awaited<ReturnType<typeof checklistsApi.update>>)
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(update.mock.calls[0][2]).not.toHaveProperty('preview_token')
})

it('token 過期（409）：什麼都沒存，重取影響請使用者再看一次，再存用新 token', async () => {
  const { checklistsApi, SheetsApiError } = await import('../../../sheets')
  const preview = vi
    .spyOn(checklistsApi, 'previewChange')
    .mockResolvedValueOnce(previewOf('old'))
    .mockResolvedValueOnce(previewOf('new', [open('a'), open('b')]))
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockRejectedValueOnce(
      new SheetsApiError(409, 'project_inspection_item.preview_stale'),
    )
    .mockResolvedValueOnce(
      {} as Awaited<ReturnType<typeof checklistsApi.update>>,
    )
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  let dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText(/有 1 張未完成的查驗單會受影響/)).toBeVisible()
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  // 影響已重算（變成 2 張），沒有導回清單，也沒有沿用舊的選擇。
  await waitFor(() =>
    expect(screen.getByText(/有 2 張未完成的查驗單會受影響/)).toBeVisible(),
  )
  expect(preview).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('已回檢查表')).toBeNull()
  expect(screen.getByText(/剛剛有變動，影響範圍已重新計算/)).toBeVisible()
  dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(update.mock.calls[1][2]).toMatchObject({ preview_token: 'new' })
})

it('token 過期且新的影響已不含未完成單：回到表單提醒，再按儲存才會存', async () => {
  const { checklistsApi, SheetsApiError } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange')
    .mockResolvedValueOnce(previewOf('old', []))
    .mockResolvedValueOnce(previewOf('new', []))
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockRejectedValueOnce(
      new SheetsApiError(409, 'project_inspection_item.preview_stale'),
    )
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  expect(await screen.findByText(/剛剛有變動/)).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(update).toHaveBeenCalledTimes(1)
})

it('套用框先列出每一種變動影響幾張單；複製、移除是有文字的按鈕', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue(
    previewOf(undefined, [open('a'), open('b', 'STRUCTURAL')]),
  )
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const group = screen.getByRole('group', { name: '第 1 項操作' })
  expect(
    within(group).getByRole('button', { name: '複製第 1 項' }),
  ).toHaveTextContent('複製')
  expect(
    within(group).getByRole('button', { name: '移除第 1 項' }),
  ).toHaveTextContent('移除')
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  const summary = dialog.getByRole('list', { name: '這次修改的影響' })
  expect(summary).toHaveTextContent('文字更新，保留結果與照片：1 張')
  expect(summary).toHaveTextContent(
    '實測欄、單位或照片需求變動，一律重新查核：1 張',
  )
})
