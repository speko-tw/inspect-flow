import userEvent from '@testing-library/user-event'
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fieldApi, SheetsApiError } from '../sheets'
import FieldPage from './FieldPage'
import { detail, listing, mockApis, mountField } from './FieldPage.testSupport'
import type { UploadEntry } from './uploadQueue/types'

const uploads = vi.hoisted(() => ({
  total: 0,
  groups: [] as {
    taskId: string
    taskLabel: string
    entries: UploadEntry[]
  }[],
  counts: { pending: 0, uploading: 0, failed: 0 },
  resend: vi.fn(),
  abandon: vi.fn(),
}))
vi.mock('./uploadQueue/UploadQueueProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./uploadQueue/UploadQueueProvider')
  >()),
  useFailedUploads: () => uploads,
  useUploadCounts: () => uploads.counts,
}))

beforeEach(() => {
  mockApis()
  uploads.total = 0
  uploads.groups = []
  uploads.counts = { pending: 0, uploading: 0, failed: 0 }
  uploads.resend.mockReset()
  uploads.abandon.mockReset()
})
afterEach(() => vi.restoreAllMocks())

describe('SHT-AC87、AC97 我的查驗單', () => {
  it('可連續輸入搜尋，更新網址後維持同一個輸入框與焦點', async () => {
    const user = userEvent.setup()
    const { router } = mountField(<FieldPage />)
    const input = await screen.findByRole('searchbox')
    await user.type(input, 'DEMO')
    expect(input).toHaveValue('DEMO')
    // focus-sync: 輸入後焦點應留在同一個搜尋框。
    expect(input).toHaveFocus()
    expect(screen.getByRole('searchbox')).toBe(input)
    await waitFor(() => expect(router.state.location.search).toBe('?q=DEMO'))
  })

  it('搜尋中的輸入框在外部導覽與返回時依網址還原', async () => {
    const user = userEvent.setup()
    const { router } = mountField(<FieldPage />, '/sheets?q=DEMO')
    const input = await screen.findByRole('searchbox')
    await user.click(input)
    await act(async () => router.navigate('/sheets?q=另一筆'))
    expect(input).toHaveValue('另一筆')
    expect(input).toHaveFocus()
    await act(async () => router.navigate(-1))
    expect(input).toHaveValue('DEMO')
    expect(input).toHaveFocus()
  })

  it('預設派給我，顯示表頭計數、完整進度、補改善照片件數', async () => {
    mountField(<FieldPage />)
    await screen.findByRole('heading', { name: '我的查驗單', level: 1 })
    expect(await screen.findByText('已填 2/5 項')).toBeInTheDocument()
    expect(fieldApi.list).toHaveBeenCalledWith(
      expect.objectContaining({
        assigned_to_me: true,
        view: null,
        floor: null,
      }),
    )
    expect(
      screen.getByRole('button', { name: '待填，4 張' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '已完成，12 張' }),
    ).toBeInTheDocument()
    expect(screen.getByText('補改善後照片 2 件')).toBeInTheDocument()
    const card = screen.getByRole('link', {
      name: /DEMO 查驗單/,
    }).parentElement!
    expect(within(card).getAllByRole('button')).toHaveLength(1)
  })

  it('說明是一行短句，填別人的確認只在開始後出現', async () => {
    const task = detail({
      status: 'PENDING',
      assignee: { id: 'other', name_zh: 'DEMO 同事' },
      progress: { ...detail().progress, complete_count: 0 },
    })
    vi.mocked(fieldApi.list).mockResolvedValue(listing([task]))
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    mountField(<FieldPage />, '/sheets?scope=all')
    expect(
      await screen.findByText('有 4 張待填，選一張開始填寫'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/填別人的會先問一次/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '由我來填' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /開始填寫/ }))
    expect(
      await screen.findByRole('heading', {
        name: '這張派給 DEMO 同事，要由你來填嗎？',
      }),
    ).toBeInTheDocument()
  })

  it('補改善照片提示切到已完成單，解除樓層並保留範圍與搜尋', async () => {
    const { router } = mountField(
      <FieldPage />,
      '/sheets?scope=all&view=WAITING&floor=2F&q=DEMO',
    )
    fireEvent.click(
      await screen.findByRole('button', { name: '補改善後照片 2 件' }),
    )
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          assigned_to_me: false,
          view: 'DONE',
          floor: null,
          q: 'DEMO',
        }),
      ),
    )
    expect(router.state.location.search).toBe('?scope=all&view=DONE&q=DEMO')
  })

  it('沒有待補改善照片就不顯示提示', async () => {
    const page = listing()
    page.header.needs_after_photos = 0
    vi.mocked(fieldApi.list).mockResolvedValue(page)
    mountField(<FieldPage />)
    await screen.findByRole('heading', { name: '我的查驗單', level: 1 })
    expect(
      screen.queryByRole('button', { name: /補改善後照片/ }),
    ).not.toBeInTheDocument()
  })

  it('單一專案在標題下顯示一次，跨 active 與 done 不重複', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([
        detail({ id: 'active', status: 'IN_PROGRESS' }),
        detail({ id: 'done', name: 'DEMO 完成單', status: 'COMPLETED' }),
      ]),
    )
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    fireEvent.click(screen.getByText('已完成（12 張）'))
    await screen.findByRole('link', { name: /DEMO 完成單/ })
    expect(screen.getAllByText('DEMO 工程')).toHaveLength(1)
  })

  it('多專案在 active 與 done 樓層標題都顯示專案名稱', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([
        detail({ id: 'active', status: 'IN_PROGRESS' }),
        detail({
          id: 'done',
          status: 'COMPLETED',
          project_id: 'project-2',
          project_name: 'DEMO 第二專案',
        }),
      ]),
    )
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    expect(
      screen.getByRole('heading', { name: /3F.*1 張.*DEMO 工程/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText('DEMO 第二專案')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('已完成（12 張）'))
    expect(screen.getAllByRole('heading', { name: /DEMO 工程/ })).toHaveLength(
      1,
    )
    expect(
      await screen.findByRole('heading', { name: /DEMO 第二專案/ }),
    ).toBeInTheDocument()
  })

  it('卡片標題在狀態 badge 前方且兩者位於同一張卡片', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([detail({ status: 'IN_PROGRESS' })]),
    )
    mountField(<FieldPage />)
    const card = await screen.findByRole('link', { name: /DEMO 查驗單/ })
    const title = within(card).getByRole('heading', { name: 'DEMO 查驗單' })
    const badge = within(card).getByText('進行中')
    expect(
      title.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(card).toContainElement(badge)
  })

  it('清單與詳情以共用 badge 元件呈現相同狀態 class', async () => {
    const sheet = detail({ status: 'COMPLETED' })
    vi.mocked(fieldApi.list).mockResolvedValue(listing([sheet]))
    vi.mocked(fieldApi.get).mockResolvedValue(sheet)
    mountField(<FieldPage />, '/sheets?view=DONE')
    const card = await screen.findByRole('link', { name: /DEMO 查驗單/ })
    const listBadge = within(card).getByText('已完成')
    expect(listBadge.className).toMatch(/success/)
    fireEvent.click(card)
    const detailBadge = await screen.findByText('已完成')
    expect(detailBadge).toHaveClass(listBadge.className)
  })

  it('空分區與地點不輸出 null 或 undefined', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([detail({ zone: null, location_text: null })]),
    )
    mountField(<FieldPage />)
    const card = await screen.findByRole('link', { name: /DEMO 查驗單/ })
    expect(card).not.toHaveTextContent(/\b(?:null|undefined)\b/)
  })

  it('空標題使用可讀的未命名查驗單 fallback', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(listing([detail({ name: '' })]))
    mountField(<FieldPage />)
    expect(
      await screen.findByRole('heading', { name: '未命名查驗單' }),
    ).toBeInTheDocument()
  })

  it('管理者無指派任務時預設全部並保留管理入口', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue({
      ...listing([]),
      header: {
        ...listing().header,
        counts: { WAITING: 0, INCOMPLETE: 0, DONE: 0 },
      },
    })
    mountField(<FieldPage />, '/sheets', {
      is_admin: true,
      management_rights: { people: true, all_projects: true, templates: true },
      management_grants: { people: true, all_projects: true, templates: true },
    })
    await screen.findByText('目前沒有要填的單。')
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
          'button',
          { name: '全部人員' },
        ),
      ).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(
      within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
        'button',
        { name: '全部人員' },
      ),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('link', { name: '人員與公司' }),
    ).toBeInTheDocument()
  })

  it('我的卡片不重複派給誰，全部才顯示', async () => {
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    expect(screen.queryByText('派給 DEMO 查核員')).not.toBeInTheDocument()
    fireEvent.click(
      within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
        'button',
        { name: '全部人員' },
      ),
    )
    await screen.findByText('派給 DEMO 查核員')
  })

  it('選字期間不搜尋，完成後短延遲查詢並保留表頭', async () => {
    mountField(<FieldPage />)
    const input = await screen.findByRole('searchbox')
    await screen.findByText('已填 2/5 項')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'DEMO' } })
    await new Promise((resolve) => setTimeout(resolve, 350))
    // sleep-sync: 組字中不查詢；等過防抖時間仍只有第一次載入的那一次。
    expect(fieldApi.list).toHaveBeenCalledOnce()
    fireEvent.compositionEnd(input)
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'DEMO' }),
      ),
    )
    expect(
      screen.getByRole('button', { name: '待填，4 張' }),
    ).toBeInTheDocument()
  })

  it('搜尋輸入後立即選樓層，250ms 後保留搜尋與樓層條件', async () => {
    const user = userEvent.setup()
    const { router } = mountField(<FieldPage />)
    const input = await screen.findByRole('searchbox')
    await user.type(input, 'DEMO')
    fireEvent.click(
      within(screen.getByRole('group', { name: '樓層' })).getByRole('button', {
        name: /2F/,
      }),
    )
    await waitFor(() =>
      expect(router.state.location.search).toBe('?q=DEMO&floor=2F'),
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    // sleep-sync: 等過防抖時間後，網址仍維持同一組條件（沒被後續請求改掉）。
    expect(router.state.location.search).toBe('?q=DEMO&floor=2F')
    // sleep-sync: 搜尋條件已在網址上，再等過防抖時間後確認請求仍帶同一組條件。
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'DEMO', floor: '2F' }),
    )
  })

  it.each(['pending', 'uploading', 'failed'] as const)(
    '全佇列有 %s 照片時改寫已暫存提示',
    async (status) => {
      uploads.counts[status] = 2
      const { router } = mountField(<FieldPage />)
      await screen.findByText('已填 2/5 項')
      await act(async () =>
        router.navigate('/sheets', { state: { notice: '照片已暫存' } }),
      )
      expect(await screen.findByText('還有2張照片未上傳')).toBeInTheDocument()
      expect(screen.queryByText('照片已暫存')).not.toBeInTheDocument()
    },
  )

  it('零張未上傳保留已暫存提示，其他提示不受佇列影響', async () => {
    const { router } = mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    await act(async () =>
      router.navigate('/sheets', { state: { notice: '照片已暫存' } }),
    )
    expect(await screen.findByText('照片已暫存')).toBeInTheDocument()
    uploads.counts.failed = 1
    await act(async () =>
      router.navigate('/sheets', { state: { notice: '操作完成' } }),
    )
    expect(await screen.findByText('操作完成')).toBeInTheDocument()
  })

  it('樓層全部在前、自然數序且其他在最後', async () => {
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    const floor = screen.getByRole('group', { name: '樓層' })
    expect(
      within(floor)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      '全部樓層，6 張',
      'B1，1 張',
      '2F，2 張',
      '10F，1 張',
      '未設定樓層，2 張',
    ])
  })

  it('單點樓層與進行中、搜尋、範圍並用；NONE 送給 API', async () => {
    const { router } = mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    fireEvent.click(screen.getByRole('button', { name: '未設定樓層，2 張' }))
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ floor: 'NONE' }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: '進行中，3 張' }))
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ floor: 'NONE', view: 'INCOMPLETE' }),
      ),
    )
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'DEMO' },
    })
    await screen.findByText('已填 2/5 項')
    fireEvent.click(
      within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
        'button',
        { name: '全部人員' },
      ),
    )
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          floor: 'NONE',
          view: 'INCOMPLETE',
          q: 'DEMO',
          assigned_to_me: false,
        }),
      ),
    )
    expect(router.state.location.search).toContain('floor=NONE')
    expect(router.state.location.search).toContain('q=DEMO')
  })

  it('完成單不加 14 天參數；已完成晶片直接可看結果', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([
        detail({ status: 'COMPLETED', completed_at: '2020-01-01T00:00:00Z' }),
      ]),
    )
    mountField(<FieldPage />, '/sheets?view=DONE')
    await screen.findByText('已填 2/5 項')
    expect(fieldApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ view: 'DONE' }),
    )
    expect(
      Object.keys(vi.mocked(fieldApi.list).mock.calls[0][0]!),
    ).not.toContain('completed_within_days')
    expect(
      screen.queryByRole('button', { name: /填寫/ }),
    ).not.toBeInTheDocument()
  })

  it('已完成區預設收合，展開不重抓已載入頁', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([
        detail(),
        detail({ id: 'done', name: 'DEMO 完成單', status: 'COMPLETED' }),
      ]),
    )
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    expect(
      screen.queryByRole('link', { name: /DEMO 完成單/ }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('已完成（12 張）'))
    await screen.findByRole('link', { name: /DEMO 完成單/ })
    expect(fieldApi.list).toHaveBeenCalledOnce()
  })

  it('已完成展開為空仍說明並保留載入更多出口', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue({
      ...listing([]),
      next_cursor: 'done-next',
      header: {
        ...listing().header,
        counts: { WAITING: 1, INCOMPLETE: 0, DONE: 2 },
      },
    })
    mountField(<FieldPage />, '/sheets?view=DONE')
    await screen.findByText('這頁尚無已完成的單。')
    expect(
      screen.getByRole('button', { name: '載入更多' }),
    ).toBeInTheDocument()
  })

  it('載入更多收到 401 導向登入並保留清單來源', async () => {
    vi.mocked(fieldApi.list)
      .mockResolvedValueOnce({ ...listing([detail()]), next_cursor: 'next' })
      .mockRejectedValueOnce(new SheetsApiError(401))
    const { router } = mountField(<FieldPage />, '/sheets?floor=3F')
    await screen.findByRole('button', { name: '載入更多' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.state).toEqual({ from: '/sheets?floor=3F' })
  })

  it('篩選競爭時忽略較慢的載入更多回應', async () => {
    let resolveMore!: (value: ReturnType<typeof listing>) => void
    vi.mocked(fieldApi.list)
      .mockResolvedValueOnce({ ...listing([detail()]), next_cursor: 'next' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveMore = resolve
          }),
      )
      .mockResolvedValueOnce(
        listing([detail({ id: 'filtered', name: 'DEMO 篩選結果' })]),
      )
    mountField(<FieldPage />)
    await screen.findByRole('button', { name: '載入更多' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    fireEvent.click(screen.getByRole('button', { name: '進行中，3 張' }))
    await screen.findByText('DEMO 篩選結果')
    await act(async () =>
      resolveMore(listing([detail({ id: 'stale', name: 'DEMO 過期資料' })])),
    )
    expect(screen.queryByText('DEMO 過期資料')).not.toBeInTheDocument()
  })

  it('新查詢載入時保留最近成功的表頭計數與樓層按鈕', async () => {
    let resolve!: (value: ReturnType<typeof listing>) => void
    vi.mocked(fieldApi.list)
      .mockResolvedValueOnce(listing())
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done
          }),
      )
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    fireEvent.click(screen.getByRole('button', { name: '進行中，3 張' }))
    expect(
      screen.getByRole('button', { name: '待填，4 張' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '全部樓層，6 張' }),
    ).toBeInTheDocument()
    await act(async () => resolve(listing()))
  })

  it('空樓層有看全部樓層出口，不偷偷切全部人的單', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(listing([]))
    const { router } = mountField(<FieldPage />, '/sheets?floor=B1&q=DEMO')
    await screen.findByText('這個樓層沒有符合的單')
    fireEvent.click(
      within(screen.getByRole('group', { name: '樓層' })).getByRole('button', {
        name: /全部/,
      }),
    )
    await waitFor(() => expect(router.state.location.search).toBe('?q=DEMO'))
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        assigned_to_me: true,
        floor: null,
        q: 'DEMO',
      }),
    )
  })

  it('無指派且無明確條件時預設全部', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue({
      ...listing([]),
      header: {
        ...listing().header,
        counts: { WAITING: 0, INCOMPLETE: 0, DONE: 0 },
      },
    })
    mountField(<FieldPage />)
    await screen.findByText('目前沒有要填的單。')
    await waitFor(() => expect(fieldApi.list).toHaveBeenCalledTimes(2))
    expect(
      within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
        'button',
        { name: '全部人員' },
      ),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('分頁、卡片本體進單頁、返回保留條件與已載入頁，重抓最新狀態', async () => {
    vi.mocked(fieldApi.list).mockImplementation(async (query) => ({
      ...listing([
        detail({
          id: query?.cursor ? 'second' : detail().id,
          name: query?.cursor ? 'DEMO 第二張' : 'DEMO 第一張',
        }),
      ]),
      next_cursor: query?.cursor ? null : 'next',
    }))
    const { router } = mountField(<FieldPage />, '/sheets?floor=3F&q=DEMO')
    await screen.findByRole('button', { name: '載入更多' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    const card = await screen.findByRole('link', { name: /DEMO 第二張/ })
    fireEvent.click(card)
    await screen.findByRole('link', { name: '返回我的查驗單' })
    fireEvent.click(screen.getByRole('link', { name: '返回我的查驗單' }))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    expect(router.state.location.search).toBe('?floor=3F&q=DEMO')
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cursor: 'next',
        floor: '3F',
        q: 'DEMO',
      }),
    )
  })

  it('POP 一次還原已完成展開、已載入頁與捲動，第二次入口不重放', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.mocked(fieldApi.list).mockImplementation(async (query) => ({
      ...listing([
        detail({
          id: query?.cursor ? 'second' : 'first',
          name: query?.cursor ? 'DEMO 第二張' : 'DEMO 第一張',
        }),
        ...(!query?.cursor
          ? [detail({ id: 'done', name: 'DEMO 已完成', status: 'COMPLETED' })]
          : []),
      ]),
      next_cursor: query?.cursor ? null : 'next',
    }))
    const { router } = mountField(<FieldPage />, '/sheets')
    await screen.findByRole('button', { name: '載入更多' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    fireEvent.click(screen.getByText(/已完成（/))
    expect(
      await screen.findByRole('link', { name: /DEMO 已完成/ }),
    ).toBeInTheDocument()
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 420,
    })
    fireEvent.click(screen.getByRole('link', { name: /DEMO 第二張/ }))
    await screen.findByRole('link', { name: '返回我的查驗單' })
    await act(async () => router.navigate(-1))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 420))
    expect(fieldApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: 'next' }),
    )
    expect(
      await screen.findByRole('link', { name: /DEMO 已完成/ }),
    ).toBeInTheDocument()
    const calls = vi.mocked(fieldApi.list).mock.calls.length
    scroll.mockClear()
    await act(async () => router.navigate('/sheets'))
    await screen.findByRole('link', { name: /DEMO 第一張/ })
    await waitFor(() =>
      expect(vi.mocked(fieldApi.list).mock.calls.length).toBeGreaterThan(
        calls,
      ),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('link', { name: /DEMO 已完成/ }),
      ).not.toBeInTheDocument(),
    )
    expect(scroll).not.toHaveBeenCalledWith(0, 420)
  })

  it('清空條件後首次回清單不重放舊頁數或捲動位置', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.mocked(fieldApi.list).mockImplementation(async (query) => ({
      ...listing([
        detail({
          id: query?.cursor ? 'second' : 'first',
          name: query?.cursor ? 'DEMO 第二張' : 'DEMO 第一張',
        }),
      ]),
      next_cursor: query?.cursor ? null : 'next',
    }))
    const { router } = mountField(<FieldPage />)
    await screen.findByRole('button', { name: '載入更多' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 600,
    })
    fireEvent.click(screen.getByRole('link', { name: /DEMO 第二張/ }))
    await screen.findByRole('link', { name: '返回我的查驗單' })
    await act(async () => router.navigate(-1))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 600))
    scroll.mockClear()
    const floors = within(screen.getByRole('group', { name: '樓層' }))
    fireEvent.click(floors.getByRole('button', { name: /2F/ }))
    await waitFor(() => expect(router.state.location.search).toBe('?floor=2F'))
    fireEvent.click(
      within(screen.getByRole('group', { name: '樓層' })).getByRole('button', {
        name: /^全部/,
      }),
    )
    await waitFor(() => expect(router.state.location.search).toBe(''))
    const clearCallCount = vi.mocked(fieldApi.list).mock.calls.length
    await screen.findByRole('link', { name: /DEMO 第一張/ })
    expect(vi.mocked(fieldApi.list).mock.calls.length).toBe(clearCallCount)
    expect(vi.mocked(fieldApi.list).mock.calls.at(-1)?.[0]).not.toHaveProperty(
      'cursor',
    )
    expect(scroll).not.toHaveBeenCalledWith(0, 600)
  })

  it('分頁失敗保留已載入列，重試同一個 cursor', async () => {
    vi.mocked(fieldApi.list)
      .mockResolvedValueOnce({ ...listing(), next_cursor: 'next' })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(
        listing([detail({ id: 'second', name: 'DEMO 第二張' })]),
      )
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByRole('button', { name: '載入更多' }))
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    expect(
      screen.getByRole('link', { name: /DEMO 查驗單/ }),
    ).toBeInTheDocument()
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'next' }),
    )
  })

  it('沒有查核權限不呼叫資料層', async () => {
    mountField(<FieldPage />, '/sheets', { can_inspect_tasks: false })
    await screen.findByRole('heading', { name: /權限/ })
    expect(fieldApi.list).not.toHaveBeenCalled()
  })

  it('403 與網路錯誤分開；網路錯誤有重新載入', async () => {
    vi.mocked(fieldApi.list).mockRejectedValueOnce(new Error('network'))
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    await screen.findByText('已填 2/5 項')
    expect(fieldApi.list).toHaveBeenCalledTimes(2)
  })

  it('外部返回清單帶 refresh 時重新抓取最新資料', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(listing())
    const { router } = mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    const before = vi.mocked(fieldApi.list).mock.calls.length
    await act(async () =>
      router.navigate('/sheets', { state: { refresh: 123 } }),
    )
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenCalledTimes(before + 1),
    )
  })

  it.each([401, 403])('清單錯誤 %s 有正確出口', async (status) => {
    vi.mocked(fieldApi.list).mockRejectedValueOnce(new SheetsApiError(status))
    const { router } = mountField(<FieldPage />)
    if (status === 401) {
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/login'),
      )
    } else {
      await screen.findByRole('heading', { name: /權限/ })
      expect(
        screen.queryByRole('button', { name: '重新載入' }),
      ).not.toBeInTheDocument()
    }
  })

  it('過期請求完成不覆寫新的篩選結果', async () => {
    let resolve!: (page: ReturnType<typeof listing>) => void
    vi.mocked(fieldApi.list).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    mountField(<FieldPage />)
    await screen.findByRole('searchbox')
    expect(
      screen.getByRole('heading', { name: '查驗單', level: 1 }),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'new' },
    })
    await screen.findByText('已填 2/5 項')
    await act(async () => resolve(listing([detail({ name: 'DEMO 舊結果' })])))
    expect(screen.queryByText('DEMO 舊結果')).not.toBeInTheDocument()
  })

  it('失敗照片按單分組；403／404 rejected 只提供捨棄', async () => {
    const entry = {
      localId: 'forbidden',
      taskId: 'missing',
      taskLabel: 'DEMO 已刪單',
      itemTitle: 'DEMO 項目',
      status: 'rejected',
      message: '沒有權限',
      previewUrl: 'blob:demo',
      targetText: 'DEMO 照片',
    } as UploadEntry
    uploads.total = 2
    uploads.groups = [
      {
        taskId: 'missing',
        taskLabel: 'DEMO 已刪單',
        entries: [entry, { ...entry, localId: 'network', status: 'failed' }],
      },
    ]
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByText('有 2 張照片傳不上去'))
    const panel = screen.getByText('有 2 張照片傳不上去').closest('details')!
    expect(
      within(panel).getAllByRole('button', { name: '捨棄' }),
    ).toHaveLength(2)
    expect(
      within(panel).getAllByRole('button', { name: '再試一次' }),
    ).toHaveLength(1)
    fireEvent.click(within(panel).getByRole('button', { name: '再試一次' }))
    expect(uploads.resend).toHaveBeenCalledWith('network')
    fireEvent.click(within(panel).getAllByRole('button', { name: '捨棄' })[0])
    expect(uploads.abandon).not.toHaveBeenCalled()
    expect(screen.getByText(/捨棄後無法找回/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(uploads.abandon).not.toHaveBeenCalled()
    fireEvent.click(within(panel).getAllByRole('button', { name: '捨棄' })[0])
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    expect(uploads.abandon).toHaveBeenCalledWith('forbidden')
  })

  it('缺失改善照片沒有項目識別時仍安全顯示所屬單與說明', async () => {
    const entry = {
      localId: 'deficiency-photo',
      taskId: 'demo-task',
      taskLabel: 'DEMO 缺失單',
      itemTitle: '改善照片',
      status: 'failed',
      message: '網路中斷',
      previewUrl: 'blob:demo',
      targetText: '缺失改善照片',
      target: { itemId: null, pointIds: [], overview: false },
    } as unknown as UploadEntry
    uploads.total = 1
    uploads.groups = [
      { taskId: entry.taskId, taskLabel: entry.taskLabel, entries: [entry] },
    ]
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByText('有 1 張照片傳不上去'))
    expect(screen.getByText('DEMO 缺失單')).toBeInTheDocument()
    expect(screen.getByText('缺失改善照片')).toBeInTheDocument()
    expect(screen.getByText('網路中斷')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /查看缺失與處置/ }),
    ).toHaveAttribute('href', '/sheets/demo-task/deficiencies')
  })
})

