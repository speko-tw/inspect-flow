import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router'

import { setSheetsTransport, SheetsTimeoutError } from '../../../sheets'
import { createMockSheets, PROJECT_ID } from '../../../sheets/mock'
import { ProjectLifecycleContext } from '../../projectHome/ProjectSectionShell'
import { waitForFocus } from '../../../testing/focus'
import ChecklistsPage from './ChecklistsPage'
import ChecklistLibraryPage from './ChecklistLibraryPage'

let mock: ReturnType<typeof createMockSheets>
let restore: () => void
const permissions = ['project_inspection_item.edit']

beforeEach(() => {
  mock = createMockSheets({ role: 'engineer' })
  restore = setSheetsTransport(mock.transport)
})
afterEach(() => {
  cleanup()
  restore()
})

function show({
  library = false,
  editable = true,
  closed = false,
  saved = false,
} = {}) {
  return render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: `/projects/${PROJECT_ID}/checklists${library ? '/library' : ''}`,
          state: saved
            ? {
                checklistSaved: true,
                savedChecklistId: mock.controls
                  .world()
                  .checklists.filter((row) => row.is_active)
                  .at(-1)?.id,
              }
            : undefined,
        },
      ]}
    >
      <LocationStateMarker />
      <ProjectLifecycleContext value={closed ? 'CLOSED' : 'ACTIVE'}>
        <Routes>
          <Route
            path="/projects/:projectId/checklists"
            element={
              <ChecklistsPage
                viewerPermissions={editable ? permissions : []}
                canApplyTemplates={editable}
              />
            }
          />
          <Route
            path="/projects/:projectId/checklists/library"
            element={
              <ChecklistLibraryPage
                viewerPermissions={editable ? permissions : []}
                canApplyTemplates={editable}
              />
            }
          />
          <Route
            path="/projects/:projectId/checklists/new"
            element={<p>新增檢查表入口</p>}
          />
          <Route
            path="/projects/:projectId/checklists/:checklistId"
            element={<ChecklistDetailStub />}
          />
        </Routes>
      </ProjectLifecycleContext>
    </MemoryRouter>,
  )
}

function ChecklistDetailStub() {
  const navigate = useNavigate()
  return (
    <>
      <p>編輯檢查表入口</p>
      <button onClick={() => navigate(-1)}>返回檢查表清單</button>
    </>
  )
}

function LocationStateMarker() {
  const location = useLocation()
  const state = location.state as { checklistSaved?: boolean } | null
  return (
    <output data-testid="location-state">
      {state?.checklistSaved ? 'saved' : 'clear'}
    </output>
  )
}

