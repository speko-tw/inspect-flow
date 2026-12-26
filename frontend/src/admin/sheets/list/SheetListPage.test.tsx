import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setSheetsTransport, sheetsApi } from '../../../sheets/api'
import { createMockSheets } from '../../../sheets/mock'
import { PROJECT_ID } from '../../../sheets/mock'
import SheetListPage, { clearSheetListMemory } from './SheetListPage'
import SheetDetailPage from '../detail/SheetDetailPage'
import { markSignedOut } from '../../../auth/sessionMemory'
import { listProjectMembers } from '../../projects/api'

vi.mock('../../projects/api', () => ({
  listProjectMembers: vi.fn(async () => []),
}))

let testEpoch = 0
let releaseTransportForTest: (() => void) | undefined
let releaseScrollForTest: (() => void) | undefined

/** 逾時的案例仍可能繼續執行，禁止舊還原函式覆蓋下一案例的 transport。 */
function installTransport(
  transport: Parameters<typeof setSheetsTransport>[0],
) {
  const epoch = testEpoch
  const release = setSheetsTransport(transport)
  let active = true
  const restore = () => {
    if (!active || epoch !== testEpoch) return
    active = false
    release()
  }
  releaseTransportForTest = restore
  return restore
}

function BrowserBack() {
  const navigate = useNavigate()
  return <button onClick={() => navigate(-1)}>瀏覽器返回</button>
}

function setup(
  initialEntry = `/projects/${PROJECT_ID}/sheets`,
  role?: 'viewer' | 'inspector' | 'engineer' | 'manager',
  configure?: (mock: ReturnType<typeof createMockSheets>) => void,
  canCreate = false,
) {
  const mock = createMockSheets()
  if (role) mock.controls.setRole(role)
  configure?.(mock)
  const restore = installTransport(mock.transport)
  const view = render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/projects/:projectId/sheets"
          element={<SheetListPage canCreate={canCreate} />}
        />
      </Routes>
    </MemoryRouter>,
  )
  return { ...mock, restore, ...view }
}

afterEach(() => {
  releaseTransportForTest?.()
  releaseTransportForTest = undefined
  releaseScrollForTest?.()
  releaseScrollForTest = undefined
  testEpoch += 1
  vi.clearAllMocks()
  clearSheetListMemory()
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
})

