import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { StrictMode } from 'react'
import {
  createMemoryRouter,
  Link,
  Route,
  Routes,
  RouterProvider,
  useNavigate,
} from 'react-router'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  setSheetsTransport,
  SheetsTimeoutError,
  sheetsApi,
} from '../../../sheets/api'
import { createMockSheets } from '../../../sheets/mock'
import { PROJECT_ID } from '../../../sheets/mock'
import SheetListPage from './SheetListPage'
import { clearSheetListMemory } from '../listMemory'
import SheetDetailPage from '../detail/SheetDetailPage'
import { markSignedOut } from '../../../auth/sessionMemory'
import { listProjectMembers } from '../../projects/api'

vi.mock('../../projects/api', () => ({
  listProjectMembers: vi.fn(async () => []),
}))

const initialWidth = window.innerWidth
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
    <DataMemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/projects/:projectId/sheets"
          element={<SheetListPage canCreate={canCreate} />}
        />
      </Routes>
    </DataMemoryRouter>,
  )
  return { ...mock, restore, ...view }
}

afterEach(() => {
  releaseTransportForTest?.()
  releaseTransportForTest = undefined
  releaseScrollForTest?.()
  releaseScrollForTest = undefined
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: initialWidth,
  })
  testEpoch += 1
  vi.restoreAllMocks()
  vi.clearAllMocks()
  clearSheetListMemory()
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
})