describe('SHT-AC07 檢查表清單', () => {
  it('編輯器存完回來：說已儲存，並有「再新增一張檢查表」入口', async () => {
    const user = userEvent.setup()
    show({ saved: true })
    expect(await screen.findByText(/已儲存檢查表/)).toBeVisible()
    await user.click(screen.getByRole('link', { name: '再新增一張檢查表' }))
    expect(screen.getByText('新增檢查表入口')).toBeInTheDocument()
  })

  it('沒有編輯權限或一般進入清單：不顯示已儲存提示', async () => {
    show({ saved: true, editable: false })
    await screen.findByRole('table', { name: '使用中的檢查表' })
    expect(screen.queryByText(/已儲存檢查表/)).toBeNull()
  })

  it('顯示類型、系統、項目數、使用張數與待補類型', async () => {
    show()
    const table = await screen.findByRole('table', {
      name: '使用中的檢查表',
    })
    const missingType = within(table).getByRole('link', {
      name: '請補類型',
    })
    const missingTypeRow = mock.controls
      .world()
      .checklists.find((item) => item.inspection_type === null)!
    expect(missingType).toHaveAttribute(
      'href',
      `/projects/${PROJECT_ID}/checklists/${missingTypeRow.id}`,
    )
    for (const column of ['預設類型', '預設系統', '檢查項目', '使用張數']) {
      expect(
        within(table).getByRole('columnheader', {
          name: column,
        }),
      ).toBeInTheDocument()
    }
    expect(
      screen.getByRole('heading', {
        name: '不限系統（通用）',
      }),
    ).toBeInTheDocument()
  })

  it.each([
    [
      409,
      'project_inspection_item.inactive_name',
      /同名的檢查表，但已停用/,
      true,
    ],
    [
      409,
      'project_inspection_item.duplicate_name',
      /已經有同名的檢查表/,
      false,
    ],
    [404, 'resource.not_found', /範本已停用或不存在/, false],
    [403, 'permission.denied', /沒有把範本加進這個專案的權限/, false],
    [500, 'server.error', /沒有加入成功，請再試一次/, false],
  ])(
    '部分套用失敗逐份說原因（%s %s），保留勾選',
    async (status, code, reason, restore) => {
      const user = userEvent.setup()
      show({ library: true })
      await screen.findByRole('table', { name: '檢查表範本' })
      const rows = mock.controls.world().templates
      await user.click(screen.getByRole('checkbox', { name: rows[0].name }))
      await user.click(screen.getByRole('checkbox', { name: rows[1].name }))
      mock.controls.failNext('checklists.apply_template', { status, code })
      await user.click(screen.getByRole('button', { name: '加入 2 份檢查表' }))
      expect(
        await screen.findByText(/成功加入 1 份，失敗 1 份/),
      ).toBeInTheDocument()
      const list = screen.getByRole('list', { name: '沒加成的檢查表' })
      expect(within(list).getByText(reason)).toBeVisible()
      expect(within(list).getByText(rows[0].name)).toBeVisible()
      expect(
        within(list).queryByRole('link', { name: '去恢復' }) !== null,
      ).toBe(restore)
      expect(
        screen.getByRole('checkbox', { name: rows[0].name }),
      ).toBeChecked()
    },
  )

  it('搜尋與類型可並用，修改連到編輯器', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    await user.click(screen.getByRole('button', { name: '施工' }))
    const row = mock.controls
      .world()
      .checklists.find((item) => item.inspection_type === 'BUILD')!
    await user.type(screen.getByRole('searchbox'), row.title)
    expect(screen.getByRole('link', { name: row.title })).toHaveAttribute(
      'href',
      `/projects/${PROJECT_ID}/checklists/${row.id}`,
    )
    await user.click(screen.getByRole('button', { name: '修改' }))
    expect(screen.getByText('編輯檢查表入口')).toBeInTheDocument()
  })

  it('確認前不停用，停用後可從停用區恢復', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const row = mock.controls.world().checklists[0]
    await user.click(
      screen.getByRole('button', {
        name: `停用：${row.title}`,
      }),
    )
    expect(screen.getByText(/既有紀錄不受影響/)).toBeInTheDocument()
    expect(
      mock.controls.calls.some((call) => call.id === 'checklists.deactivate'),
    ).toBe(false)
    await user.click(screen.getByRole('button', { name: '停用檢查表' }))
    await screen.findByText(`已停用「${row.title}」。`)
    await user.click(screen.getByText(/^已停用（/))
    await user.click(
      screen.getByRole('button', {
        name: `恢復：${row.title}`,
      }),
    )
    await screen.findByText(`已恢復「${row.title}」。`)
    expect(
      mock.controls.calls.filter(
        (call) => call.id === 'checklists.deactivate',
      ),
    ).toHaveLength(1)
    expect(
      mock.controls.calls.filter((call) => call.id === 'checklists.activate'),
    ).toHaveLength(1)
  })

  it.each([{ closed: true }, { editable: false }])(
    '唯讀或結案不顯示寫入入口 %j',
    async (options) => {
      show(options)
      await screen.findByRole('table', { name: '使用中的檢查表' })
      expect(
        screen.queryByRole('button', {
          name: '自己建立',
        }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', {
          name: /^停用：/,
        }),
      ).not.toBeInTheDocument()
      expect(
        screen.getAllByRole('button', {
          name: '查看',
        }).length,
      ).toBeGreaterThan(0)
    },
  )

  it('零筆同時提供從範本挑與自己建立', async () => {
    mock.controls.reset({ scenario: 'empty' })
    const user = userEvent.setup()
    show()
    await screen.findByText('還沒有檢查表')
    expect(screen.getByRole('button', { name: '從範本挑' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '自己建立' }))
    expect(screen.getByText('新增檢查表入口')).toBeInTheDocument()
  })

  it('失敗可重試，且失敗時不誤顯示空清單', async () => {
    mock.controls.failNext('checklists.list', { status: 500 })
    const user = userEvent.setup()
    show()
    await screen.findByRole('heading', { name: '無法載入檢查表' })
    expect(screen.queryByText('還沒有檢查表')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重新載入' }))
    await screen.findByRole('table', { name: '使用中的檢查表' })
  })

  it('標題下有「我的範本建議」入口（TPL-R34），看得到檢查表的人都有', async () => {
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const link = screen.getByRole('link', { name: /^我的範本建議/ })
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining('/settings/template-suggestions'),
    )
  })

  it('大量情境完整顯示檢查表', async () => {
    mock.controls.reset({ scenario: 'large' })
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const total = mock.controls.world().checklists.length
    const missingTypeCount = mock.controls
      .world()
      .checklists.filter((item) => item.inspection_type === null).length
    expect(total).toBeGreaterThan(0)
    // 清單的連結＋標題下「我的範本建議」那一條。
    expect(screen.getAllByRole('link')).toHaveLength(
      total + missingTypeCount + 1,
    )
  })
})

