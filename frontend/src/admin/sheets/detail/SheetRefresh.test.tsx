import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'

import {
  setSheetsTransport,
  sheetsApi,
  type SheetDetail,
} from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import SheetDetailPage from './SheetDetailPage'

// 處置表單另有完整契約測試；本例專驗成功通知與父頁重讀間的畫面狀態。
vi.mock('./OfficeDeficiencies', () => ({
  OfficeDeficiencies: ({ onChanged }: { onChanged: () => void }) => (
    <button onClick={onChanged}>DEMO 最後一筆已改善</button>
  ),
}))
vi.mock('../../projects/api', () => ({
  listProjectMembers: vi.fn(async () => []),
}))

it('處置成功後重讀期間顯示更新中，完成後徽章、狀態句與主操作一起更新', async () => {
  const mock = createMockSheets({ role: 'manager' })
  const world = mock.controls.world()
  const sheet = world.sheets.find((s) => s.status === 'COMPLETED')!
  sheet.deficiency = { total: 1, open: 1 }
  sheet.report_refs = []
  const restore = setSheetsTransport(mock.transport)
  let finish!: (value: SheetDetail) => void
  try {
    render(
      <DataMemoryRouter
        initialEntries={[
          `/projects/${world.project.id}/sheets/${sheet.id}/deficiencies`,
        ]}
      >
        <Routes>
          <Route
            path="/projects/:projectId/sheets/:sheetId/*"
            element={<SheetDetailPage canCreate canReadHistory showMistakes />}
          />
        </Routes>
      </DataMemoryRouter>,
    )
    await screen.findByRole('button', { name: 'DEMO 最後一筆已改善' })
    const current = await sheetsApi.get(sheet.id)
    const get = vi.spyOn(sheetsApi, 'get').mockImplementationOnce(
      () =>
        new Promise<SheetDetail>((resolve) => {
          finish = resolve
        }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'DEMO 最後一筆已改善' }),
    )
    expect(screen.getByText('正在更新查驗單狀態…')).toBeVisible()
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    await act(async () =>
      finish({ ...current, deficiency: { total: 1, open: 0 } }),
    )
    expect(await screen.findByRole('link', { name: '做成報告' })).toBeVisible()
    expect(screen.getByText('可以做成報告', { exact: true })).toBeVisible()
    expect(screen.queryByRole('button', { name: '處理缺失' })).toBeNull()
    expect(screen.queryByText('已查完，缺失待處理')).toBeNull()
    expect(screen.queryByText('正在更新查驗單狀態…')).toBeNull()
    get.mockRestore()
  } finally {
    restore()
    vi.restoreAllMocks()
  }
})