it('查閱人員在全部清單看不到開始或繼續填寫', async () => {
  vi.mocked(fieldApi.list).mockResolvedValue(
    listing([
      detail({ id: 'pending', status: 'PENDING', allowed_actions: [] }),
      detail({ id: 'active', status: 'IN_PROGRESS', allowed_actions: [] }),
    ]),
  )
  mountField(<FieldPage />, '/sheets?scope=all')
  await screen.findAllByRole('link', { name: /DEMO 查驗單/ })
  expect(
    screen.queryByRole('button', { name: /開始填寫|繼續填寫/ }),
  ).not.toBeInTheDocument()
})

it('完成後不受搜尋限制顯示下一張，張數採伺服器摘要而非載入列數', async () => {
  const next = detail({
    id: 'demo-next',
    name: 'DEMO 下一張',
    status: 'PENDING',
  })
  const all = listing([next])
  const filtered = listing([])
  filtered.header.counts = { WAITING: 0, INCOMPLETE: 0, DONE: 1 }
  vi.mocked(fieldApi.list).mockImplementation(async (query) =>
    query?.q ? filtered : all,
  )
  const { router } = mountField(<FieldPage />, '/sheets?q=DEMO 已完成')
  await act(async () =>
    router.navigate('/sheets?q=DEMO 已完成', {
      state: { sheetCompleted: { id: 'demo-done', name: 'DEMO 已完成' } },
    }),
  )
  expect(await screen.findByText('還有 7 張待查驗')).toBeVisible()
  expect(screen.getByText('已完成查驗：DEMO 已完成')).toBeVisible()
  await waitFor(() => expect(router.state.location.search).toBe(''))
  expect(screen.queryByText(/有 0 張待填/)).toBeNull()
  const link = screen.getByRole('link', { name: '開啟下一張：DEMO 下一張' })
  expect(link).toHaveAttribute('href', '/sheets/demo-next')
  expect(fieldApi.list).toHaveBeenCalledWith(
    expect.objectContaining({
      q: null,
      floor: null,
      view: 'WAITING',
    }),
  )
})