describe('SHT-AC93.11 範本挑選的可用範圍', () => {
  it('完整內容為 null 時停用單列加入，其餘範本仍可加入', async () => {
    const user = userEvent.setup()
    const rows = mock.controls.world().templates
    rows[0].inspection_points = null
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })

    const unavailable = screen.getByRole('checkbox', { name: rows[0].name })
    expect(unavailable).toBeDisabled()
    expect(
      screen.getAllByText('完整內容載入失敗，請重新整理後再試。'),
    ).toHaveLength(1)
    const available = screen.getByRole('checkbox', { name: rows[1].name })
    expect(available).toBeEnabled()
    await user.click(available)
    await user.click(screen.getByRole('button', { name: '加入 1 份檢查表' }))
    await screen.findByText(/成功加入 1 份，失敗 0 份/)

    const applyCalls = mock.controls.calls.filter(
      (call) => call.id === 'checklists.apply_template',
    )
    expect(applyCalls).toHaveLength(1)
    expect(applyCalls[0].args.body).toMatchObject({ template_id: rows[1].id })
  })

  it('本案已有同名檢查表（含停用）的範本標「已加入」且不能再選；加入成功後也立刻標上', async () => {
    const user = userEvent.setup()
    const world = mock.controls.world()
    const taken = world.templates[0]
    world.checklists[0].title = `  ${taken.name.toLocaleUpperCase()} `
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    expect(screen.getByRole('checkbox', { name: taken.name })).toBeDisabled()
    expect(screen.getAllByText('已加入')).toHaveLength(1)
    const free = world.templates[1]
    await user.click(screen.getByRole('checkbox', { name: free.name }))
    await user.click(screen.getByRole('button', { name: '加入 1 份檢查表' }))
    await screen.findByText(/成功加入 1 份，失敗 0 份/)
    expect(screen.getByRole('checkbox', { name: free.name })).toBeDisabled()
    expect(screen.getAllByText('已加入')).toHaveLength(2)
  })

  it('全選目前篩選結果：略過已加入與載入失敗的，顯示選了幾份並可一次加入', async () => {
    const user = userEvent.setup()
    const world = mock.controls.world()
    const total = world.templates.length
    expect(total).toBeGreaterThanOrEqual(3)
    world.checklists[0].title = world.templates[0].name
    world.templates[1].inspection_points = null
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    const selectable = total - 2
    const all = screen.getByRole('button', {
      name: `全選目前篩選結果（${selectable} 份）`,
    })
    expect(screen.getByText(/已加入的 1 份不會選取/)).toBeInTheDocument()
    await user.click(all)
    expect(screen.getByText(`已選 ${selectable} 份。`)).toBeInTheDocument()
    expect(
      screen.getByRole('checkbox', { name: world.templates[0].name }),
    ).not.toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: world.templates[2].name }),
    ).toBeChecked()
    // 再按一次不會重複計算。
    await user.click(all)
    expect(screen.getByText(`已選 ${selectable} 份。`)).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: `加入 ${selectable} 份檢查表` }),
    )
    await screen.findByText(new RegExp(`成功加入 ${selectable} 份，失敗 0 份`))
  })

  it('全選只選目前篩選出來的範本', async () => {
    const user = userEvent.setup()
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    await user.click(screen.getByRole('button', { name: '測試' }))
    const shown = screen
      .getAllByRole('checkbox')
      .filter((box) => !(box as HTMLInputElement).disabled).length
    await user.click(screen.getByRole('button', { name: /^全選目前篩選結果/ }))
    expect(screen.getByText(`已選 ${shown} 份。`)).toBeInTheDocument()
  })

  it('預覽完整內容，逐份加入並保留失敗選取', async () => {
    const user = userEvent.setup()
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    const rows = mock.controls.world().templates
    const firstPoint = rows[0].inspection_points?.[0]
    expect(rows.length).toBeGreaterThan(1)
    expect(firstPoint).toBeDefined()
    expect(
      screen.queryByRole('group', { name: '加入檢查表範本' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: rows[0].name }))
    expect(
      screen.getByRole('group', { name: '加入檢查表範本' }),
    ).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: '查看內容' })[0])
    expect(screen.getAllByText(firstPoint!.title)[0]).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: rows[1].name }))
    await user.click(screen.getByRole('button', { name: '測試' }))
    expect(screen.getByText(/已選 2 份/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '全部' }))
    await user.type(screen.getByRole('searchbox'), rows[0].name)
    expect(screen.getAllByText(firstPoint!.title)[0]).toBeInTheDocument()
    expect(screen.getAllByText(/標準：/).length).toBeGreaterThan(0)
    expect(screen.getByText(/日期與時間/)).toBeInTheDocument()
    expect(screen.getByText(/選填/)).toBeInTheDocument()
    expect(screen.getAllByText(/照片至少 1 張/).length).toBeGreaterThan(0)
    // 沒有標準的項目不顯示「標準」，也不寫「標準未設定」。
    expect(screen.queryByText(/標準未設定/)).not.toBeInTheDocument()
    const add = screen.getByRole('button', { name: '加入 2 份檢查表' })
    mock.controls.failNext('checklists.apply_template', { status: 500 })
    await user.click(add)
    expect(
      await screen.findByText(/成功加入 1 份，失敗 1 份/),
    ).toBeInTheDocument()
    expect(
      mock.controls.calls.filter(
        (call) => call.id === 'checklists.apply_template',
      ),
    ).toHaveLength(2)
    expect(screen.getByRole('link', { name: /^編輯「/ })).toBeInTheDocument()
    expect(screen.getByText(/已選 1 份/)).toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox'))
    expect(screen.getByRole('checkbox', { name: rows[0].name })).toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: rows[1].name }),
    ).not.toBeChecked()
    await user.click(screen.getByRole('link', { name: /^編輯「/ }))
    expect(screen.getByText('編輯檢查表入口')).toBeInTheDocument()
  })

  it('零筆時可返回清單，唯讀者不顯示加入操作', async () => {
    mock.controls.reset({ scenario: 'empty' })
    const user = userEvent.setup()
    show({ library: true, editable: false })
    await screen.findByText('還沒有檢查表範本')
    expect(
      screen.queryByRole('group', { name: '加入檢查表範本' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /加入/ }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '返回檢查表' }))
    expect(await screen.findByText('還沒有檢查表')).toBeInTheDocument()
  })

  it('頁標題列有標題與新增鈕，不再用底部列', async () => {
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    // 專案頁框已有 h1，這裡是區段標題（h2），整頁只有一個 h1（F-O08）。
    const heading = screen.getByRole('heading', { level: 2, name: '檢查表' })
    const header = heading.closest('.project-page-heading') as HTMLElement
    // 與其他專案分頁同一種標題列，沒有黃色色條（SectionHeader 才有）。
    expect(heading.closest('header')).toBeNull()
    expect(
      within(header).getByRole('button', { name: '從範本挑' }),
    ).toBeInTheDocument()
    expect(
      within(header).getByRole('button', { name: '自己建立' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: '新增檢查表' }),
    ).not.toBeInTheDocument()
  })

  it('停用是可恢復的動作：用次要樣式，確認鈕不是紅色', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const row = mock.controls.world().checklists[0]
    const stop = screen.getByRole('button', { name: `停用：${row.title}` })
    expect(stop).toHaveClass('btn-secondary')
    expect(stop).not.toHaveClass('btn-danger')
    await user.click(stop)
    expect(screen.getByRole('button', { name: '停用檢查表' })).not.toHaveClass(
      'btn-danger',
    )
  })

  it('停用逾時：不說成功也不說失敗，重新讀取清單核對', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const row = mock.controls.world().checklists[0]
    const real = mock.transport
    restore()
    restore = setSheetsTransport(((id: string, args: unknown) =>
      id === 'checklists.deactivate'
        ? Promise.reject(new SheetsTimeoutError('POST'))
        : (real as (i: string, a: unknown) => unknown)(id, args)) as never)
    const before = mock.controls.calls.filter(
      (call) => call.id === 'checklists.list',
    ).length
    await user.click(
      screen.getByRole('button', { name: `停用：${row.title}` }),
    )
    await user.click(screen.getByRole('button', { name: '停用檢查表' }))
    expect(await screen.findByText(/還不確定有沒有成功/)).toBeInTheDocument()
    expect(screen.queryByText(/已停用「/)).not.toBeInTheDocument()
    expect(
      mock.controls.calls.filter((call) => call.id === 'checklists.list')
        .length,
    ).toBeGreaterThan(before)
  })
})

