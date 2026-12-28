import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import {
  setSheetsTransport,
  SheetsApiError,
  SheetsShapeError,
} from '../../sheets'
import { createMockSheets, PROJECT_ID } from '../../sheets/mock'
import { ProjectLifecycleContext } from '../projectHome/ProjectSectionShell'
import SheetDetailPage from './detail/SheetDetailPage'
import SheetListPage from './list/SheetListPage'

vi.mock('../../projects/api', () => ({
  listProjectMembers: vi.fn(async () => []),
}))

let restore: (() => void) | undefined
afterEach(() => {
  restore?.()
  cleanup()
})

const shapeError = (endpoint: string) =>
  new SheetsShapeError(endpoint, 'Model', ['/items: missing'])

function renderList() {
  render(
    <DataMemoryRouter initialEntries={[`/projects/${PROJECT_ID}/sheets`]}>
      <Routes>
        <Route
          path="/projects/:projectId/sheets"
          element={<SheetListPage />}
        />
      </Routes>
    </DataMemoryRouter>,
  )
}

describe('後端回舊形狀、404 或連不上時，頁面顯示說明而不是整頁當掉', () => {
  it('清單：回應格式不符 → 請重新整理或回報，並留著重新載入', async () => {
    const mock = createMockSheets({ role: 'manager' })
    restore = setSheetsTransport(((id, args) => {
      if (id === 'sheets.list') throw shapeError(id)
      return mock.transport(id, args)
    }) as typeof mock.transport)
    renderList()
    expect(await screen.findByText(/內容格式不對/)).toBeVisible()
    expect(screen.getByText(/重新整理/)).toBeVisible()
    expect(screen.queryByText('頁面發生錯誤')).toBeNull()
  })

  it('清單：連不上 → 請檢查網路後重新載入（和格式不符分開講）', async () => {
    const mock = createMockSheets({ role: 'manager' })
    restore = setSheetsTransport(((id, args) => {
      if (id === 'sheets.list') throw new TypeError('Failed to fetch')
      return mock.transport(id, args)
    }) as typeof mock.transport)
    renderList()
    expect(await screen.findByText(/連不上伺服器/)).toBeVisible()
    expect(screen.queryByText(/內容格式不對/)).toBeNull()
  })

  it('清單：統計端點 404（還沒上線）時，查驗單仍列得出來，只提示張數讀不到', async () => {
    const mock = createMockSheets({ role: 'manager' })
    restore = setSheetsTransport(((id, args) => {
      if (id === 'sheets.stats')
        throw new SheetsApiError(404, 'resource.not_found')
      return mock.transport(id, args)
    }) as typeof mock.transport)
    renderList()
    expect(await screen.findByText(/暫時無法讀取張數/)).toBeVisible()
    await waitFor(() =>
      expect(
        document.querySelectorAll('.sheet-system tbody tr').length,
      ).toBeGreaterThan(0),
    )
  })

  it('詳情：回應格式不符 → 顯示說明，不當掉', async () => {
    const mock = createMockSheets({ role: 'manager' })
    const sheet = mock.controls.world().sheets[0]
    restore = setSheetsTransport(((id, args) => {
      if (id === 'sheets.get') throw shapeError(id)
      return mock.transport(id, args)
    }) as typeof mock.transport)
    render(
      <DataMemoryRouter
        initialEntries={[`/projects/${PROJECT_ID}/sheets/${sheet.id}`]}
      >
        <Routes>
          <Route
            path="/projects/:projectId/sheets/:sheetId/*"
            element={
              <ProjectLifecycleContext.Provider value="ACTIVE">
                <SheetDetailPage canCreate canReadHistory />
              </ProjectLifecycleContext.Provider>
            }
          />
        </Routes>
      </DataMemoryRouter>,
    )
    expect(await screen.findByText(/內容格式不對/)).toBeVisible()
    expect(screen.queryByText('頁面發生錯誤')).toBeNull()
  })
})
