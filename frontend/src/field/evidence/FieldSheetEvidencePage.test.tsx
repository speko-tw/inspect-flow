import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fieldApi, setSheetsTransport } from '../../sheets'
import { createMockSheets } from '../../sheets/mock'
import FieldSheetEvidencePage from './FieldSheetEvidencePage'

vi.mock('../../auth/useCurrentUser', async () => {
  const { currentUserFixture } = await import('../../testing/contractFixtures')
  return {
    useCurrentUser: () => ({
      user: currentUserFixture({
        has_field_access: true,
        has_office_access: true,
      }),
    }),
  }
})
vi.mock('../../layout/AppHeader', () => ({
  default: () => <header>InspectFlow</header>,
  memberNavItems: () => [],
}))
vi.mock('../api', () => ({
  fetchFieldWorkflowPermissions: vi.fn(async () => ({
    viewer_permission_codes: ['inspection_task.correct', 'evidence.manage'],
  })),
}))
vi.mock('./EvidenceSection', () => ({
  default: ({ status }: { status: string }) => <p>照片流程：{status}</p>,
}))
let restore: (() => void) | undefined

describe('現場查驗單照片路由', () => {
  afterEach(() => {
    restore?.()
    vi.restoreAllMocks()
  })
  it('以共用 mock 讀單，切換項目與操作紀錄', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const page = await fieldApi.list()
    const sheet = page.items[0]
    render(
      <MemoryRouter initialEntries={[`/sheets/${sheet.id}/photos`]}>
        <Routes>
          <Route
            path="/sheets/:id/photos"
            element={<FieldSheetEvidencePage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: sheet.name }),
    ).toBeVisible()
    expect(
      await screen.findByRole('link', {
        name: '內業照片編修與原圖對照',
      }),
    ).toHaveAttribute('href', `/sheets/${sheet.id}/photos?office=1`)
    expect(screen.getByRole('tab', { name: '照片' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.click(screen.getByRole('tab', { name: /^項目/ }))
    expect(screen.getByRole('region', { name: /^項目/ })).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: '紀錄' }))
    expect(await screen.findByText('還沒有操作紀錄。')).toBeVisible()
    expect(
      mock.controls.calls.some((call) => call.id === 'sheets.events'),
    ).toBe(true)
  })
  it('讀取錯誤提供就地回饋', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    render(
      <MemoryRouter initialEntries={['/sheets/missing/photos']}>
        <Routes>
          <Route
            path="/sheets/:id/photos"
            element={<FieldSheetEvidencePage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    expect(
      await screen.findByText('無法讀取查驗單，請重新載入。'),
    ).toBeVisible()
  })
  it('切換單識別碼後立即清除舊單，讀取失敗不沿用舊權限或照片', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const sheet = (await fieldApi.list()).items[0]
    const get = fieldApi.get.bind(fieldApi)
    let fail: (reason?: unknown) => void = () => {}
    vi.spyOn(fieldApi, 'get').mockImplementation((id) =>
      id === 'sheet-b'
        ? new Promise((_, reject) => {
            fail = reject
          })
        : get(id),
    )
    render(
      <MemoryRouter initialEntries={[`/sheets/${sheet.id}/photos`]}>
        <Link to="/sheets/sheet-b/photos">換另一張單</Link>
        <Routes>
          <Route
            path="/sheets/:id/photos"
            element={<FieldSheetEvidencePage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: sheet.name }),
    ).toBeVisible()
    fireEvent.click(screen.getByText('換另一張單'))
    expect(screen.queryByRole('heading', { name: sheet.name })).toBeNull()
    expect(screen.getByText('正在讀取查驗單…')).toBeVisible()
    await waitFor(() => expect(fieldApi.get).toHaveBeenCalledWith('sheet-b'))
    fail(new Error('not found'))
    expect(
      await screen.findByText('無法讀取查驗單，請重新載入。'),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: '更正這一項' })).toBeNull()
    expect(screen.queryByText('內業照片編修與原圖對照')).toBeNull()
  })
})