describe('SHT-AC93.11 範本挑選的版面與誠實回報', () => {
  it('選取是整格：勾選框在 label 裡，label 獨占儲存格；沒有「其他篩選條件」說明', async () => {
    const user = userEvent.setup()
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    const rows = mock.controls.world().templates
    const box = screen.getByRole('checkbox', { name: rows[0].name })
    const cell = box.closest('td')!
    expect(
      cell.querySelectorAll('label.checklists-template-select'),
    ).toHaveLength(1)
    expect(cell.textContent?.trim()).toBe('選取')
    await user.click(cell.querySelector('label')!)
    expect(box).toBeChecked()
    expect(screen.getByText('已選 1 份。')).toBeInTheDocument()
    expect(screen.queryByText(/其他篩選條件/)).not.toBeInTheDocument()
    // 選取後的操作列固定在視窗底（電腦也是），不會落到長清單最後。
    expect(
      screen.getByRole('group', { name: '加入檢查表範本' }),
    ).toHaveAttribute('data-desktop-sticky', 'true')
  })

  it('加入逾時：不確定的那份保留勾選，不算失敗也不算成功', async () => {
    const user = userEvent.setup()
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    const rows = mock.controls.world().templates
    const real = mock.transport
    restore()
    restore = setSheetsTransport(((id: string, args: unknown) =>
      id === 'checklists.apply_template'
        ? Promise.reject(new SheetsTimeoutError('POST'))
        : (real as (i: string, a: unknown) => unknown)(id, args)) as never)
    await user.click(screen.getByRole('checkbox', { name: rows[0].name }))
    await user.click(screen.getByRole('button', { name: '加入 1 份檢查表' }))
    expect(
      await screen.findByText(/成功加入 0 份，失敗 0 份，還不確定 1 份/),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: rows[0].name })).toBeChecked()
  })
})

