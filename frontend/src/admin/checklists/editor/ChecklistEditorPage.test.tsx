import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { CurrentUserProvider } from '../../../auth/useCurrentUser'
import { currentUserFixture } from '../../../testing/contractFixtures'
import { waitForFocus } from '../../../testing/focus'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  setSheetsTransport,
  SheetsApiError,
  SheetsTimeoutError,
} from '../../../sheets'
import { expectImeEnterIgnored } from '../../../testing/submitGuard'
import ProjectSectionShell, {
  useProjectBreadcrumbLabel,
} from '../../projectHome/ProjectSectionShell'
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
function mount(
  edit = false,
  permissions = ['project_inspection_item.edit'],
  history = false,
) {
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
      { path: '/before', element: <p>DEMO 上一頁來源</p> },
    ],
    {
      initialEntries: [
        ...(history ? ['/before'] : []),
        edit ? `${root}/${world.checklists[0].id}` : `${root}/new`,
      ],
    },
  )
  render(
    <CurrentUserProvider
      value={{ user: currentUserFixture(), clear: vi.fn() }}
    >
      <RouterProvider router={router} />
    </CurrentUserProvider>,
  )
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
    // 預覽是假的，所以 token 也是假的：儲存也用假的，只驗證送出的選擇。
    const update = vi
      .spyOn(checklistsApi, 'update')
      .mockResolvedValue(
        {} as Awaited<ReturnType<typeof checklistsApi.update>>,
      )
    vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue({
      preview_token: 'demo-token',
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
    expect(update.mock.calls[0][2]).toMatchObject({
      apply_to_open_sheets: true,
      reinspect,
    })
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

it('編輯列更多操作一次只開一個，Escape 與點外面會關閉', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const menus = [...document.querySelectorAll('details.checklist-row-menu')]
  expect(menus.length).toBeGreaterThan(1)
  const first = menus[0]
  const second = menus[1]
  fireEvent.click(first.querySelector('summary')!)
  await waitFor(() => expect(first).toHaveAttribute('open'))
  fireEvent.click(second.querySelector('summary')!)
  await waitFor(() => {
    expect(first).not.toHaveAttribute('open')
    expect(second).toHaveAttribute('open')
  })
  const summary = second.querySelector('summary')!
  const menuItem = second.querySelector('button')!
  menuItem.focus()
  fireEvent.keyDown(menuItem, { key: 'Escape' })
  await waitFor(() => expect(second).not.toHaveAttribute('open'))
  await waitForFocus(summary)
  const outside = await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(second.querySelector('summary')!)
  await waitFor(() => expect(second).toHaveAttribute('open'))
  outside.focus()
  await waitForFocus(outside)
  fireEvent.keyDown(outside, { key: 'Escape' })
  await waitFor(() => expect(second).toHaveAttribute('open'))
  await waitForFocus(outside)
  fireEvent.pointerDown(document.body)
  await waitFor(() => expect(second).not.toHaveAttribute('open'))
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
    preview_token: 'demo-token',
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
    preview_token: 'demo-token',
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

// ── preview_token、content_version（後端契約）──
type ChangeKind = 'TEXT_ONLY' | 'STANDARD' | 'STRUCTURAL' | 'REMOVED' | 'ADDED'
const open = (id: string, change: ChangeKind = 'TEXT_ONLY') => ({
  id,
  name: `示範單 ${id}`,
  status: 'IN_PROGRESS' as const,
  points: [{ point_id: 'p', change, has_result: false }],
})
function previewOf(
  token = 'demo-token',
  openSheets = [open('a')],
  draftCount?: number,
) {
  return {
    preview_token: token,
    completed_sheet_count: 2,
    open_sheets: openSheets,
    ...(draftCount === undefined ? {} : { draft_count: draftCount }),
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
  expect(update.mock.calls[0][2]).toMatchObject({
    preview_token: 'tok-1',
    content_version: expect.any(String),
  })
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

it('token 過期（409）：什麼都沒存，重取影響請使用者再看一次，再存用新 token', async () => {
  const { checklistsApi, SheetsApiError } = await import('../../../sheets')
  const preview = vi
    .spyOn(checklistsApi, 'previewChange')
    .mockResolvedValueOnce(previewOf('old'))
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockRejectedValueOnce(
      new SheetsApiError(
        409,
        'project_inspection_item.preview_stale',
        previewOf('new', [open('a'), open('b')]),
      ),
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
  // 409 的 details 就是新的影響預覽，不必再算一次。
  expect(preview).toHaveBeenCalledTimes(1)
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
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValueOnce(
    previewOf('old', []),
  )
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockRejectedValueOnce(
      new SheetsApiError(
        409,
        'project_inspection_item.preview_stale',
        previewOf('new', []),
      ),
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

// ── 審查修正（T22FIX）：別人先改、逾時、麵包屑、返回、停用不用紅、離開保護、輸入法 ──

it('「← 返回檢查表」是按鈕式的返回連結，不是「回檢查表」小連結', async () => {
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const back = screen.getByRole('link', { name: '返回檢查表' })
  expect(back).toHaveClass('back-link')
  expect(screen.queryByRole('link', { name: /^← 回檢查表$/ })).toBeNull()
})

it('麵包屑最後一層是這張檢查表的名稱，「檢查表」變成可點的上一層', () => {
  function Page() {
    useProjectBreadcrumbLabel('吊架施工檢查表')
    return <p>頁面</p>
  }
  render(
    <MemoryRouter>
      <ProjectSectionShell
        project={{ project_code: 'DEMO-001', name: '示範工程' }}
        projectId="p1"
        activeSection="checklists"
        viewerPermissions={['project.read']}
      >
        <Page />
      </ProjectSectionShell>
    </MemoryRouter>,
  )
  const crumbs = within(screen.getByRole('navigation', { name: '麵包屑' }))
  expect(crumbs.getByRole('link', { name: '檢查表' })).toHaveAttribute(
    'href',
    '/projects/p1/checklists',
  )
  expect(crumbs.getByText('吊架施工檢查表')).toHaveAttribute(
    'aria-current',
    'page',
  )
})

it('停用是可恢復的動作：按鈕與確認鈕都不是紅色，只有刪除用紅色', async () => {
  mount(true)
  const stop = await screen.findByRole('button', { name: '停用這張檢查表' })
  expect(stop.className).not.toMatch(/danger/)
  expect(
    screen.getByRole('button', { name: '刪除這張檢查表' }).className,
  ).toMatch(/danger/)
  fireEvent.click(stop)
  const confirm = await screen.findByRole('button', { name: '確認停用' })
  expect(confirm.className).not.toMatch(/danger/)
  expect(confirm).toHaveClass('btn-primary')
})

it('有改動時離開要先確認；選「繼續編輯」輸入還在', async () => {
  mount(true)
  const name = (await screen.findByLabelText('檢查表名稱', {
    exact: false,
  })) as HTMLInputElement
  fireEvent.change(name, { target: { value: '改過還沒存' } })
  fireEvent.click(screen.getByRole('link', { name: '返回檢查表' }))
  const leave = await screen.findByRole('group', { name: '有尚未儲存的變更' })
  expect(leave).toHaveTextContent('離開後')
  fireEvent.click(within(leave).getByRole('button', { name: '繼續編輯' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('group', { name: '有尚未儲存的變更' }),
    ).toBeNull(),
  )
  expect(name).toHaveValue('改過還沒存')
  expect(screen.queryByText('已回檢查表')).toBeNull()
})

it('輸入法選字中的 Enter 不會送出表單', async () => {
  const { checklistsApi } = await import('../../../sheets')
  const preview = vi.spyOn(checklistsApi, 'previewChange')
  mount(true)
  const name = await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.change(name, { target: { value: '新版名稱' } })
  expectImeEnterIgnored(name)
  expect(preview).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('儲存逾時：不說沒存，只說還不確定；再確認時已經存到就回清單', async () => {
  const { checklistsApi } = await import('../../../sheets')
  const real = checklistsApi.update
  vi.spyOn(checklistsApi, 'update').mockImplementation(async (...args) => {
    // 伺服器其實存了，只是回應沒回來。
    await real(...args)
    throw new SheetsTimeoutError('PATCH')
  })
  mount(true)
  fireEvent.change(
    await screen.findByLabelText('檢查表名稱', { exact: false }),
    { target: { value: '逾時前已存的名稱' } },
  )
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  expect(await screen.findByText(/還不確定有沒有存到/)).toBeVisible()
  expect(screen.queryByText(/尚未儲存|沒有儲存|這次沒有存到/)).toBeNull()
  // 不確定時不能直接再送一次（可能重複寫入）。
  expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '再確認一次' }))
  await screen.findByText('已回檢查表')
})

it('儲存逾時後重新確認發現沒存到：講清楚沒存、內容還在、可以再存', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue({
    preview_token: 'demo-token',
    completed_sheet_count: 0,
    open_sheets: [],
  })
  vi.spyOn(checklistsApi, 'update').mockRejectedValueOnce(
    new SheetsTimeoutError('PATCH'),
  )
  mount(true)
  const name = (await screen.findByLabelText('檢查表名稱', {
    exact: false,
  })) as HTMLInputElement
  fireEvent.change(name, { target: { value: '還沒存到的名稱' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  fireEvent.click(await screen.findByRole('button', { name: '再確認一次' }))
  expect(await screen.findByText(/這次沒有存到/)).toBeVisible()
  expect(name).toHaveValue('還沒存到的名稱')
  expect(screen.getByRole('button', { name: '儲存檢查表' })).toBeEnabled()
})

it('別人先改過：我填的都留著，並排列出差異，選完才合成、不靜默覆寫', async () => {
  const { checklistsApi } = await import('../../../sheets')
  const update = vi.spyOn(checklistsApi, 'update')
  mount(true)
  const name = (await screen.findByLabelText('檢查表名稱', {
    exact: false,
  })) as HTMLInputElement
  const original = name.value
  // 我開著編輯的時候，另一個人把名稱改了（伺服器現況）。
  mock.controls.world().checklists[0].title = '對方改的名稱'
  fireEvent.change(name, { target: { value: '我改的名稱' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const panel = within(await screen.findByTestId('checklist-conflict'))
  expect(panel.getByText('其他人剛才改過這張檢查表')).toBeVisible()
  const grid = panel.getByRole('group', { name: '兩份檢查表內容' })
  expect(grid).toHaveTextContent('對方改的名稱')
  expect(grid).toHaveTextContent('我改的名稱')
  // 兩邊都改了名稱：一定要自己選，沒選前不能合成。
  expect(panel.getByRole('button', { name: /還有 1 項沒選/ })).toBeDisabled()
  expect(update).not.toHaveBeenCalled()
  expect(name).toHaveValue('我改的名稱') // 我填的還在
  fireEvent.click(panel.getByLabelText('用對方的'))
  fireEvent.click(panel.getByRole('button', { name: '照上面的選擇合成' }))
  expect(name).toHaveValue('對方改的名稱')
  expect(screen.getByText(/已照你的選擇合成，內容還沒存/)).toBeVisible()
  expect(update).not.toHaveBeenCalled()
  expect(original).not.toBe('對方改的名稱')
})

it('別人先改過：整張保留我的，之後存的是我的內容（明確選擇，不是被蓋掉）', async () => {
  mount(true)
  const name = await screen.findByLabelText('檢查表名稱', { exact: false })
  mock.controls.world().checklists[0].title = '對方改的名稱'
  fireEvent.change(name, { target: { value: '我改的名稱' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const panel = within(await screen.findByTestId('checklist-conflict'))
  fireEvent.click(panel.getByRole('button', { name: '整張保留我的' }))
  expect(name).toHaveValue('我改的名稱')
  // 合成後換了內容版本，這次預覽與儲存都不會再被擋。
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  expect(mock.controls.world().checklists[0].title).toBe('我改的名稱')
})

it('伺服器回 409 changed：同樣不存，列出差異（內容版本不符）', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue({
    preview_token: 'demo-token',
    completed_sheet_count: 0,
    open_sheets: [],
  })
  const update = vi
    .spyOn(checklistsApi, 'update')
    .mockImplementationOnce(async () => {
      // 預覽之後、儲存之前，對方剛好存了。
      mock.controls.world().checklists[0].title = '對方剛存的名稱'
      throw new SheetsApiError(409, 'project_inspection_item.changed', {
        content_version: 'newer',
        updated_by: { id: 'u-an', name_zh: '小安' },
        updated_at: '2026-12-27T00:00:00Z',
      })
    })
  mount(true)
  const name = await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.change(name, { target: { value: '我的名稱' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const panel = within(await screen.findByTestId('checklist-conflict'))
  expect(panel.getByText('小安剛才改過這張檢查表')).toBeVisible()
  expect(
    panel.getByRole('group', { name: '兩份檢查表內容' }),
  ).toHaveTextContent('對方剛存的名稱')
  expect(update).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('已回檢查表')).toBeNull()
  expect(name).toHaveValue('我的名稱')
})

it('預覽框明講會清掉幾項暫存草稿（有才顯示）', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue(
    previewOf('t', [open('a', 'STRUCTURAL')], 3),
  )
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText(/3 項暫存草稿/)).toBeVisible()
})

it('沒有暫存草稿時不提草稿', async () => {
  const { checklistsApi } = await import('../../../sheets')
  vi.spyOn(checklistsApi, 'previewChange').mockResolvedValue(
    previewOf('t', [open('a')], 0),
  )
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.queryByText(/暫存草稿/)).toBeNull()
})

it('預覽與儲存送的是同一份內容：新欄位的 client_id 不變（否則數值標準會誤報過期）', async () => {
  const { checklistsApi } = await import('../../../sheets')
  const preview = vi.spyOn(checklistsApi, 'previewChange')
  const update = vi.spyOn(checklistsApi, 'update')
  mount(true)
  const nameField = await screen.findByLabelText('檢查表名稱', {
    exact: false,
  })
  // 等資料載入完（名稱有值）才數列數；載入前的列數會讓下面的標籤落空。
  await waitFor(() => expect(nameField).not.toHaveValue(''))
  // 新增一列帶數值標準的項目（會產生新的實測欄與 client_id）。
  fireEvent.click(screen.getByRole('button', { name: '＋ 加一個檢查項目' }))
  const n = screen.getAllByLabelText(/^檢查項目 第 \d+ 項$/).length
  const at = (name: string) => screen.getByLabelText(`${name} 第 ${n} 項`)
  fireEvent.change(at('檢查項目'), { target: { value: '新增的數值項目' } })
  fireEvent.change(at('怎麼記錄'), { target: { value: 'number' } })
  fireEvent.change(at('標準方式'), { target: { value: 'numeric' } })
  fireEvent.change(at('標準'), { target: { value: '≥ 2' } })
  fireEvent.change(at('單位'), { target: { value: 'mm' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByLabelText('只改檢查表，現有查驗單不動'))
  fireEvent.click(dialog.getByRole('button', { name: '儲存檢查表' }))
  await screen.findByText('已回檢查表')
  const previewed = preview.mock.calls[0][2].inspection_points
  const saved = update.mock.calls[0][2].inspection_points
  expect(saved).toEqual(previewed)
  const added = saved!.find((point) => point.title === '新增的數值項目')!
  const field = added.measurement_fields![0]
  expect(field.client_id).toBeTruthy()
  expect(added.numeric_standard?.measurement_field_client_id).toBe(
    field.client_id,
  )
})

it('項目名稱欄在輸入法選字期間（compositionstart 之後）按 Enter：取消預設動作，不換欄也不送出', async () => {
  const { checklistsApi } = await import('../../../sheets')
  const preview = vi.spyOn(checklistsApi, 'previewChange')
  mount(true)
  await screen.findByLabelText('檢查表名稱', { exact: false })
  const title = screen.getByLabelText('檢查項目 第 1 項')
  title.focus()
  fireEvent.compositionStart(title)
  // fireEvent 回傳 false 代表預設動作被取消（真實瀏覽器就不會隱含送出）。
  expect(fireEvent.keyDown(title, { key: 'Enter' })).toBe(false)
  expect(document.activeElement).toBe(title)
  expect(preview).not.toHaveBeenCalled()
  fireEvent.compositionEnd(title)
})

it.each([false, true])(
  '儲存成功取代編輯歷程，瀏覽器上一頁不回已送出的表單（修改=%s）',
  async (edit) => {
    const router = mount(edit, ['project_inspection_item.edit'], true)
    fireEvent.change(
      await screen.findByLabelText('檢查表名稱', { exact: false }),
      { target: { value: 'DEMO 儲存歷程' } },
    )
    if (!edit) {
      fireEvent.change(
        screen.getByRole('textbox', { name: /檢查項目 新檢查項目/ }),
        { target: { value: 'DEMO 檢查項目' } },
      )
    }
    fireEvent.click(screen.getByRole('button', { name: '儲存檢查表' }))
    if (edit) {
      const dialog = await screen.findByRole('dialog')
      fireEvent.click(
        within(dialog).getByLabelText('只改檢查表，現有查驗單不動'),
      )
      fireEvent.click(
        within(dialog).getByRole('button', {
          name: '儲存檢查表',
        }),
      )
    }
    await screen.findByText('已回檢查表')
    await act(async () => {
      await router.navigate(-1)
    })
    expect(await screen.findByText('DEMO 上一頁來源')).toBeVisible()
    expect(screen.queryByLabelText('檢查表名稱', { exact: false })).toBeNull()
  },
)