describe('SheetListPage', () => {
  it('審查回歸：查閱者看不到草稿列、晶片、張數與選取說明', async () => {
    const app = setup(undefined, 'viewer')
    await screen.findAllByRole('table')
    const drafts = app.controls
      .world()
      .sheets.filter((s) => s.status === 'DRAFT')
    for (const draft of drafts)
      expect(
        document.querySelector(
          `a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`,
        ),
      ).toBeNull()
    const filters = document.querySelector('.sheet-filters')!
    expect(
      within(filters as HTMLElement).queryByRole('button', { name: /^草稿/ }),
    ).toBeNull()
    expect(document.querySelector('.sheet-results')).not.toHaveTextContent(
      '張草稿',
    )
    expect(document.querySelector('.sheet-results')).not.toHaveTextContent(
      '草稿一起派出',
    )
    app.restore()
  })

  it('審查回歸：刪除草稿後刷新清單', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const draft = app.controls
      .world()
      .sheets.find((s) => s.status === 'DRAFT')!
    const draftRow = document
      .querySelector(`a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`)!
      .closest('tr')!
    fireEvent.click(within(draftRow).getByRole('button', { name: '刪除草稿' }))
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    await screen.findByText('已刪除查驗單。')
    expect(app.controls.world().sheets.some((s) => s.id === draft.id)).toBe(
      false,
    )
    await waitFor(() =>
      expect(
        document.querySelector(
          `a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`,
        ),
      ).toBeNull(),
    )
    app.restore()
  })

  it('審查回歸：恢復作廢單後刷新清單', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    fireEvent.click(screen.getByText(/已作廢（/))
    const table = await screen.findByRole('table', { name: '已作廢查驗單' })
    fireEvent.click(within(table).getAllByRole('button', { name: '恢復' })[0])
    fireEvent.click(screen.getByRole('button', { name: '確認恢復' }))
    await screen.findByText('已恢復查驗單。已重新計入進度。')
    expect(app.controls.calls.some((c) => c.id === 'sheets.restore')).toBe(
      true,
    )
    app.restore()
  })

  it('審查回歸：載入更多重複的單只顯示一次', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const id = document
      .querySelector<HTMLAnchorElement>('.sheet-system tbody a')!
      .href.split('/')
      .at(-1)!
    const row = await sheetsApi.get(id)
    const before = document.querySelectorAll('.sheet-system tbody tr').length
    vi.spyOn(sheetsApi, 'list').mockResolvedValueOnce({
      items: [row, row],
      next_cursor: null,
    })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '載入更多' })).toBeNull(),
    )
    expect(document.querySelectorAll('.sheet-system tbody tr')).toHaveLength(
      before,
    )
    app.restore()
  })

  it('審查回歸：篩選隨版面寬度即時展開或收合', async () => {
    const width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    })
    const app = setup()
    await screen.findAllByRole('table')
    const details = document.querySelector('.sheet-filters')!
    expect(details).not.toHaveAttribute('open')
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1440,
    })
    fireEvent(window, new Event('resize'))
    await waitFor(() => expect(details).toHaveAttribute('open'))
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    })
    fireEvent(window, new Event('resize'))
    await waitFor(() => expect(details).not.toHaveAttribute('open'))
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: width,
    })
    app.restore()
  })

  it('審查回歸：未知列舉視為全部，不將未知值送出', async () => {
    const app = setup(
      `/projects/${PROJECT_ID}/sheets?view=ALIEN&inspection_type=ALIEN&in_report=ALIEN&dispatched_by_me=false`,
    )
    await screen.findAllByRole('table')
    const query = app.controls.calls.find((c) => c.id === 'sheets.list')!.args
      .query
    expect(query?.view).toBeUndefined()
    expect(query?.inspection_type).toBeUndefined()
    expect(query?.in_report).toBeUndefined()
    expect(query?.dispatched_by_me).toBeUndefined()
    app.restore()
  })

  it('審查回歸：組字不搜尋，結束後短延遲合併請求並替換歷史', async () => {
    const mock = createMockSheets()
    const undo = installTransport(mock.transport)
    const base = `/projects/${PROJECT_ID}/sheets`
    render(
      <DataMemoryRouter initialEntries={['/before', base]} initialIndex={1}>
        <BrowserBack />
        <Routes>
          <Route path="/before" element={<p>搜尋前的頁面</p>} />
          <Route
            path="/projects/:projectId/sheets"
            element={<SheetListPage />}
          />
        </Routes>
      </DataMemoryRouter>,
    )
    await screen.findAllByRole('table')
    const input =
      screen.getByPlaceholderText('分項名稱、檢查表、位置、送貨單號')
    const before = mock.controls.calls.filter(
      (c) => c.id === 'sheets.list',
    ).length
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'ㄉ' } })
    await new Promise((resolve) => setTimeout(resolve, 350))
    // sleep-sync: 等一段時間後確認組字中沒有送出查詢；斷言的是測試自己設好的狀態。
    expect(
      mock.controls.calls.filter((c) => c.id === 'sheets.list'),
    ).toHaveLength(before)
    fireEvent.compositionEnd(input, { data: '測', target: { value: '測' } })
    fireEvent.change(input, { target: { value: '測試' } })
    // sleep-sync: 輸入法組字中本來就不該送出查詢；斷言的是測試自己設好的狀態（沒有新請求）。
    expect(
      mock.controls.calls.filter((c) => c.id === 'sheets.list'),
    ).toHaveLength(before)
    await waitFor(() =>
      expect(
        mock.controls.calls.filter((c) => c.id === 'sheets.list').at(-1)?.args
          .query?.q,
      ).toBe('測試'),
    )
    expect(
      mock.controls.calls.filter((c) => c.id === 'sheets.list'),
    ).toHaveLength(before + 1)
    fireEvent.click(screen.getByRole('button', { name: '瀏覽器返回' }))
    expect(await screen.findByText('搜尋前的頁面')).toBeVisible()
    undo()
  })

  it('搜尋計時中點開查驗單，延遲明細載入完成後仍停在明細', async () => {
    const mock = createMockSheets()
    const undo = installTransport(mock.transport)
    const base = `/projects/${PROJECT_ID}/sheets`
    const target = mock.controls.world().sheets[0]!
    let releaseDetail!: () => void
    const detail = new Promise<void>((resolve) => {
      releaseDetail = resolve
    })
    const router = createMemoryRouter(
      [
        {
          path: '/projects/:projectId/sheets',
          element: <SheetListPage />,
        },
        {
          path: '/projects/:projectId/sheets/:sheetId',
          loader: async () => {
            await detail
            return null
          },
          element: <p>DEMO 明細已載入</p>,
        },
      ],
      { initialEntries: [base] },
    )
    render(<RouterProvider router={router} />)
    try {
      await screen.findAllByRole('table')
      const search =
        screen.getByPlaceholderText('分項名稱、檢查表、位置、送貨單號')
      fireEvent.change(search, { target: { value: 'DEMO 尚未送出的搜尋' } })
      const link = document.querySelector<HTMLAnchorElement>(
        `.sheet-system a[href="${base}/${target.id}"]`,
      )!
      fireEvent.click(link)
      await waitFor(() =>
        expect(router.state.navigation.location?.pathname).toBe(
          `${base}/${target.id}`,
        ),
      )
      await new Promise((resolve) => setTimeout(resolve, 320))
      releaseDetail()
      await screen.findByText('DEMO 明細已載入')
      expect(router.state.location.pathname).toBe(`${base}/${target.id}`)
    } finally {
      releaseDetail()
      undo()
    }
  })

  it('審查回歸：離開單頁後再從別處開單，不還原舊清單', async () => {
    const mock = createMockSheets()
    const undo = installTransport(mock.transport)
    const base = `/projects/${PROJECT_ID}/sheets`
    const other = mock.controls
      .world()
      .sheets.find((s) => s.status === 'PENDING')!
    render(
      <DataMemoryRouter initialEntries={[base]}>
        <Link to="/away">離開專案</Link>
        <Link to={`${base}/${other.id}`}>另一張單</Link>
        <Routes>
          <Route path="/away" element={<p>其他頁</p>} />
          <Route
            path="/projects/:projectId/sheets"
            element={<SheetListPage />}
          />
          <Route
            path="/projects/:projectId/sheets/:sheetId"
            element={<SheetDetailPage />}
          />
        </Routes>
      </DataMemoryRouter>,
    )
    await screen.findAllByRole('table')
    const reads = mock.controls.calls.filter(
      (c) => c.id === 'sheets.list',
    ).length
    fireEvent.click(
      document.querySelector<HTMLAnchorElement>('.sheet-system tbody a')!,
    )
    await waitFor(() =>
      expect(document.querySelector('.sheet-detail')).toBeInTheDocument(),
    )
    fireEvent.click(screen.getByRole('link', { name: '離開專案' }))
    fireEvent.click(screen.getByRole('link', { name: '另一張單' }))
    await screen.findByRole('heading', { name: other.name })
    fireEvent.click(screen.getByRole('link', { name: '返回查驗單清單' }))
    await screen.findAllByRole('table')
    expect(
      mock.controls.calls.filter((c) => c.id === 'sheets.list'),
    ).toHaveLength(reads + 1)
    undo()
  })

  it('審查回歸：批次超過50張停用並說明，可取消全選', async () => {
    const app = setup(undefined, 'manager', (mock) => {
      const world = mock.controls.world()
      const draft = world.sheets.find((s) => s.status === 'DRAFT')!
      world.sheets = Array.from({ length: 60 }, (_, i) => ({
        ...structuredClone(draft),
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      }))
    })
    // 60 列的畫面上，全頁 getByRole 要算整棵無障礙樹，改用便宜的查法。
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    fireEvent.click(
      within(document.querySelector('.sheet-selection-row')!).getByRole(
        'button',
        { name: /^全選這/ },
      ),
    )
    fireEvent.click(screen.getByText('載入更多'))
    await waitFor(() =>
      expect(document.querySelectorAll('.sheet-system tbody tr')).toHaveLength(
        60,
      ),
    )
    fireEvent.click(
      within(document.querySelector('.sheet-selection-row')!).getByRole(
        'button',
        { name: /^全選這/ },
      ),
    )
    expect(
      within(document.querySelector('[data-bottom-bar]')!).getByRole(
        'button',
        { name: '一起派出' },
      ),
    ).toBeDisabled()
    expect(screen.getByText(/一次最多派出 50 張/)).toBeVisible()
    expect(screen.getByText('下一步：').closest('p')).toHaveTextContent(
      '派出一次最多 50 張；目前選取 60 張草稿，請取消部分勾選後再按「一起派出」',
    )
    fireEvent.click(
      within(document.querySelector('.sheet-selection-row')!).getByText(
        '取消全選',
      ),
    )
    expect(screen.queryByText('一起派出')).toBeNull()
    app.restore()
  })

  it('審查回歸：批次409剔除已變更的列並重載，保留其餘勾選', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const drafts = app.controls
      .world()
      .sheets.filter((s) => s.status === 'DRAFT')
      .slice(0, 2)
    for (const draft of drafts)
      fireEvent.click(
        document
          .querySelector(
            `a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`,
          )!
          .closest('tr')!
          .querySelector('input')!,
      )
    const person = app.controls
      .world()
      .people.find((p) => p.role === 'inspector')!
    vi.mocked(listProjectMembers).mockResolvedValueOnce([
      {
        id: 'demo-member',
        user_id: person.id,
        username: 'demo',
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
    fireEvent.click(
      within(document.querySelector('[data-bottom-bar]')!).getByRole(
        'button',
        { name: '一起派出' },
      ),
    )
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByRole('option', { name: person.name_zh })
    const select = within(dialog).getByLabelText('派給（必填）')
    app.controls.failNext('sheets.dispatch_batch', {
      status: 409,
      code: 'inspection_task.invalid_transition',
      details: { task_ids: [drafts[0].id] },
    })
    drafts[0].status = 'PENDING'
    fireEvent.change(select, { target: { value: person.id } })
    fireEvent.click(screen.getByRole('button', { name: '確認派出' }))
    await screen.findByRole('alert')
    await waitFor(() =>
      expect(document.querySelector('[data-bottom-bar]')).toHaveTextContent(
        '草稿 1 張',
      ),
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/已移除 1 張/)
    app.restore()
  })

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

  it('全選與說明同區且先於分組，類型及負責人為一般文字', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const select = screen.getByRole('button', { name: /^全選這/ })
    const row = select.closest('.sheet-selection-row')!
    expect(row).toHaveTextContent('可以勾選多張一起處理')
    expect(
      row.compareDocumentPosition(document.querySelector('.sheet-system')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const table = screen.getAllByRole('table')[0]
    const cells = within(table).getAllByRole('row')[1].querySelectorAll('td')
    for (const index of [1, 3]) {
      expect(cells[index].querySelector('[data-audit-single]')).toBeNull()
      expect(cells[index]).not.toHaveTextContent(/^$/)
    }
    const draft = [
      ...document.querySelectorAll('.sheet-system tbody tr'),
    ].find((tr) => tr.textContent?.includes('刪除草稿'))!
    const next = draft.querySelector('.sheet-row-next')!
    expect(next).toHaveTextContent('還沒派出')
    expect(
      within(next as HTMLElement).getByRole('button', {
        name: '派出',
      }),
    ).toBeInTheDocument()
    expect(
      within(next as HTMLElement).getByRole('button', {
        name: '刪除草稿',
      }),
    ).toBeInTheDocument()
    app.restore()
  })

  it('混選說明只在頁面有草稿且同時選取草稿與已完成時顯示', async () => {
    const app = setup(undefined, 'manager')
    await screen.findAllByRole('table')
    const help = () =>
      document.querySelector('.sheet-selection-help')?.textContent ?? ''
    expect(help()).not.toContain('混選時')
    const world = app.controls.world()
    const visibleRows = [
      ...document.querySelectorAll<HTMLTableRowElement>(
        '.sheet-system tbody tr',
      ),
    ]
    const rowForStatus = (status: string) =>
      visibleRows.find((row) => {
        const id = row
          .querySelector<HTMLAnchorElement>('a[href*="/sheets/"]')
          ?.getAttribute('href')
          ?.split('/')
          .at(-1)
        return world.sheets.find((sheet) => sheet.id === id)?.status === status
      })!
    const draft = rowForStatus('DRAFT')
    const completed = rowForStatus('COMPLETED')
    fireEvent.click(within(draft).getByRole('checkbox'))
    expect(help()).not.toContain('混選時')
    fireEvent.click(within(completed).getByRole('checkbox'))
    expect(help()).toContain('混選時，派出只處理草稿；報告只收錄已完成的單。')
    fireEvent.click(within(draft).getByRole('checkbox'))
    expect(help()).not.toContain('混選時')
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
        <DataMemoryRouter initialEntries={[base]}>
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
        </DataMemoryRouter>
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
      <DataMemoryRouter initialEntries={[base]}>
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
      </DataMemoryRouter>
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
    const dialog = screen.getByRole('dialog', { name: '派出 1 張' })
    await within(dialog).findByRole('option', { name: person.name_zh })
    if (epoch !== testEpoch) return
    fireEvent.change(within(dialog).getByLabelText('派給（必填）'), {
      target: { value: person.id },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認派出' }))
    await screen.findByText(
      '已派出 1 張查驗單。現場人員會在「我的查驗單」看到。',
    )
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
  it('審查回歸：已選 B、單列派 A 且 A 衝突後，再按確認不會派 B', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const [b, a] = app.controls
      .world()
      .sheets.filter((s) => s.status === 'DRAFT')
    const rowOf = (id: string) =>
      document
        .querySelector(`a[href="/projects/${PROJECT_ID}/sheets/${id}"]`)!
        .closest('tr')!
    fireEvent.click(rowOf(b.id).querySelector('input')!)
    const person = app.controls
      .world()
      .people.find((p) => p.role === 'inspector')!
    vi.mocked(listProjectMembers).mockResolvedValue([
      {
        id: 'demo-member',
        user_id: person.id,
        username: 'demo',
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
    fireEvent.click(within(rowOf(a.id)).getByRole('button', { name: '派出' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByRole('option', { name: person.name_zh })
    fireEvent.change(within(dialog).getByLabelText('派給（必填）'), {
      target: { value: person.id },
    })
    a.status = 'PENDING'
    fireEvent.click(within(dialog).getByRole('button', { name: '確認派出' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(rowOf(a.id)).getByText(/這張剛被別人派出/)).toBeVisible()
    const dispatches = () =>
      app.controls.calls.filter((c) => c.id === 'sheets.dispatch_batch')
    expect(dispatches()).toHaveLength(1)
    expect(dispatches()[0].args.body).toMatchObject({ task_ids: [a.id] })
    // B 仍勾選，但必須由使用者重新按「一起派出」才會處理。
    expect(document.querySelector('[data-bottom-bar]')).toHaveTextContent(
      '草稿 1 張',
    )
    expect(dispatches()).toHaveLength(1)
    vi.mocked(listProjectMembers).mockReset()
    vi.mocked(listProjectMembers).mockResolvedValue([])
    app.restore()
  })

  it('審查回歸：已選 B、單列刪除 A 衝突後，關框說明且不派出 B', async () => {
    const app = setup()
    await screen.findAllByRole('table')
    const [b, a] = app.controls
      .world()
      .sheets.filter((s) => s.status === 'DRAFT')
    const rowOf = (id: string) =>
      document
        .querySelector(`a[href="/projects/${PROJECT_ID}/sheets/${id}"]`)!
        .closest('tr')!
    fireEvent.click(rowOf(b.id).querySelector('input')!)
    fireEvent.click(
      within(rowOf(a.id)).getByRole('button', { name: '刪除草稿' }),
    )
    app.controls.failNext('sheets.delete', {
      status: 409,
      code: 'inspection_task.invalid_transition',
    })
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(rowOf(a.id)).getByText(/剛被別人改過/)).toBeVisible()
    expect(
      app.controls.calls.some((c) => c.id === 'sheets.dispatch_batch'),
    ).toBe(false)
    app.restore()
  })

  it('審查回歸：換條件後，舊的載入更多延遲失敗不污染新條件', async () => {
    const mock = createMockSheets()
    mock.controls.setRole('manager')
    const world = mock.controls.world()
    const draft = world.sheets.find((s) => s.status === 'DRAFT')!
    world.sheets = Array.from({ length: 60 }, (_, i) => ({
      ...structuredClone(draft),
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    }))
    const holds: Array<() => void> = []
    const restore = installTransport((async (id, args) => {
      if (
        id === 'sheets.list' &&
        (args.query as { cursor?: string } | undefined)?.cursor
      )
        await new Promise<void>((resolve) => holds.push(resolve))
      return mock.transport(id, args)
    }) as typeof mock.transport)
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
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    fireEvent.click(screen.getByText('載入更多'))
    await waitFor(() => expect(holds).toHaveLength(1))
    // 全頁 getByRole 在 50 列上很慢，直接用 aria-label 找晶片。
    fireEvent.click(
      document.querySelector<HTMLButtonElement>(
        'button[aria-pressed][aria-label^="草稿，"]',
      )!,
    )
    await waitFor(() =>
      expect(
        mock.controls.calls.some(
          (c) => c.id === 'sheets.list' && c.args.query?.view === 'DRAFT',
        ),
      ).toBe(true),
    )
    await waitFor(() =>
      expect(screen.getByText('載入更多')).toBeInTheDocument(),
    )
    fireEvent.click(screen.getByText('載入更多'))
    await waitFor(() => expect(holds).toHaveLength(2))
    mock.controls.failNext('sheets.list', {
      status: 503,
      code: 'server.busy',
    })
    holds[0]()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('載入更多').closest('button')).toHaveAttribute(
      'aria-busy',
      'true',
    )
    holds[1]()
    await waitFor(() =>
      expect(document.querySelectorAll('.sheet-system tbody tr')).toHaveLength(
        60,
      ),
    )
    restore()
  })

  it.each(['success', 'failure'] as const)(
    '審查回歸：條件 A→B→A 往返後，舊 A 的載入更多延遲%s不污染新 A',
    async (outcome) => {
      const mock = createMockSheets()
      mock.controls.setRole('manager')
      const world = mock.controls.world()
      const draft = world.sheets.find((s) => s.status === 'DRAFT')!
      world.sheets = Array.from({ length: 60 }, (_, i) => ({
        ...structuredClone(draft),
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      }))
      const holds: Array<() => void> = []
      const restore = installTransport((async (id, args) => {
        if (
          id === 'sheets.list' &&
          (args.query as { cursor?: string } | undefined)?.cursor
        )
          await new Promise<void>((resolve) => holds.push(resolve))
        return mock.transport(id, args)
      }) as typeof mock.transport)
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
      const rows = () =>
        document.querySelectorAll('.sheet-system tbody tr').length
      const firstPages = () =>
        mock.controls.calls.filter(
          (c) =>
            c.id === 'sheets.list' &&
            !(c.args.query as { cursor?: string } | undefined)?.cursor,
        ).length
      const chip = (label: string) =>
        document.querySelector<HTMLButtonElement>(
          `button[aria-pressed][aria-label^="${label}，"]`,
        )!
      await waitFor(() => expect(rows()).toBe(50))
      fireEvent.click(screen.getByText('載入更多'))
      await waitFor(() => expect(holds).toHaveLength(1))
      fireEvent.click(chip('草稿'))
      await waitFor(() => expect(firstPages()).toBe(2))
      fireEvent.click(chip('全部'))
      await waitFor(() => expect(firstPages()).toBe(3))
      await waitFor(() =>
        expect(chip('全部')).toHaveAttribute('aria-pressed', 'true'),
      )
      await waitFor(() => expect(rows()).toBe(50))
      if (outcome === 'failure')
        mock.controls.failNext('sheets.list', {
          status: 503,
          code: 'server.busy',
        })
      holds[0]()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(rows()).not.toBeGreaterThan(50)
      expect(
        screen.getByText('載入更多').closest('button'),
      ).not.toHaveAttribute('aria-busy')
      restore()
    },
  )

  it('數字對得起來：晶片、組頭、總數與已作廢張數都和清單核對', async () => {
    const app = setup(undefined, 'manager')
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    // 把所有分頁載入完，再逐項核對畫面數字。
    for (let i = 0; i < 5 && screen.queryByText('載入更多'); i += 1) {
      const before = document.querySelectorAll('.sheet-system tbody tr').length
      fireEvent.click(screen.getByText('載入更多'))
      await waitFor(() =>
        expect(
          document.querySelectorAll('.sheet-system tbody tr').length,
        ).toBeGreaterThan(before),
      )
    }
    const world = app.controls.world()
    // 畫面上每列的狀態徽章是比對基準；統計數字都要等於這些列的張數。
    const statusOf = (row: Element) =>
      row.querySelector('td[data-label="狀態"] .badge-row')!.firstElementChild!
        .textContent!
    const allRows = [...document.querySelectorAll('.sheet-system tbody tr')]
    const countRows = (rows: Element[], label: string) =>
      rows.filter((r) => statusOf(r).startsWith(label)).length
    const chipCount = (label: string) =>
      Number(
        document
          .querySelector(`button[aria-pressed][aria-label^="${label}，"]`)!
          .getAttribute('aria-label')!
          .match(/(\d+) 張/)![1],
      )
    expect(chipCount('全部')).toBe(allRows.length)
    expect(chipCount('草稿')).toBe(countRows(allRows, '草稿'))
    expect(chipCount('待填')).toBe(countRows(allRows, '待填'))
    expect(chipCount('進行中')).toBe(countRows(allRows, '進行中'))
    expect(chipCount('已查完，缺失待處理')).toBe(
      countRows(allRows, '已查完，缺失待處理'),
    )
    expect(chipCount('已完成')).toBe(countRows(allRows, '已完成'))
    expect(document.body.textContent).toContain(
      `共 ${allRows.length} 張（含 ${countRows(allRows, '草稿')} 張草稿），${countRows(allRows, '待填')} 張待填`,
    )
    for (const type of ['進料', '施工', '測試'])
      expect(chipCount(type)).toBe(
        allRows.filter(
          (r) =>
            r.querySelector('td[data-label="類型"]')!.textContent === type,
        ).length,
      )
    // 每個系統組頭：已完成／非草稿張數與草稿張數
    for (const section of document.querySelectorAll('.sheet-system')) {
      const rows = [...section.querySelectorAll('tbody tr')]
      const heading = section.querySelector('h2')!.textContent!
      const draft = countRows(rows, '草稿')
      const done = countRows(rows, '已完成')
      if (rows.length > draft) {
        expect(heading).toContain(`${done}/${rows.length - draft} 完成`)
      } else {
        expect(heading).toContain('尚未派出')
        expect(heading).not.toContain('0/0')
      }
      if (draft) expect(heading).toContain(`另有 ${draft} 張草稿`)
      else expect(heading).not.toContain('另有')
    }
    // 已作廢
    fireEvent.click(screen.getByText(/^已作廢（/))
    const voided = world.sheets.filter((s) => s.status === 'CANCELLED').length
    await waitFor(() =>
      expect(document.querySelectorAll('.sheet-voided tbody tr').length).toBe(
        voided,
      ),
    )
    expect(screen.getByText(`已作廢（${voided}）`)).toBeInTheDocument()
    app.restore()
  })

  it('數字對得起來：選了狀態晶片後，類型張數與清單一致', async () => {
    const app = setup(undefined, 'manager')
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    const chip = (label: string) =>
      document.querySelector<HTMLButtonElement>(
        `button[aria-pressed][aria-label^="${label}，"]`,
      )!
    fireEvent.click(chip('已完成'))
    await waitFor(() =>
      expect(chip('已完成')).toHaveAttribute('aria-pressed', 'true'),
    )
    const total = Number(
      chip('已完成')
        .getAttribute('aria-label')!
        .match(/(\d+) 張/)![1],
    )
    await waitFor(() =>
      expect(document.querySelectorAll('.sheet-system tbody tr').length).toBe(
        total,
      ),
    )
    // 等統計跟著狀態重算，再逐項核對。
    await waitFor(() => {
      const sum = ['進料', '施工', '測試']
        .map((t) =>
          Number(
            chip(t)
              .getAttribute('aria-label')!
              .match(/(\d+) 張/)![1],
          ),
        )
        .reduce((a, b) => a + b, 0)
      expect(sum).toBe(total)
    })
    for (const type of ['進料', '施工', '測試'])
      expect(
        Number(
          chip(type)
            .getAttribute('aria-label')!
            .match(/(\d+) 張/)![1],
        ),
      ).toBe(
        [...document.querySelectorAll('.sheet-system tbody tr')].filter(
          (r) =>
            r.querySelector('td[data-label="類型"]')!.textContent === type,
        ).length,
      )
    app.restore()
  })

  it('手機：篩選與全選同一列，電腦：全選在說明那一列', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    })
    const app = setup(undefined, 'manager')
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    const toolbar = document.querySelector('.sheet-toolbar')!
    expect(toolbar.querySelector(':scope > .sheet-filters')).not.toBeNull()
    expect(
      within(toolbar as HTMLElement).getByRole('button', { name: /^全選這/ }),
    ).toBeInTheDocument()
    expect(document.querySelector('.sheet-selection-row')).toBeNull()
    app.restore()
    cleanup()
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1024,
    })
    const wide = setup(undefined, 'manager')
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    const row = document.querySelector<HTMLElement>('.sheet-selection-row')!
    expect(row).toHaveTextContent('可以勾選多張一起處理')
    expect(within(row).getByRole('button', { name: /^全選這/ })).toBeVisible()
    expect(
      document.querySelector('.sheet-toolbar .sheet-toolbar-actions'),
    ).toBeNull()
    wide.restore()
  })

  it('位置名冊初載失敗：只補位置，按重新載入後可選，系統與批次不重抓', async () => {
    const app = setup(undefined, 'manager', (mock) =>
      mock.controls.failNext('zones.list', {
        status: 503,
        code: 'server.busy',
      }),
    )
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    await screen.findByText(/選項沒讀到/)
    const zoneSelect = () =>
      document.querySelector<HTMLSelectElement>(
        '.sheet-extra-fields select:nth-of-type(1)',
      )
    const zoneName = app.controls.world().zones[0].name
    const optionTexts = () =>
      [...document.querySelectorAll('.sheet-extra-fields option')].map(
        (o) => o.textContent,
      )
    expect(optionTexts()).not.toContain(zoneName)
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() => expect(optionTexts()).toContain(zoneName))
    expect(screen.queryByText(/選項沒讀到/)).toBeNull()
    const calls = (id: string) =>
      app.controls.calls.filter((c) => c.id === id).length
    expect(calls('zones.list')).toBe(2)
    expect(calls('systems.list')).toBe(1)
    expect(calls('batches.list')).toBe(1)
    expect(zoneSelect()).not.toBeNull()
    app.restore()
  })

  it('單列刪除逾時：結果未知，提示重新載入核對，不顯示失敗或成功', async () => {
    const app = setup(undefined, 'manager')
    await waitFor(() =>
      expect(document.querySelector('.sheet-system tbody tr')).not.toBeNull(),
    )
    const draft = app.controls
      .world()
      .sheets.find((s) => s.status === 'DRAFT')!
    const row = document
      .querySelector(`a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`)!
      .closest('tr')!
    app.restore()
    const wrapped = installTransport((async (id, args) => {
      if (id === 'sheets.delete') throw new SheetsTimeoutError('DELETE')
      return app.transport(id, args)
    }) as typeof app.transport)
    fireEvent.click(within(row).getByRole('button', { name: '刪除草稿' }))
    fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText('還不確定有沒有成功，請重新載入確認。')
    expect(screen.queryByText('已刪除查驗單。')).toBeNull()
    const lists = () =>
      app.controls.calls.filter((c) => c.id === 'sheets.list').length
    const before = lists()
    fireEvent.click(within(dialog).getByRole('button', { name: '重新載入' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(lists()).toBeGreaterThan(before))
    wrapped()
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

it.each([false, true])(
  '#1305：派出後讀回失敗=%s，完成提示等待清單',
  async (readFails) => {
    const app = setup()
    await screen.findAllByRole('table')
    const draft = app.controls
      .world()
      .sheets.find((s) => s.status === 'DRAFT')!
    const person = app.controls
      .world()
      .people.find((p) => p.role === 'inspector')!
    vi.mocked(listProjectMembers).mockResolvedValueOnce([
      {
        id: 'DEMO-member',
        user_id: person.id,
        username: 'DEMO',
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
    const originalList = sheetsApi.list.bind(sheetsApi)
    let release!: (data: Awaited<ReturnType<typeof sheetsApi.list>>) => void
    let reject!: (error: Error) => void
    const pending = new Promise<Awaited<ReturnType<typeof sheetsApi.list>>>(
      (resolve, fail) => {
        release = resolve
        reject = fail
      },
    )
    const nextRead = vi
      .spyOn(sheetsApi, 'list')
      .mockImplementationOnce(() => pending)
    const link = document.querySelector<HTMLAnchorElement>(
      `a[href="/projects/${PROJECT_ID}/sheets/${draft.id}"]`,
    )!
    fireEvent.click(link.closest('tr')!.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /一起派出/ }))
    const dialog = screen.getByRole('dialog', { name: '派出 1 張' })
    await within(dialog).findByRole('option', { name: person.name_zh })
    fireEvent.change(within(dialog).getByLabelText('派給（必填）'), {
      target: { value: person.id },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: '確認派出' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText(/已派出 1 張查驗單/)).toBeNull()
    expect(screen.getByText('派出已登記，正在更新清單…')).toHaveClass(
      'notice-info',
    )
    // 等實際讀回掛上處理器再回網路錯誤，避免先拒絕尚未使用的 Promise。
    await waitFor(() => expect(nextRead).toHaveBeenCalledTimes(1))
    if (readFails) {
      reject(new Error('DEMO read failed'))
      expect(
        await screen.findByText(
          '派出已登記，但最新清單尚未讀到，請重新載入。',
        ),
      ).toHaveClass('notice-warning')
      expect(screen.queryByText(/已派出 1 張查驗單/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    } else release(await originalList(PROJECT_ID))
    expect(await screen.findByText(/已派出 1 張查驗單/)).toHaveClass(
      'notice-success',
    )
    app.restore()
  },
)

it('清單總張數旁說明含幾張草稿，不改現有統計', async () => {
  const app = setup(undefined, 'engineer')
  const count = app.controls
    .world()
    .sheets.filter((sheet) => sheet.status === 'DRAFT').length
  expect(count).toBeGreaterThan(0)
  const stats = await sheetsApi.stats(PROJECT_ID)
  await waitFor(() =>
    expect(screen.getByText('現在：').parentElement).toHaveTextContent(
      `共 ${stats.total} 張（含 ${count} 張草稿）`,
    ),
  )
})

it('全草稿不用零分母，下一步指向可派出的張數', async () => {
  const app = setup(undefined, 'manager', (mock) => {
    const world = mock.controls.world()
    world.sheets = world.sheets.filter((sheet) => sheet.status === 'DRAFT')
  })
  await screen.findAllByRole('table')
  expect(screen.queryByText(/0\/0 完成/)).not.toBeInTheDocument()
  expect(screen.getByText('下一步：').closest('p')).toHaveTextContent(
    /勾選草稿.*派出/,
  )
  app.restore()
})

it('混選分清派出與報告各處理哪些單', async () => {
  const app = setup(undefined, 'manager')
  await screen.findAllByRole('table')
  fireEvent.click(screen.getByRole('button', { name: /^全選這/ }))
  const bar = screen
    .getByRole('button', { name: '一起派出' })
    .closest('.bottom-bar')!
  expect(bar).toHaveTextContent(/派出只處理.*草稿/)
  expect(bar).toHaveTextContent(/報告只收錄.*已完成/)
  app.restore()
})