describe('重複按與寫入次數', () => {
  it('停用確認連按兩次只送出一次', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('table', { name: '使用中的檢查表' })
    const row = mock.controls.world().checklists[0]
    await user.click(
      screen.getByRole('button', { name: `停用：${row.title}` }),
    )
    const confirm = screen.getByRole('button', { name: '停用檢查表' })
    await Promise.all([user.click(confirm), user.click(confirm)])
    await screen.findByText(`已停用「${row.title}」。`)
    expect(
      mock.controls.calls.filter((c) => c.id === 'checklists.deactivate'),
    ).toHaveLength(1)
  })

  it('加入範本連按兩次，每份只加入一次', async () => {
    const user = userEvent.setup()
    show({ library: true })
    await screen.findByRole('table', { name: '檢查表範本' })
    const rows = mock.controls.world().templates
    await user.click(screen.getByRole('checkbox', { name: rows[0].name }))
    const add = screen.getByRole('button', { name: '加入 1 份檢查表' })
    await Promise.all([user.click(add), user.click(add)])
    await screen.findByText(/成功加入 1 份/)
    expect(
      mock.controls.calls.filter((c) => c.id === 'checklists.apply_template'),
    ).toHaveLength(1)
  })
})

it('剛儲存的表優先顯示，提供可直接返回的入口', async () => {
  const active = mock.controls
    .world()
    .checklists.filter((row) => row.is_active)
  active.forEach((row, index) => {
    row.default_system = { code: null, name: index === 0 ? 'AAA' : 'ZZZ' }
  })
  const saved = mock.controls
    .world()
    .checklists.filter((row) => row.is_active)
    .at(-1)!
  show({ saved: true })
  const table = await screen.findByRole('table', { name: '使用中的檢查表' })
  const groups = within(table)
    .getAllByRole('heading')
    .map((el) => el.textContent)
  expect(new Set(groups).size).toBe(groups.length)
  const first = within(table).getAllByRole('link')[0]
  expect(first).toHaveTextContent(saved.title)
  await waitForFocus(first.closest('tr')!)
  expect(
    screen.getByRole('link', { name: `查看剛儲存的「${saved.title}」` }),
  ).toHaveAttribute('href', expect.stringContaining(saved.id))
})