it('零張待填時不再叫人點第一張', async () => {
  const empty = listing([])
  empty.header.counts = { WAITING: 0, INCOMPLETE: 0, DONE: 0 }
  vi.mocked(fieldApi.list).mockResolvedValue(empty)
  mountField(<FieldPage />)
  await screen.findByRole('heading', { name: '我的查驗單' })
  expect(screen.queryByText(/點第一張/)).toBeNull()
})

it('樓層未設定有具體名稱，兩個全部分清人員與樓層', async () => {
  vi.mocked(fieldApi.list).mockResolvedValue(listing([detail({ zone: null })]))
  mountField(<FieldPage />)
  expect(
    await screen.findByRole('button', { name: '未設定樓層，2 張' }),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '全部人員' })).toBeVisible()
  expect(screen.getByRole('button', { name: '全部樓層，6 張' })).toBeVisible()
  expect(screen.getByRole('heading', { name: /未設定樓層/ })).toBeVisible()
})

it('進行中的篩選與單身狀態一致，仍送既有 INCOMPLETE 查詢', async () => {
  mountField(<FieldPage />)
  fireEvent.click(await screen.findByRole('button', { name: '進行中，3 張' }))
  await waitFor(() =>
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ view: 'INCOMPLETE' }),
    ),
  )
  expect(screen.queryByRole('button', { name: '未完整，3 張' })).toBeNull()
})