describe('SheetListPage', () => {
  it('狀態先於類型，更多篩選可收合且可逐一移除條件', async () => {
    const app = setup(`/projects/${PROJECT_ID}/sheets?in_report=NONE`)
    await screen.findAllByRole('table')
    const filters = document.querySelector('.sheet-filters')!
    const groups = within(filters as HTMLElement).getAllByRole('group')
    expect(groups[0]).toHaveAccessibleName('狀態')
    expect(groups[1]).toHaveAccessibleName('類型')
    const more = document.querySelector('.sheet-more-filters')!
    expect(more).not.toHaveAttribute('open')
    expect(more.querySelector('summary')).toHaveTextContent('更多篩選（1）')
    fireEvent.click(more.querySelector('summary')!)
    expect(screen.getByLabelText('批次')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /移除報告/ }))
    await waitFor(() =>
      expect(more.querySelector('summary')).toHaveTextContent(/^更多篩選$/),
    )
    app.restore()
  })

  it.each([
    [true, '按「＋ 開查驗單」'],
    [false, '請找專案經理確認'],
  ] as const)('零筆時依開單權限給出下一步：%s', async (canCreate, next) => {
    const app = setup(
      undefined,
      canCreate ? 'manager' : 'viewer',
      (mock) => mock.controls.reset({ scenario: 'empty' }),
      canCreate,
    )
    await screen.findByText('還沒有查驗單。')
    const status = screen.getByText('下一步：').closest('p')
    expect(status).toHaveTextContent(next)
    expect(status).not.toHaveTextContent('點名稱')
    app.restore()
  })

  it('篩選無結果時引導清除篩選', async () => {
    const app = setup(`/projects/${PROJECT_ID}/sheets?q=不存在的分項名稱`)
    await screen.findByText('這個範圍沒有查驗單。')
    const status = screen.getByText('下一步：').closest('p')
    expect(status).toHaveTextContent('清除篩選')
    expect(status).not.toHaveTextContent('點名稱')
    app.restore()
  })

  it('主清單不載入已作廢單，展開後才查詢 VOIDED', async () => {
    const app = setup()
    await screen.findByRole('heading', { name: '查驗單' })
    await waitFor(() =>
      expect(
        app.controls.calls.some((call) => call.id === 'sheets.list'),
      ).toBe(true),
    )
    expect(
      app.controls.calls.some(
        (call) =>
          call.id === 'sheets.list' && call.args.query?.view === 'VOIDED',
      ),
    ).toBe(false)
    const main = app.controls.calls.find(
      (call) =>
        call.id === 'sheets.list' && call.args.query?.view !== 'VOIDED',
    )
    expect(main?.args.query?.view).toBeUndefined()

    fireEvent.click(screen.getByText(/已作廢（/))
    await waitFor(() =>
      expect(
        app.controls.calls.some(
          (call) =>
            call.id === 'sheets.list' && call.args.query?.view === 'VOIDED',
        ),
      ).toBe(true),
    )
    app.restore()
  })

  it('搜尋條件會傳給 API，移除條件後回到無搜尋', async () => {
    const app = setup()
    await screen.findByRole('heading', { name: '查驗單' })
    await waitFor(() =>
      expect(
        app.controls.calls.some((call) => call.id === 'sheets.list'),
      ).toBe(true),
    )
    const search =
      screen.getByPlaceholderText('分項名稱、檢查表、位置、送貨單號')
    fireEvent.change(search, { target: { value: '避震器' } })
    await waitFor(() =>
      expect(
        app.controls.calls.some(
          (call) =>
            call.id === 'sheets.list' && call.args.query?.q === '避震器',
        ),
      ).toBe(true),
    )
    fireEvent.click(screen.getByRole('button', { name: /移除搜尋/ }))
    await waitFor(() =>
      expect(
        app.controls.calls.filter((call) => call.id === 'sheets.list').at(-1)
          ?.args.query?.q,
      ).toBeUndefined(),
    )
    app.restore()
  })

  it('跨篩選保留已選草稿並顯示隱藏張數', async () => {
    const app = setup()
    await screen.findByRole('heading', { name: '查驗單' })
    await screen.findAllByRole('table')
    const draftRecord = app.controls
      .world()
      .sheets.find((sheet) => sheet.status === 'DRAFT')
    const draft = draftRecord && (await sheetsApi.get(draftRecord.id))
    expect(draft).toBeDefined()
    const name = draft?.name ?? ''
    const link = document.querySelector<HTMLAnchorElement>(
      `a[href="/projects/${PROJECT_ID}/sheets/${draft?.id}"]`,
    )
    expect(link?.textContent).toBe(name)
    fireEvent.click(link!.closest('tr')!.querySelector('input')!)
    fireEvent.change(
      screen.getByPlaceholderText('分項名稱、檢查表、位置、送貨單號'),
      { target: { value: '不存在的項目' } },
    )
    await waitFor(() =>
      expect(document.querySelector('[data-bottom-bar]')).toHaveTextContent(
        '已選 1 張（其中 1 張被篩選隱藏）',
      ),
    )
    app.restore()
  })

  it('viewer 不顯示不可用的草稿操作', async () => {
    const app = setup(undefined, 'viewer')
    await screen.findByRole('heading', { name: '查驗單' })
    await screen.findAllByRole('table')
    const draft = app.controls
      .world()
      .sheets.find((sheet) => sheet.status === 'DRAFT')
    expect(draft).toBeDefined()
    expect(screen.queryByRole('button', { name: '派出' })).toBeNull()
    expect(screen.queryByRole('button', { name: '刪除草稿' })).toBeNull()
    app.restore()
  })
  it('統計讀取失敗仍保留可操作的清單', async () => {
    const app = setup(undefined, undefined, (mock) => {
      mock.controls.failNext('sheets.stats', {
        status: 503,
        code: 'server.busy',
      })
    })
    await screen.findAllByRole('table')
    expect(screen.getByText(/暫時無法讀取張數/)).toBeVisible()
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0)
    app.restore()
  })

  it('已作廢區開啟時換篩選會重新向資料層查詢', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    fireEvent.click(screen.getByText(/已作廢（/))
    await waitFor(() =>
      expect(
        app.controls.calls.some(
          (c) => c.id === 'sheets.list' && c.args.query?.view === 'VOIDED',
        ),
      ).toBe(true),
    )
    fireEvent.change(
      screen.getByPlaceholderText('分項名稱、檢查表、位置、送貨單號'),
      { target: { value: 'DEMO' } },
    )
    await waitFor(() =>
      expect(
        app.controls.calls.some(
          (c) =>
            c.id === 'sheets.list' &&
            c.args.query?.view === 'VOIDED' &&
            c.args.query.q === 'DEMO',
        ),
      ).toBe(true),
    )
    app.restore()
  })
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    '返回保留載入頁與捲動；StrictMode %s，瀏覽器返回 %s',
    async (strict, historyBack) => {
      // 案例已逾時時只停止後續操作；原失敗與所有有效案例的斷言均保留。
      const epoch = testEpoch
      const mock = createMockSheets()
      const undo = installTransport(mock.transport)
      const base = `/projects/${PROJECT_ID}/sheets`
      const content = (
        <MemoryRouter initialEntries={[base]}>
          <BrowserBack />
          <Routes>
            <Route
              path="/projects/:projectId/sheets"
              element={<SheetListPage cacheOwner="DEMO-user" />}
            />
            <Route
              path="/projects/:projectId/sheets/:sheetId"
              element={<SheetDetailPage />}
            />
          </Routes>
        </MemoryRouter>
      )
      render(strict ? <StrictMode>{content}</StrictMode> : content)
      await screen.findAllByRole('table')
      if (epoch !== testEpoch) return
      const initialReads = mock.controls.calls.filter(
        (call) => call.id === 'sheets.list',
      ).length
      // StrictMode 開發期重播 effect；重新掛載須與這次初載的讀取次數相同。
      expect(initialReads).toBe(strict ? 2 : 1)
      fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
      await waitFor(() =>
        expect(
          screen.queryByRole('button', {
            name: '載入更多',
          }),
        ).toBeNull(),
      )
      if (epoch !== testEpoch) return
      const rows = document.querySelectorAll('.sheet-system tbody tr').length
      expect(rows).toBeGreaterThan(50)
      const calls = mock.controls.calls.filter(
        (c) => c.id === 'sheets.list',
      ).length
      Object.defineProperty(window, 'scrollY', {
        configurable: true,
        value: 720,
      })
      const restoredRows: number[] = []
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
        restoredRows.push(
          document.querySelectorAll('.sheet-system tbody tr').length,
        )
      })
      releaseScrollForTest = () => scroll.mockRestore()
      fireEvent.click(
        document.querySelector<HTMLAnchorElement>('.sheet-system tbody a')!,
      )
      await waitFor(() =>
        expect(document.querySelector('.sheet-detail')).toBeInTheDocument(),
      )
      if (epoch !== testEpoch) return
      if (historyBack)
        fireEvent.click(screen.getByRole('button', { name: '瀏覽器返回' }))
      else
        fireEvent.click(screen.getByRole('link', { name: '返回查驗單清單' }))
      await screen.findAllByRole('table')
      if (epoch !== testEpoch) return
      expect(document.querySelectorAll('.sheet-system tbody tr').length).toBe(
        rows,
      )
      expect(
        mock.controls.calls.filter((c) => c.id === 'sheets.list').length,
      ).toBe(calls)
      expect(scroll).toHaveBeenCalledWith(0, 720)
      expect(restoredRows.every((count) => count === rows)).toBe(true)
      fireEvent.click(
        document.querySelector<HTMLAnchorElement>('.sheet-system tbody a')!,
      )
      await waitFor(() =>
        expect(document.querySelector('.sheet-detail')).toBeInTheDocument(),
      )
      if (epoch !== testEpoch) return
      const back = screen.getByRole('link', { name: '返回查驗單清單' })
      markSignedOut()
      fireEvent.click(back)
      await waitFor(() =>
        expect(
          mock.controls.calls.filter((c) => c.id === 'sheets.list').length,
        ).toBe(calls + initialReads),
      )
      if (epoch !== testEpoch) return
      await waitFor(() =>
        expect(
          document.querySelectorAll('.sheet-system tbody tr').length,
        ).toBe(50),
      )
      if (epoch !== testEpoch) return
      scroll.mockRestore()
      releaseScrollForTest = undefined
      undo()
    },
  )
  it('數字初載失敗不搶焦點，主動重試失敗才聚焦', async () => {
    const app = setup(undefined, undefined, (mock) => {
      mock.controls.failNext('sheets.stats', {
        status: 503,
        code: 'server.busy',
      })
    })
    const initial = await screen.findByRole('alert')
    expect(initial).not.toHaveFocus()
    app.controls.failNext('sheets.stats', { status: 503, code: 'server.busy' })
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    app.restore()
  })
  it('不同帳號不會沿用前一帳號的返回快取', async () => {
    const mock = createMockSheets()
    const undo = installTransport(mock.transport)
    const base = `/projects/${PROJECT_ID}/sheets`
    const app = (owner: string) => (
      <MemoryRouter initialEntries={[base]}>
        <Routes>
          <Route
            path="/projects/:projectId/sheets"
            element={<SheetListPage cacheOwner={owner} />}
          />
          <Route
            path="/projects/:projectId/sheets/:sheetId"
            element={<SheetDetailPage />}
          />
        </Routes>
      </MemoryRouter>
    )
    const view = render(app('DEMO-first'))
    await screen.findAllByRole('table')
    fireEvent.click(
      document.querySelector<HTMLAnchorElement>('.sheet-system tbody a')!,
    )
    await waitFor(() =>
      expect(document.querySelector('.sheet-detail')).toBeInTheDocument(),
    )
    view.rerender(app('DEMO-second'))
    const reads = mock.controls.calls.filter(
      (c) => c.id === 'sheets.list',
    ).length
    fireEvent.click(screen.getByRole('link', { name: '返回查驗單清單' }))
    await waitFor(() =>
      expect(
        mock.controls.calls.filter((c) => c.id === 'sheets.list').length,
      ).toBe(reads + 1),
    )
    undo()
  })
  it('概況帶入所有完成單時，條件列如實保留完成範圍', async () => {
    const app = setup(
      `/projects/${PROJECT_ID}/sheets?view=COMPLETED&in_report=NONE`,
    )
    await screen.findAllByRole('table')
    expect(
      screen.getByRole('button', {
        name: /移除狀態：已完成（含缺失待處理）/,
      }),
    ).toBeVisible()
    expect(
      app.controls.calls.some(
        (call) =>
          call.id === 'sheets.list' &&
          call.args.query?.view === 'COMPLETED' &&
          call.args.query.in_report === 'NONE',
      ),
    ).toBe(true)
    app.restore()
  })
  it('勾選草稿後一起派出，只送選取的單與名冊中的查核人員', async () => {
    const epoch = testEpoch
    const app = setup()
    await screen.findAllByRole('table')
    if (epoch !== testEpoch) return
    const draft = app.controls
      .world()
      .sheets.find((s) => s.status === 'DRAFT')!
    const person = app.controls
      .world()
      .people.find((p) => p.role === 'inspector')!
    vi.mocked(listProjectMembers).mockResolvedValueOnce([
      {
        id: 'demo-member',
        user_id: person.id,
        username: 'demo-inspector',
        role_id: 'inspector',
        role_name: '查核人員',
        name_zh: person.name_zh,
        company_id: null,
        company_name: null,
        is_active: true,
        is_effectively_active: true,
        is_deleted: false,
      },
    ])
    const link = document.querySelector<HTMLAnchorElement>(
      `a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`,
    )!
    fireEvent.click(link.closest('tr')!.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /一起派出/ }))
    const dialog = screen.getByRole('dialog', { name: '派給誰？' })
    await within(dialog).findByRole('option', { name: person.name_zh })
    if (epoch !== testEpoch) return
    fireEvent.change(within(dialog).getByLabelText('派給（必填）'), {
      target: { value: person.id },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認派出' }))
    await screen.findByText('已派出 1 張查驗單。')
    if (epoch !== testEpoch) return
    await waitFor(() =>
      expect(
        app.controls.world().sheets.find((s) => s.id === draft.id)?.status,
      ).toBe('PENDING'),
    )
    if (epoch !== testEpoch) return
    expect(
      app.controls.calls.find((c) => c.id === 'sheets.dispatch_batch')?.args
        .body,
    ).toEqual({ task_ids: [draft.id], assignee_id: person.id })
    app.restore()
  })
  it('載入更多失敗保留原列，重試沿用同一游標', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const before = document.querySelectorAll('.sheet-system tbody tr').length
    app.controls.failNext('sheets.list', { status: 503, code: 'server.busy' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findByRole('alert')
    expect(document.querySelectorAll('.sheet-system tbody tr').length).toBe(
      before,
    )
    const failedCursor = app.controls.calls
      .filter((c) => c.id === 'sheets.list')
      .at(-1)?.args.query?.cursor
    expect(failedCursor).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await waitFor(() =>
      expect(
        document.querySelectorAll('.sheet-system tbody tr').length,
      ).toBeGreaterThan(before),
    )
    expect(
      app.controls.calls.filter((c) => c.id === 'sheets.list').at(-1)?.args
        .query?.cursor,
    ).toBe(failedCursor)
    app.restore()
  })

  it('切換狀態晶片保留鍵盤焦點並向資料層篩選', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const chip = screen.getByRole('button', { name: /^待填，/ })
    chip.focus()
    fireEvent.click(chip)
    await waitFor(() => expect(chip).toHaveAttribute('aria-pressed', 'true'))
    await waitFor(() =>
      expect(
        app.controls.calls.some(
          (c) => c.id === 'sheets.list' && c.args.query?.view === 'PENDING',
        ),
      ).toBe(true),
    )
    await screen.findAllByRole('table')
    expect(chip).toHaveFocus()
    app.restore()
  })
})