it('置頂狀態只消費一次；搜尋後清除時回到一般順序', async () => {
  const user = userEvent.setup()
  const active = mock.controls
    .world()
    .checklists.filter((row) => row.is_active)
  active.forEach((row, index) => {
    row.default_system = { code: null, name: index === 0 ? 'AAA' : 'ZZZ' }
  })
  const saved = active.at(-1)!
  show({ saved: true })
  const table = await screen.findByRole('table', { name: '使用中的檢查表' })
  const savedLink = within(table).getByRole('link', { name: saved.title })
  await waitForFocus(savedLink.closest('tr')!)
  expect(within(table).getAllByRole('link')[0]).toHaveTextContent(saved.title)
  await waitFor(() =>
    expect(screen.getByTestId('location-state')).toHaveTextContent('clear'),
  )
  const search = screen.getByRole('searchbox', { name: '搜尋檢查表' })
  await user.type(search, 'DEMO 無此檢查表')
  await screen.findByText('找不到符合的使用中的檢查表')
  await user.clear(search)
  const first = await within(
    await screen.findByRole('table', { name: '使用中的檢查表' }),
  ).findAllByRole('link')
  expect(first[0]).not.toHaveTextContent(saved.title)
})

it('進入詳情再返回時不會重新置頂已儲存的表', async () => {
  const user = userEvent.setup()
  const active = mock.controls
    .world()
    .checklists.filter((row) => row.is_active)
  active.forEach((row, index) => {
    row.default_system = { code: null, name: index === 0 ? 'AAA' : 'ZZZ' }
  })
  const saved = active.at(-1)!
  show({ saved: true })
  const table = await screen.findByRole('table', { name: '使用中的檢查表' })
  await waitForFocus(
    within(table).getByRole('link', { name: saved.title }).closest('tr')!,
  )
  await waitFor(() =>
    expect(screen.getByTestId('location-state')).toHaveTextContent('clear'),
  )
  await user.click(within(table).getByRole('link', { name: saved.title }))
  await user.click(screen.getByRole('button', { name: '返回檢查表清單' }))
  const returned = await screen.findByRole('table', {
    name: '使用中的檢查表',
  })
  expect(within(returned).getAllByRole('link')[0]).not.toHaveTextContent(
    saved.title,
  )
})

it('成功停用剛儲存的表後恢復一般排序', async () => {
  const user = userEvent.setup()
  const active = mock.controls
    .world()
    .checklists.filter((row) => row.is_active)
  active.forEach((row, index) => {
    row.default_system = { code: null, name: index === 0 ? 'AAA' : 'ZZZ' }
  })
  const saved = active.at(-1)!
  show({ saved: true })
  let table = await screen.findByRole('table', { name: '使用中的檢查表' })
  await waitForFocus(
    within(table).getByRole('link', { name: saved.title }).closest('tr')!,
  )
  await waitFor(() =>
    expect(screen.getByTestId('location-state')).toHaveTextContent('clear'),
  )
  await user.click(
    within(table).getByRole('button', { name: `停用：${saved.title}` }),
  )
  await user.click(screen.getByRole('button', { name: '停用檢查表' }))
  await screen.findByText(`已停用「${saved.title}」。`)
  table = screen.getByRole('table', { name: '使用中的檢查表' })
  expect(within(table).getAllByRole('link')[0]).not.toHaveTextContent(
    saved.title,
  )
  expect(
    within(screen.getByRole('table', { name: '已停用的檢查表' })).getByRole(
      'link',
      { name: saved.title },
    ),
  ).toBeInTheDocument()
})
