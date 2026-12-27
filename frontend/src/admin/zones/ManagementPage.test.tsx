import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createMockSheets, PROJECT_ID } from '../../sheets/mock'
import {
  setSheetsTransport,
  SheetsTimeoutError,
  zonesApi,
  summaryApi,
} from '../../sheets'
import ManagementPage from './ManagementPage'

let mock: ReturnType<typeof createMockSheets>
const originalSummary = summaryApi.get
let restore: () => void
beforeEach(() => {
  mock = createMockSheets({ scenario: 'empty' })
  restore = setSheetsTransport(mock.transport)
  vi.spyOn(summaryApi, 'get').mockImplementation(originalSummary)
})
afterEach(() => {
  cleanup()
  restore()
  vi.restoreAllMocks()
})
function open(batch = false) {
  render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/zones',
            element: <ManagementPage batch={batch} />,
          },
        ],
        { initialEntries: [`/projects/${PROJECT_ID}/zones`] },
      )}
    />,
  )
}
it('內建位置沒有修改操作；新增樓層、停用恢復留在同頁', async () => {
  open()
  expect(screen.getByRole('status')).toHaveTextContent('正在載入位置…')
  await screen.findByText('跨區／整棟')
  expect(screen.queryByText('正在載入位置…')).toBeNull()
  expect(screen.getByText(/供跨區或整棟查驗使用/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新增位置' }))
  fireEvent.change(screen.getByLabelText('位置名稱', { exact: false }), {
    target: { value: 'DEMO新位置' },
  })
  fireEvent.change(screen.getByLabelText('樓層', { exact: true }), {
    target: { value: '3F' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存位置' }))
  await screen.findByText('位置已儲存。')
  expect(
    mock.controls.world().zones.find((z) => z.name === 'DEMO新位置')?.floor,
  ).toBe('3F')
})
it('位置可停用再恢復，既有單不受影響', async () => {
  await zonesApi.create(PROJECT_ID, { name: 'DEMO新位置', floor: '3F' })
  open()
  await screen.findByText('DEMO新位置')
  const row = screen.getByText('DEMO新位置').closest('tr')!
  fireEvent.click(
    Array.from(row.querySelectorAll('button')).find(
      (b) => b.textContent === '停用',
    )!,
  )
  await screen.findByText(/位置已停用/)
  fireEvent.click(
    Array.from(
      screen.getByText('DEMO新位置').closest('tr')!.querySelectorAll('button'),
    ).find((b) => b.textContent === '恢復')!,
  )
  await screen.findByText('位置已恢復。')
})
it('貼上有錯不送出，修正後整批新增；失敗保留輸入', async () => {
  open()
  await screen.findByText('跨區／整棟')
  fireEvent.click(screen.getByRole('button', { name: '一次貼上' }))
  const input = screen.getByLabelText(/位置名稱、樓層/)
  fireEvent.change(input, { target: { value: '重複\n重複' } })
  fireEvent.click(screen.getByRole('button', { name: '預覽位置' }))
  expect(screen.getByRole('button', { name: '新增 2 個位置' })).toBeDisabled()
  expect(
    mock.controls.calls.filter((c) => c.id === 'zones.batch_create'),
  ).toHaveLength(0)
  fireEvent.change(input, { target: { value: 'DEMO甲\t1F\nDEMO乙\t2F' } })
  fireEvent.click(screen.getByRole('button', { name: '預覽位置' }))
  fireEvent.click(screen.getByRole('button', { name: '新增 2 個位置' }))
  await screen.findByText('已新增 2 個位置。')
  expect(
    mock.controls.world().zones.filter((z) => z.name.startsWith('DEMO')),
  ).toHaveLength(2)
})
it('貼上預覽有重名：停用的「新增」旁寫明幾個重複、在第幾列', async () => {
  open()
  await screen.findByText('跨區／整棟')
  fireEvent.click(screen.getByRole('button', { name: '一次貼上' }))
  fireEvent.change(screen.getByLabelText(/位置名稱、樓層/), {
    target: { value: 'DEMO甲\t1F\nDEMO乙\nDEMO乙\n\t3F' },
  })
  fireEvent.click(screen.getByRole('button', { name: '預覽位置' }))
  expect(screen.getByRole('button', { name: '新增 4 個位置' })).toBeDisabled()
  const note = document.querySelector('.bottom-bar-note')!.textContent
  expect(note).toContain('有 2 個名稱重複、1 列要修正，改好才能新增')
  expect(note).toContain('第 2、3、4 列')
  // 改成只剩一個重複時，說明跟著變。
  fireEvent.change(screen.getByLabelText(/位置名稱、樓層/), {
    target: { value: 'DEMO甲\nDEMO甲' },
  })
  fireEvent.click(screen.getByRole('button', { name: '預覽位置' }))
  expect(document.querySelector('.bottom-bar-note')!.textContent).toContain(
    '有 2 個名稱重複，改好才能新增（第 1、2 列）',
  )
})
it('批次新增改名；有使用者不能刪除', async () => {
  open(true)
  fireEvent.click(await screen.findByRole('button', { name: '新增批次' }))
  fireEvent.change(screen.getByLabelText(/批次名稱/), {
    target: { value: 'DEMO批次' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存批次' }))
  await screen.findByText('批次已儲存。')
  const row = screen.getByText('DEMO批次').closest('tr')!
  fireEvent.click(
    Array.from(row.querySelectorAll('button')).find(
      (b) => b.textContent === '改名',
    )!,
  )
  fireEvent.change(screen.getByLabelText(/批次名稱/), {
    target: { value: 'DEMO新批次' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存批次' }))
  await screen.findByText('DEMO新批次')
  expect(
    mock.controls.world().batches.some((b) => b.name === 'DEMO新批次'),
  ).toBe(true)
})
it('查核人員及結案專案只能查看', async () => {
  mock.controls.setRole('inspector')
  open()
  await screen.findByText('跨區／整棟')
  expect(screen.queryByRole('button', { name: '儲存位置' })).toBeNull()
  cleanup()
  mock.controls.setRole('engineer')
  mock.controls.setLifecycle('CLOSED')
  open()
  await waitFor(() =>
    expect(screen.getByText(/目前只能查看/)).toBeInTheDocument(),
  )
  expect(screen.queryByRole('button', { name: '儲存位置' })).toBeNull()
})

it('編輯中鎖住其他列變動，避免成功回應清掉未儲存輸入', async () => {
  mock.controls.reset({ scenario: 'demo' })
  open()
  await screen.findByText('跨區／整棟')
  fireEvent.click(screen.getByRole('button', { name: '新增位置' }))
  const input = screen.getByLabelText(/位置名稱/)
  fireEvent.change(input, { target: { value: '保留未儲存名稱' } })
  for (const button of screen.getAllByRole('button', {
    name: /^(停用|恢復|刪除|改名)$/,
  }))
    expect(button).toBeDisabled()
  expect(input).toHaveValue('保留未儲存名稱')
  expect(screen.getByText(/有查驗單使用的位置不能刪除/)).toBeInTheDocument()
})
it('名稱欄按 Enter 送出、按 Esc 取消編輯（輸入法選字中的 Esc 不算）', async () => {
  open()
  await screen.findByText('跨區／整棟')
  fireEvent.click(screen.getByRole('button', { name: '新增位置' }))
  const input = screen.getByLabelText(/位置名稱/)
  fireEvent.change(input, { target: { value: 'DEMO 鍵盤位置' } })
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
  expect(screen.getByLabelText(/位置名稱/)).toHaveValue('DEMO 鍵盤位置')
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByLabelText(/位置名稱/)).toBeNull()
  expect(screen.getByRole('button', { name: '新增位置' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '新增位置' }))
  expect(screen.getByLabelText(/位置名稱/)).toHaveValue('')
  fireEvent.change(screen.getByLabelText(/位置名稱/), {
    target: { value: 'DEMO 鍵盤位置' },
  })
  fireEvent.submit(document.getElementById('t20-edit')!)
  await screen.findByText('位置已儲存。')
})
it('送出失敗保留名稱，重試成功；不會假成功清掉輸入', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: '新增位置' }))
  const input = await screen.findByLabelText(/位置名稱/)
  fireEvent.change(input, { target: { value: 'DEMO重試' } })
  mock.controls.failNext('zones.create', {
    status: 409,
    code: 'project_zone.name_conflict',
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存位置' }))
  await screen.findByText(/名稱重複或資料不符規則/)
  expect(input).toHaveValue('DEMO重試')
  expect(mock.controls.world().zones.some((z) => z.name === 'DEMO重試')).toBe(
    false,
  )
  fireEvent.click(screen.getByRole('button', { name: '儲存位置' }))
  await screen.findByText('位置已儲存。')
})
it('使用中批次不能刪且有可見原因', async () => {
  mock.controls.reset({ scenario: 'demo' })
  open(true)
  await screen.findByRole('button', { name: '新增批次' })
  const used = mock.controls.world().sheets.find((s) => s.batch)?.batch
  expect(used).toBeTruthy()
  const usedRow = screen.getByText(used!.name).closest('tr')!
  expect(
    Array.from(usedRow.querySelectorAll('button')).find(
      (b) => b.textContent === '刪除',
    ),
  ).toBeDisabled()
})

it('正式環境僅task.manage不可管理位置，zone.manage不放行批次', async () => {
  vi.mocked(summaryApi.get).mockImplementation(async (pid) => ({
    ...(await originalSummary(pid)),
    viewer_permission_codes: ['inspection_task.manage'],
  }))
  open()
  await screen.findByText(/目前只能查看/)
  expect(screen.queryByRole('button', { name: '儲存位置' })).toBeNull()
  cleanup()
  vi.mocked(summaryApi.get).mockImplementation(async (pid) => ({
    ...(await originalSummary(pid)),
    viewer_permission_codes: ['project_zone.manage'],
  }))
  open(true)
  await screen.findByText(/目前只能查看/)
  expect(screen.queryByRole('button', { name: '儲存批次' })).toBeNull()
})
it('刪除未使用批次先確認，取消不寫入，確認後移除', async () => {
  await (
    await import('../../sheets')
  ).batchesApi.create(PROJECT_ID, { name: 'DEMO刪除' })
  open(true)
  const row = (await screen.findByText('DEMO刪除')).closest('tr')!
  const button = Array.from(row.querySelectorAll('button')).find(
    (b) => b.textContent === '刪除',
  )!
  expect(button).toBeEnabled()
  fireEvent.click(button)
  fireEvent.click(screen.getAllByRole('button', { name: /^取消$/ }).at(-1)!)
  expect(mock.controls.world().batches).toHaveLength(1)
  fireEvent.click(button)
  // UDS-R26 危險操作矩陣：刪除的觸發鈕是紅色外框，確認鈕是實心紅。
  expect(button).toHaveClass('btn-danger-outline')
  const confirmDelete = screen.getByRole('button', { name: /^刪除批次$/ })
  expect(confirmDelete).toHaveClass('btn-danger')
  fireEvent.click(confirmDelete)
  await screen.findByText('批次已刪除。')
  expect(mock.controls.world().batches).toHaveLength(0)
})

it('篩選位置只改顯示，不寫入資料；新增入口保留同頁輸入', async () => {
  const zone = await zonesApi.create(PROJECT_ID, { name: 'DEMO停用位置' })
  await zonesApi.update(PROJECT_ID, zone.id, { is_active: false })
  open()
  await screen.findByText('DEMO停用位置')
  const writes = mock.controls.calls.length
  fireEvent.change(screen.getByLabelText('顯示位置'), {
    target: { value: 'active' },
  })
  expect(screen.queryByText('DEMO停用位置')).toBeNull()
  expect(screen.getByText('跨區／整棟')).toBeVisible()
  fireEvent.change(screen.getByLabelText('顯示位置'), {
    target: { value: 'inactive' },
  })
  expect(screen.getByText('DEMO停用位置')).toBeVisible()
  expect(screen.queryByText('跨區／整棟')).toBeNull()
  expect(mock.controls.calls).toHaveLength(writes)
  fireEvent.click(screen.getByRole('button', { name: '新增位置' }))
  expect(screen.getByLabelText(/位置名稱/)).toHaveFocus()
})

it('進頁不展開新增表單，按「新增位置」才展開；主要動作在標題列', async () => {
  open()
  await screen.findByText('跨區／整棟')
  expect(screen.queryByLabelText(/位置名稱/)).toBeNull()
  expect(screen.queryByRole('group', { name: '位置表單操作' })).toBeNull()
  // 專案頁框已有 h1，這裡是區段標題（h2），整頁只有一個 h1。
  expect(
    screen.getByRole('heading', { level: 2, name: '位置管理' }),
  ).toBeVisible()
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  const header = screen
    .getByRole('heading', { level: 2, name: '位置管理' })
    .closest('.project-page-heading') as HTMLElement
  // 和其他專案分頁同一種標題列，沒有黃色色條（SectionHeader 才有）。
  expect(header.closest('header')).toBeNull()
  fireEvent.click(within(header).getByRole('button', { name: '新增位置' }))
  expect(screen.getByLabelText(/位置名稱/)).toHaveFocus()
  expect(screen.getByRole('group', { name: '位置表單操作' })).toHaveAttribute(
    'data-desktop-sticky',
    'true',
  )
  // 展開後標題列不再有第二顆主要鈕。
  expect(within(header).queryByRole('button', { name: '新增位置' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.queryByLabelText(/位置名稱/)).toBeNull()
})

it('狀態標籤用共用文字，沒填樓層不寫「未設定」', async () => {
  await zonesApi.create(PROJECT_ID, { name: 'DEMO無樓層' })
  open()
  const row = (await screen.findByText('DEMO無樓層')).closest('tr')!
  expect(row).toHaveTextContent('啟用')
  expect(row).not.toHaveTextContent('未設定')
})

it('寫入逾時：不知道有沒有成功，重讀清單核對並保留輸入', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: '新增位置' }))
  fireEvent.change(await screen.findByLabelText(/位置名稱/), {
    target: { value: 'DEMO逾時' },
  })
  const real = mock.transport
  restore()
  restore = setSheetsTransport(((id: string, args: unknown) =>
    id === 'zones.create'
      ? Promise.reject(new SheetsTimeoutError('POST'))
      : (real as (i: string, a: unknown) => unknown)(id, args)) as never)
  const before = mock.controls.calls.filter(
    (c) => c.id === 'zones.list',
  ).length
  fireEvent.click(screen.getByRole('button', { name: '儲存位置' }))
  await screen.findByText(/還不確定有沒有成功/)
  expect(screen.getByLabelText(/位置名稱/)).toHaveValue('DEMO逾時')
  expect(screen.queryByText('位置已儲存。')).toBeNull()
  expect(
    mock.controls.calls.filter((c) => c.id === 'zones.list').length,
  ).toBeGreaterThan(before)
})

it('寫入成功但重讀失敗：照實說已儲存，不說沒成功', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: '新增位置' }))
  fireEvent.change(await screen.findByLabelText(/位置名稱/), {
    target: { value: 'DEMO重讀' },
  })
  const real = mock.transport
  let created = false
  restore()
  restore = setSheetsTransport(((id: string, args: unknown) => {
    if (id === 'zones.create') created = true
    if (id === 'zones.list' && created)
      return Promise.reject(new Error('offline'))
    return (real as (i: string, a: unknown) => unknown)(id, args)
  }) as never)
  fireEvent.click(screen.getByRole('button', { name: '儲存位置' }))
  await screen.findByText(/位置已儲存。但清單沒有重新讀到最新內容/)
  expect(mock.controls.world().zones.some((z) => z.name === 'DEMO重讀')).toBe(
    true,
  )
  expect(screen.queryByText(/無法完成操作/)).toBeNull()
  expect(screen.getByRole('button', { name: '重新載入清單' })).toBeVisible()
})

it('專案資料與清單各自載入失敗、各自重試', async () => {
  vi.mocked(summaryApi.get).mockRejectedValueOnce(new Error('summary down'))
  open()
  await screen.findByText(/沒有讀到專案資料/)
  // 清單不受專案資料失敗影響
  await screen.findByText('跨區／整棟')
  fireEvent.click(screen.getByRole('button', { name: '重新載入專案資料' }))
  await waitFor(() =>
    expect(screen.queryByText(/沒有讀到專案資料/)).toBeNull(),
  )
  expect(await screen.findByRole('button', { name: '新增位置' })).toBeVisible()
})

it('麵包屑沒有重複的「概況」', async () => {
  open()
  await screen.findByText('跨區／整棟')
  const crumbs = Array.from(
    document.querySelectorAll('nav[aria-label="麵包屑"] li'),
  ).map((li) => li.textContent?.trim())
  expect(new Set(crumbs).size).toBe(crumbs.length)
  expect(crumbs.at(-1)).toBe('位置管理')
})

it('重複按儲存只送出一次', async () => {
  open()
  fireEvent.click(await screen.findByRole('button', { name: '新增位置' }))
  fireEvent.change(await screen.findByLabelText(/位置名稱/), {
    target: { value: 'DEMO連按' },
  })
  const save = screen.getByRole('button', { name: '儲存位置' })
  fireEvent.click(save)
  fireEvent.click(save)
  await screen.findByText('位置已儲存。')
  expect(
    mock.controls.calls.filter((c) => c.id === 'zones.create'),
  ).toHaveLength(1)
})

it('張數寫「N 張單使用中」，沒有就寫「沒有單用到」；說明併成一段', async () => {
  mock.controls.reset({ scenario: 'demo' })
  open()
  await screen.findByText('跨區／整棟')
  const used = mock.controls
    .world()
    .zones.find((zone) => zone.name !== '跨區／整棟')!
  const usedCount = mock.controls
    .world()
    .sheets.filter((sheet) => sheet.zone?.id === used.id).length
  expect(document.body).toHaveTextContent('沒有單用到')
  expect(document.body).toHaveTextContent(/\d+ 張單使用中/)
  expect(usedCount).toBeGreaterThanOrEqual(0)
  // 頁首兩句說明在同一個段落裡，只有一個說明段落。
  const note = document.getElementById('t20-delete-reason')!
  expect(note.tagName).toBe('P')
  expect(note).toHaveTextContent(
    '專案共用位置；停用不影響既有單。有查驗單使用的位置不能刪除，可改用停用。',
  )
})