it('引導自己選單，樓層篩選可收起', async () => {
  const originalWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: 375,
  })
  try {
    mountField(<FieldPage />)
    await screen.findByRole('heading', { name: '我的查驗單', level: 1 })
    expect(screen.queryByText(/點第一張/)).not.toBeInTheDocument()
    expect(screen.getByText(/選一張開始填寫/)).toBeInTheDocument()
    const more = screen.getByText('查驗單篩選與搜尋').closest('details')
    expect(more).not.toHaveAttribute('open')
    expect(more).toContainElement(
      screen.getByRole('searchbox', { hidden: true }),
    )
    expect(more).toContainElement(
      screen.getByRole('button', { name: /待填，4 張/, hidden: true }),
    )
  } finally {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: originalWidth,
    })
  }
})

it('手機篩選每次單擊只切換一次', async () => {
  const user = userEvent.setup()
  const originalWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: 375,
  })
  try {
    mountField(<FieldPage />)
    const panel = await screen
      .findByText(/查驗單篩選與搜尋/)
      .then((item) => item.closest('details')!)
    const summary = panel.querySelector('summary')!
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await user.click(summary)
      await waitFor(() => expect(panel).toHaveAttribute('open'))
      await user.click(summary)
      await waitFor(() => expect(panel).not.toHaveAttribute('open'))
    }
  } finally {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: originalWidth,
    })
  }
})

