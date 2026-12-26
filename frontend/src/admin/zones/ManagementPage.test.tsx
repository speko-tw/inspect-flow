import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createMockSheets, PROJECT_ID } from '../../sheets/mock'
import { setSheetsTransport, zonesApi, summaryApi } from '../../sheets'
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
it('批次新增改名；有使用者不能刪除', async () => {
  open(true)
  await screen.findByRole('button', { name: '儲存批次' })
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
  const input = screen.getByLabelText(/位置名稱/)
  fireEvent.change(input, { target: { value: '保留未儲存名稱' } })
  for (const button of screen.getAllByRole('button', {
    name: /^(停用|恢復|刪除|改名)$/,
  }))
    expect(button).toBeDisabled()
  expect(input).toHaveValue('保留未儲存名稱')
  expect(screen.getAllByText(/張查驗單使用/).length).toBeGreaterThan(0)
})
it('送出失敗保留名稱，重試成功；不會假成功清掉輸入', async () => {
  open()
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
  await screen.findByRole('button', { name: '儲存批次' })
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
  fireEvent.click(screen.getByRole('button', { name: /^刪除批次$/ }))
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
