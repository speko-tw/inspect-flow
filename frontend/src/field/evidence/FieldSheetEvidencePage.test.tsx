import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useParams } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as authApi from '../../auth/api'
import { currentUserFixture } from '../../testing/contractFixtures'
import { HttpError } from '../../http'
import { fieldApi, setSheetsTransport } from '../../sheets'
import { createMockSheets } from '../../sheets/mock'
import TaskDetail from '../TaskDetail'

function FieldSheetEvidencePage() {
  const { id = '' } = useParams()
  return <TaskDetail key={id} taskId={id} />
}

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
  it('缺失分頁顯示該查驗單的缺失總數', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const world = mock.controls.world()
    const sheet = world.sheets.find(
      (row) => (world.deficiencies.get(row.id)?.length ?? 0) > 0,
    )!
    const [first] = world.deficiencies.get(sheet.id)!
    world.deficiencies.set(sheet.id, [
      first,
      { ...first, id: `${first.id}-2` },
      { ...first, id: `${first.id}-3` },
    ])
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
    const deficiencies = await screen.findByRole('tab', {
      name: /缺失與處置/,
    })
    expect(deficiencies).toHaveTextContent('缺失與處置（3）')
  })
  it('讀取錯誤提供就地回饋', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    vi.spyOn(fieldApi, 'get').mockRejectedValue(new HttpError(404))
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
      await screen.findByRole('heading', {
        name: '找不到這張單',
      }),
    ).toBeVisible()
  })
  it('進行中依真實填齊進度顯示下一步與剩餘項數', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const item = (await fieldApi.list()).items.find(
      (row) => row.status === 'IN_PROGRESS',
    )!
    const sheet = await fieldApi.get(item.id)
    const remaining =
      sheet.progress.point_count - sheet.progress.complete_count
    expect(remaining).toBeGreaterThan(0)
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
      await screen.findByRole('button', {
        name: /繼續填寫（還剩 \d+ 項）/,
      }),
    ).toBeVisible()
    const next = screen.getByText('從第一個沒填齊的項目接著填')
    expect(next).toBeVisible()
    expect(next).toHaveTextContent('從第一個沒填齊的項目接著填')
  })
  it('同一份表格保留不適用原因與備註，暫存不誤標成已完成', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const sheet = mock.controls
      .world()
      .sheets.find((row) => row.status === 'COMPLETED')!
    const results = mock.controls.world().results.get(sheet.id)!
    const result = results[0]
    result.outcome = 'NA'
    result.na_reason = 'DEMO 不適用原因'
    result.comment = 'DEMO 另有備註'
    const draftPoint = sheet.points.find(
      (row) => row.point_id !== result.point_id,
    )!
    mock.controls.world().results.set(sheet.id, [result])
    mock.controls.world().drafts.set(sheet.id, [
      {
        point_id: draftPoint.point_id,
        version: 1,
        outcome: 'FAIL',
        severity: null,
        comment: null,
        na_kind: null,
        na_reason: null,
        measurements: [],
        saved_by: mock.controls.world().people[0],
        updated_at: '2026-12-25T00:00:00Z',
      },
    ])
    render(
      <MemoryRouter initialEntries={[`/sheets/${sheet.id}/photos?tab=items`]}>
        <Routes>
          <Route
            path="/sheets/:id/photos"
            element={<FieldSheetEvidencePage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('list', { name: '檢查項目' })).toBeVisible()
    expect(screen.getByText('不適用原因：DEMO 不適用原因')).toBeVisible()
    expect(screen.getByText('備註：DEMO 另有備註')).toBeVisible()
    expect(screen.getByText('已暫存，還沒填齊')).toBeVisible()
    expect(screen.getByText('還要補嚴重度')).toBeVisible()
  })
  it('切換單識別碼後立即清除舊單，讀取失敗不沿用舊權限或照片', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const sheet = (await fieldApi.list()).items[0]
    const get = fieldApi.get.bind(fieldApi)
    let fail: () => void = () => {}
    vi.spyOn(fieldApi, 'get').mockImplementation((id) =>
      id === 'sheet-b'
        ? new Promise((_, reject) => {
            fail = () => reject(new HttpError(404))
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
    expect(screen.getByText('正在載入查驗單…')).toBeVisible()
    await waitFor(() => expect(fieldApi.get).toHaveBeenCalledWith('sheet-b'))
    fail()
    expect(
      await screen.findByRole('heading', {
        name: '找不到這張單',
      }),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: '更正這一項' })).toBeNull()
    expect(screen.queryByText('內業照片編修與原圖對照')).toBeNull()
  })
  it.each(['INTAKE', 'TEST'] as const)(
    '只顯示%s對應的基本資料',
    async (type) => {
      const mock = createMockSheets()
      restore = setSheetsTransport(mock.transport)
      const record = mock.controls
        .world()
        .sheets.find(
          (row) => row.inspection_type === type && row.status !== 'DRAFT',
        )!
      expect(record).toBeDefined()
      if (type === 'INTAKE') {
        expect(record.intake).not.toBeNull()
        record.intake!.received_qty = '12.5'
        record.intake!.received_qty_unit = '公尺'
      }
      render(
        <MemoryRouter initialEntries={[`/sheets/${record.id}/photos`]}>
          <Routes>
            <Route
              path="/sheets/:id/photos"
              element={<FieldSheetEvidencePage />}
            />
          </Routes>
        </MemoryRouter>,
      )
      if (type === 'INTAKE') {
        await screen.findByRole('heading', { name: record.name })
        expect(screen.queryByText('進貨數量')).not.toBeInTheDocument()
        expect(screen.queryByText('12.5 公尺')).not.toBeInTheDocument()
        expect(screen.queryByText('測試壓力')).toBeNull()
      } else {
        await screen.findByRole('heading', { name: record.name })
        fireEvent.click(screen.getByText('更多資料'))
        expect(await screen.findByText('測試壓力')).toBeVisible()
        expect(screen.getByText('介質')).toBeVisible()
        expect(screen.queryByText('進貨數量')).toBeNull()
      }
    },
  )
  it('已完成單顯示檢查人員、日期與代登資訊', async () => {
    const mock = createMockSheets()
    restore = setSheetsTransport(mock.transport)
    const record = mock.controls
      .world()
      .sheets.find((row) => row.status === 'COMPLETED')!
    expect(record).toBeDefined()
    record.proxy_entry = true
    record.actual_inspector = 'DEMO 實際查驗人'
    record.inspection_date = '2026-12-25'
    render(
      <MemoryRouter initialEntries={[`/sheets/${record.id}/photos`]}>
        <Routes>
          <Route
            path="/sheets/:id/photos"
            element={<FieldSheetEvidencePage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: record.name })
    fireEvent.click(screen.getByText('更多資料'))
    expect(await screen.findByText('代填資訊')).toBeVisible()
    expect(screen.getByText('DEMO 實際查驗人')).toBeVisible()
    expect(screen.getByText('檢查日期')).toBeVisible()
  })

  it('填別人的待填單先問，取消不開始，答應才開始一次並進第一個項目', async () => {
    const mock = createMockSheets()
    vi.spyOn(authApi, 'fetchCurrentUser').mockResolvedValue(
      currentUserFixture({ id: mock.controls.world().people[0].id }),
    )
    restore = setSheetsTransport(mock.transport)
    const record = mock.controls
      .world()
      .sheets.find((row) => row.status === 'PENDING')!
    expect(record).toBeDefined()
    record.assignee = {
      id: mock.controls.world().people[1].id,
      name_zh: 'DEMO 其他查驗人',
    }
    render(
      <MemoryRouter initialEntries={[`/sheets/${record.id}/photos`]}>
        <Routes>
          <Route
            path="/sheets/:id/photos"
            element={<FieldSheetEvidencePage />}
          />
          <Route
            path="/sheets/:id/fill/:pointId"
            element={<p>進入填寫頁</p>}
          />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: '開始填寫' }))
    await screen.findByRole('button', { name: '由我來填' })
    expect(
      mock.controls.calls.filter((call) => call.id === 'sheets.start'),
    ).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '開始填寫' }))
    fireEvent.click(await screen.findByRole('button', { name: '由我來填' }))
    expect(await screen.findByText('進入填寫頁')).toBeVisible()
    expect(
      mock.controls.calls.filter((call) => call.id === 'sheets.start'),
    ).toHaveLength(1)
  })
})