it('收合篩選列出條件並可清除', async () => {
  const originalWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: 375,
  })
  try {
    const { router } = mountField(
      <FieldPage />,
      '/sheets?floor=2F&q=管&view=INCOMPLETE',
    )
    await screen.findByRole('heading', { name: '我的查驗單', level: 1 })
    const panel = screen.getByText(/查驗單篩選與搜尋/).closest('details')!
    const summary = panel.querySelector('summary')!
    expect(summary).toHaveTextContent('2F')
    expect(summary).toHaveTextContent('關鍵字：管')
    expect(summary).toHaveTextContent('進行中')
    fireEvent.click(screen.getByRole('button', { name: '清除查驗單篩選' }))
    await waitFor(() => expect(router.state.location.search).toBe(''))
  } finally {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: originalWidth,
    })
  }
})

it('清除查詢後保留全部人員範圍並隱藏無效清除按鈕', async () => {
  const { router } = mountField(<FieldPage />, '/sheets?scope=all&q=DEMO')
  await screen.findByRole('heading', { name: '全部查驗單', level: 1 })
  const summary = screen.getByText(/查驗單篩選與搜尋/)
  expect(summary).toHaveTextContent('全部人員')
  expect(summary).toHaveTextContent('關鍵字：DEMO')

  fireEvent.click(screen.getByRole('button', { name: '清除查驗單篩選' }))

  await waitFor(() => expect(router.state.location.search).toBe('?scope=all'))
  expect(summary).toHaveTextContent('全部人員')
  expect(
    screen.queryByRole('button', { name: '清除查驗單篩選' }),
  ).not.toBeInTheDocument()
})

it('回到現場清單時保留篩選面板展開狀態與捲動位置', async () => {
  const user = userEvent.setup()
  const originalWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: 375,
  })
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  try {
    const { router } = mountField(<FieldPage />)
    const card = await screen.findByRole('link', { name: /DEMO 查驗單/ })
    const panel = screen.getByText('查驗單篩選與搜尋').closest('details')!
    expect(panel).not.toHaveAttribute('open')
    await user.click(panel.querySelector('summary')!)
    await waitFor(() => expect(panel).toHaveAttribute('open'))
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 420,
    })
    fireEvent.click(card)
    await screen.findByRole('link', { name: '返回我的查驗單' })
    await act(async () => router.navigate(-1))
    await screen.findByRole('link', { name: /DEMO 查驗單/ })
    const returnedPanel = screen
      .getByText('查驗單篩選與搜尋')
      .closest('details')!
    expect(returnedPanel).toHaveAttribute('open')
    await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 420))
  } finally {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: originalWidth,
    })
  }
})
