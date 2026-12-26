import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  createMemoryRouter,
  RouterProvider,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import FieldPage from './FieldPage'
import type { FieldTask } from './api'
import { STATUS_BADGES } from '../ui/statusBadge'

let nextUser = 0
const TASK: FieldTask = {
  id: 'task-1',
  name: '外牆查核任務',
  project_id: 'project-1',
  project_name: '示範工程甲',
  status: 'PENDING',
  dispatched_at: '2026-10-05T08:00:00Z',
  location: { zone_name: '一樓', location_text: '東側' },
  suggested_assignee: { name_zh: '示範查核員' },
  item_summary: { first_title: '外牆鋼筋查核', item_count: 2 },
}
const DETAIL = {
  ...TASK,
  item_summary: undefined,
  suggested_assignee: { name_zh: '示範查核員', is_me: true },
  started_by: null,
  cancellation_reason: null,
  items: [
    {
      title: '外牆鋼筋查核',
      instruction: '依圖面查核',
      inspection_points: [],
    },
  ],
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{JSON.stringify(location)}</div>
}

function HistoryBackButton() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate(-1)}>
      瀏覽器上一頁
    </button>
  )
}

function fieldTaskCalls(fetcher: ReturnType<typeof vi.fn>) {
  return fetcher.mock.calls.filter(([input]) => {
    const url = new URL(String(input), 'https://testserver')
    return url.searchParams.get('status') !== 'COMPLETED'
  })
}

function renderPage(
  options: {
    historyBack?: boolean
    user?: Partial<CurrentUser>
    state?: unknown
    search?: string
  } = {},
) {
  nextUser += 1
  const user: CurrentUser = {
    id: `user-${nextUser}`,
    username: 'inspector',
    name_zh: '示範查核員',
    name_en: null,
    email: null,
    is_admin: false,
    management_rights: {
      people: false,
      all_projects: false,
      templates: false,
    },
    must_change_password: false,
    has_office_access: false,
    project_roles: [],
    has_field_access: true,
    can_inspect_tasks: true,
    has_template_access: false,
    can_create_project: false,
    has_project_access: false,
    extension_1: null,
    extension_2: null,
    mobile: null,
    line_id: null,
    wechat_id: null,
    responsibilities: null,
    management_grants: {
      people: false,
      all_projects: false,
      templates: false,
    },
  }
  const clear = vi.fn()
  const currentUser = { ...user, ...options.user }
  const router = createMemoryRouter(
    [
      {
        element: (
          <CurrentUserProvider value={{ user: currentUser, clear }}>
            <LocationProbe />
            {options.historyBack && <HistoryBackButton />}
            <Outlet />
          </CurrentUserProvider>
        ),
        children: [
          { path: '/sheets/*', element: <FieldPage /> },
          { path: '/settings', element: <p>密碼頁</p> },
        ],
      },
    ],
    {
      initialEntries: [
        {
          pathname: '/sheets/',
          search: options.search,
          state: options.state,
        },
      ],
    },
  )
  const view = render(<RouterProvider router={router} />)
  return { ...view, clear }
}

afterEach(() => vi.unstubAllGlobals())

describe('今日任務首頁', () => {
  it('無指派任務時，範圍決定前先顯示中性標題', async () => {
    const resolveTasks: Array<(response: Response) => void> = []
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveTasks.push(resolve)
        }),
    )
    vi.stubGlobal('fetch', fetcher)
    renderPage()

    expect(await screen.findByRole('heading', { name: '任務' })).toBeVisible()
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(1))
    expect(
      screen.queryByRole('heading', { name: '我的查驗單' }),
    ).not.toBeInTheDocument()

    await act(async () => {
      resolveTasks[0](Response.json({ items: [], next_cursor: null }))
    })
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(2))
    expect(screen.getByRole('heading', { name: '全部任務' })).toBeVisible()
    expect(
      screen.getByText('目前沒有指派給你的任務，先列出全部可查核的任務。'),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: '我的查驗單' }),
    ).not.toBeInTheDocument()
    await act(async () => {
      resolveTasks[1](Response.json({ items: [], next_cursor: null }))
    })
    expect(
      await screen.findByRole('heading', { name: '全部任務' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: '我的查驗單' }),
    ).not.toBeInTheDocument()
  })

  it('T29-1：任務卡的狀態標籤在標題下方同一列，卡片沒有左側色條', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ items: [TASK], next_cursor: null })),
    )
    renderPage()
    const title = await screen.findByText('外牆查核任務')
    const badges = title.nextElementSibling as HTMLElement
    expect(title).toHaveClass('field-card-title')
    expect(badges).toHaveClass('field-card-badges')
    expect(within(badges).getByText(/待開始|進行中/)).toBeVisible()
    expect(title.closest('a')).not.toHaveClass('progress')
  })

  it('載入失敗用共用空狀態：標題、原因與「重新載入」（UDS-R37）', async () => {
    let fail = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        fail
          ? Response.json({}, { status: 500 })
          : Response.json({ items: [TASK], next_cursor: null }),
      ),
    )
    renderPage()
    const alert = await screen.findByRole('alert')
    expect(
      within(alert).getByRole('heading', { name: '無法載入任務' }),
    ).toBeVisible()
    expect(within(alert).queryByRole('button', { name: '重試' })).toBeNull()
    fail = false
    fireEvent.click(within(alert).getByRole('button', { name: '重新載入' }))
    expect(await screen.findByText('外牆查核任務')).toBeVisible()
  })

  it('顯示任務入口，個人資料改由設定頁管理', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          items: [],
          next_cursor: null,
        }),
      ),
    )
    renderPage()

    expect(
      await screen.findByRole('heading', { name: '全部任務' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: '變更密碼' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('我的資料')).not.toBeInTheDocument()
    expect(screen.queryByText(/範本/)).not.toBeInTheDocument()
  })

  it('共用頁首：登入者與登出鈕在帳號區、系統名稱回落點、今日任務為目前頁（#494）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ items: [], next_cursor: null })),
    )
    renderPage({ user: { has_project_access: true } })
    await screen.findByRole('heading', { name: '全部任務' })
    const banner = screen.getByRole('banner')
    expect(
      within(banner).getByRole('link', { name: 'InspectFlow 工程查核系統' }),
    ).toHaveAttribute('href', '/sheets')
    fireEvent.click(
      within(banner).getByRole('button', { name: '示範查核員 ▾' }),
    )
    expect(within(banner).getByRole('button', { name: '登出' })).toBeVisible()
    expect(
      within(banner).getByRole('link', { name: '我的查驗單' }),
    ).toHaveAttribute('aria-current', 'page')
  })

  it('兩種權限都有的帳號可從現場頁回我的專案；純現場沒有（#480）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ items: [], next_cursor: null })),
    )
    const mixed = renderPage({ user: { has_project_access: true } })
    expect(
      await screen.findByRole('link', { name: '我的專案' }),
    ).toHaveAttribute('href', '/projects')
    mixed.unmount()
    renderPage()
    await screen.findByRole('heading', { name: '全部任務' })
    expect(screen.queryByRole('link', { name: '我的專案' })).toBeNull()
  })

  it('範本管理權限在頂端列與無權限區塊各有入口，兩種權限都有就都顯示（#480）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        ),
      ),
    )
    renderPage({
      user: {
        has_field_access: false,
        can_inspect_tasks: false,
        has_office_access: true,
        has_project_access: true,
        has_template_access: true,
        can_manage_template_library: true,
      },
    })

    expect(
      await screen.findByRole('link', { name: '前往我的首頁' }),
    ).toHaveAttribute('href', '/projects')
    expect(screen.getByRole('link', { name: '我的專案' })).toHaveAttribute(
      'href',
      '/projects',
    )
    expect(screen.getByRole('link', { name: '檢查表範本' })).toHaveAttribute(
      'href',
      '/templates',
    )
    expect(screen.queryByRole('link', { name: '套用範本' })).toBeNull()
    expect(screen.queryByRole('link', { name: '前往範本管理' })).toBeNull()
  })

  it('預設查本人，切換範圍與狀態會傳後端參數', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('/api/v1/field/inspection-tasks')
      return Response.json({
        items: [TASK],
        next_cursor: null,
      })
    })
    vi.stubGlobal('fetch', fetcher)
    renderPage()
    expect(await screen.findByText('外牆查核任務')).toBeInTheDocument()
    expect(screen.getByText('外牆鋼筋查核等 2 項')).toBeInTheDocument()
    expect(screen.getByText('分區：一樓')).toBeInTheDocument()
    expect(String(fieldTaskCalls(fetcher)[0][0])).toContain(
      'assigned_to_me=true',
    )
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(2))
    expect(String(fieldTaskCalls(fetcher)[1][0])).toContain(
      'assigned_to_me=false',
    )
    fireEvent.click(screen.getByRole('button', { name: '待開始' }))
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(3))
    expect(String(fieldTaskCalls(fetcher)[2][0])).toContain('status=PENDING')
  })

  it('載入更多使用 cursor，返回保留篩選、頁數與卡片', async () => {
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollY', 240)
    vi.stubGlobal('scrollTo', scrollTo)
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/field/inspection-tasks/task-1')) {
        return Response.json(DETAIL)
      }
      return Response.json(
        url.includes('cursor=next')
          ? {
              items: [
                {
                  ...TASK,
                  id: 'task-2',
                  name: '第二查核項目',
                  item_summary: { first_title: '第二查核項目', item_count: 1 },
                },
              ],
              next_cursor: null,
            }
          : { items: [TASK], next_cursor: 'next' },
      )
    })
    vi.stubGlobal('fetch', fetcher)
    renderPage()
    await screen.findByText('外牆查核任務')
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: '待開始' }))
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(3))
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    expect(
      await screen.findByRole('link', { name: /第二查核項目/ }),
    ).toBeInTheDocument()
    expect(String(fieldTaskCalls(fetcher)[3][0])).toContain('cursor=next')
    fireEvent.click(screen.getAllByRole('link', { name: /查看任務/ })[0])
    expect(await screen.findByText('依圖面查核')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /返回任務/ }))
    expect(
      await screen.findByRole('link', { name: /第二查核項目/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: '待開始' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 240))
    expect(fieldTaskCalls(fetcher)).toHaveLength(5)
  })

  it('展開近期已完成不重抓或覆寫已載入的未完成第二頁', async () => {
    const secondPage = {
      ...TASK,
      id: 'active-page-2',
      name: '未完成第二頁任務',
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://testserver')
      if (url.searchParams.get('status') === 'COMPLETED') {
        return Response.json({ items: [], next_cursor: null, total_count: 0 })
      }
      return Response.json(
        url.searchParams.has('cursor')
          ? { items: [secondPage], next_cursor: null }
          : { items: [TASK], next_cursor: 'active-next' },
      )
    })
    vi.stubGlobal('fetch', fetcher)
    renderPage()

    await screen.findByText(TASK.name)
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    expect(
      await screen.findByRole('link', { name: /未完成第二頁任務/ }),
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
    await screen.findByRole('heading', { name: '還沒有已完成的任務' })

    expect(fieldTaskCalls(fetcher)).toHaveLength(2)
    expect(
      screen.getByRole('link', { name: /未完成第二頁任務/ }),
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
    expect(screen.getByRole('button', { name: /近期已完成/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(
      screen.getByRole('link', { name: /未完成第二頁任務/ }),
    ).toBeVisible()
    expect(fieldTaskCalls(fetcher)).toHaveLength(2)
  })

  it('切回曾看過的篩選組合會重抓第一頁', async () => {
    let currentStatus: FieldTask['status'] = 'PENDING'
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      return Response.json({
        items:
          url.includes('status=PENDING') && currentStatus !== 'PENDING'
            ? []
            : [{ ...TASK, status: currentStatus }],
        next_cursor: null,
      })
    })
    vi.stubGlobal('fetch', fetcher)
    renderPage()
    await screen.findByText('外牆查核任務')
    fireEvent.click(screen.getByRole('button', { name: '待開始' }))
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(2))
    currentStatus = 'IN_PROGRESS'
    fireEvent.click(screen.getByRole('button', { name: '所有狀態' }))
    await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(3))
    expect(
      within(screen.getByText('外牆查核任務').closest('a')!).getByText(
        '進行中',
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '待開始' }))
    expect(await screen.findByText('目前沒有符合的任務')).toBeInTheDocument()
    expect(screen.queryByText('外牆查核任務')).not.toBeInTheDocument()
    expect(fieldTaskCalls(fetcher)).toHaveLength(4)
    expect(String(fieldTaskCalls(fetcher)[3][0])).toContain('status=PENDING')
    expect(String(fieldTaskCalls(fetcher)[3][0])).not.toContain('cursor=')
  })

  it('下一頁失敗只重試該 cursor，保留已載入卡片', async () => {
    let nextPageAttempts = 0
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).includes('cursor=next')) {
        return Response.json({ items: [TASK], next_cursor: 'next' })
      }
      nextPageAttempts += 1
      return nextPageAttempts === 1
        ? Response.json({ error: { code: 'server.error' } }, { status: 500 })
        : Response.json({
            items: [
              {
                ...TASK,
                id: 'task-2',
                name: '第二項目',
                item_summary: { first_title: '第二項目', item_count: 1 },
              },
            ],
            next_cursor: null,
          })
    })
    vi.stubGlobal('fetch', fetcher)
    renderPage()
    await screen.findByText('外牆查核任務')
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    expect(await screen.findByText('無法載入任務')).toBeInTheDocument()
    expect(screen.getByText('外牆查核任務')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    expect(
      await screen.findByRole('link', { name: /第二項目/ }),
    ).toBeInTheDocument()
    expect(screen.getByText('外牆查核任務')).toBeInTheDocument()
    expect(fieldTaskCalls(fetcher)).toHaveLength(3)
    expect(String(fieldTaskCalls(fetcher)[1][0])).toContain('cursor=next')
    expect(String(fieldTaskCalls(fetcher)[2][0])).toContain('cursor=next')
  })

  it('卡片正確處理空標題、單項、無分區與進行中', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          items: [
            {
              ...TASK,
              name: '查核任務',
              item_summary: { first_title: null, item_count: 0 },
              location: { zone_name: null, location_text: '東側' },
            },
            {
              ...TASK,
              id: 'task-2',
              name: '單一查核任務',
              status: 'IN_PROGRESS',
              item_summary: { first_title: '單一查核項目', item_count: 1 },
              location: { zone_name: '二樓', location_text: null },
            },
          ],
          next_cursor: null,
        }),
      ),
    )
    renderPage()
    const fallback = await screen.findByText('查核任務')
    const firstCard = fallback.closest('a')
    expect(firstCard).not.toBeNull()
    expect(within(firstCard!).queryByText(/分區：/)).not.toBeInTheDocument()
    const firstLocation = within(firstCard!).getByText('補充地點：東側')
    expect(firstLocation).toBeInTheDocument()
    const secondCard = screen.getByText('單一查核任務').closest('a')
    expect(within(secondCard!).getByText('單一查核項目')).toBeInTheDocument()
    expect(within(secondCard!).getByText('進行中')).toBeInTheDocument()
    const secondZone = within(secondCard!).getByText('分區：二樓')
    expect(secondZone).toBeInTheDocument()
    const unspecified = within(secondCard!).queryByText(/未指定/)
    expect(unspecified).not.toBeInTheDocument()
    expect(
      within(secondCard!).queryByText(/補充地點：/),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('單一查核項目 等 1 項')).not.toBeInTheDocument()
  })

  it('保留密碼入口、來源 state 提示與登出', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/auth/logout')
        ? Response.json({})
        : Response.json({ items: [], next_cursor: null }),
    )
    vi.stubGlobal('fetch', fetcher)
    const { clear } = renderPage({
      user: { name_zh: null, name_en: null, email: null },
      state: { notice: '密碼已更新。' },
    })
    expect(await screen.findByText('目前沒有符合的任務')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('密碼已更新。')
    fireEvent.click(screen.getByRole('button', { name: 'inspector ▾' }))
    expect(screen.getByRole('link', { name: '設定' })).toHaveAttribute(
      'href',
      '/settings',
    )
    expect(screen.queryByText('我的資料')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '登出' }))
    await waitFor(() => expect(clear).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('link', { name: '設定' }))
    expect(screen.getByTestId('location')).toHaveTextContent(
      '"from":"/sheets/?scope=all"',
    )
    expect(screen.getByText('密碼頁')).toBeInTheDocument()
  })

  it('我的任務為空且可進專案時提供我的專案入口', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        items: [],
        next_cursor: null,
      }),
    )
    vi.stubGlobal('fetch', fetcher)
    renderPage({ user: { has_project_access: true } })
    expect(await screen.findByText('目前沒有符合的任務')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '查看全部任務' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '我的任務' }))
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('scope=mine'),
    )
    expect(screen.getByRole('link', { name: '前往我的專案' })).toHaveAttribute(
      'href',
      '/projects',
    )
  })

  it('我的任務為空但無專案路由權限時不顯示專案入口', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        items: [],
        next_cursor: null,
      }),
    )
    vi.stubGlobal('fetch', fetcher)
    renderPage()
    expect(await screen.findByText('目前沒有符合的任務')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '我的任務' }))
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('scope=mine'),
    )
    expect(
      screen.queryByRole('link', { name: '前往我的專案' }),
    ).not.toBeInTheDocument()
  })

  it('沒有查核權限但有專案權限時，不呼叫任務 API 並提供專案入口', () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    renderPage({
      user: {
        has_project_access: true,
        has_office_access: true,
        has_field_access: false,
        can_inspect_tasks: false,
      },
    })

    expect(screen.getByRole('heading', { name: '無權限' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    const link = screen.getByRole('link', { name: '前往我的首頁' })
    expect(link).toHaveAttribute('href', '/projects')
    expect(link).toHaveClass('btn')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('沒有任務權限時顯示有出路的拒絕頁，且不呼叫任務 API', () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    renderPage({ user: { has_field_access: false, can_inspect_tasks: false } })

    expect(screen.getByRole('heading', { name: '無權限' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      '你沒有使用這個頁面的權限',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/welcome',
    )
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('403 與一般錯誤分開顯示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: { code: 'permission.denied' },
          },
          { status: 403 },
        ),
      ),
    )
    const page = renderPage()
    expect(
      (
        await screen.findByText('你沒有使用這個頁面的權限', { exact: true })
      ).closest('p[role="status"]'),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '前往我的首頁' })).toHaveAttribute(
      'href',
      '/sheets',
    )
    expect(screen.queryByText('目前沒有符合的任務')).not.toBeInTheDocument()
    page.unmount()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: { code: 'server.internal_error' },
          },
          { status: 500 },
        ),
      ),
    )
    renderPage()
    expect(await screen.findByText('無法載入任務')).toBeInTheDocument()
  })

  it('拒絕不符合 Field 列表契約的回應', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([{ id: 'old-workspace' }])),
    )
    renderPage()
    expect(await screen.findByText('無法載入任務')).toBeInTheDocument()
    expect(screen.queryByText('目前沒有符合的任務')).not.toBeInTheDocument()
  })
})

describe('狀態標籤', () => {
  it('同一個狀態在清單與詳情是同一個顏色（#501）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/field/inspection-tasks/task-1')
          ? Response.json(DETAIL)
          : Response.json({ items: [TASK], next_cursor: null }),
      ),
    )
    renderPage()
    const card = await screen.findByRole('link', { name: /查看任務/ })
    const inList = within(card).getByText('待開始')
    expect(inList).toHaveClass('badge', 'badge-warning')
    fireEvent.click(card)
    await screen.findByRole('button', { name: '開始查核' })
    const inDetail = screen.getByText('待開始')
    expect(inDetail.className).toBe(inList.className)
  })

  it('任務卡的地點文字也能開啟任務明細', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/field/inspection-tasks/task-1')
          ? Response.json(DETAIL)
          : Response.json({ items: [TASK], next_cursor: null }),
      ),
    )
    renderPage()
    const card = await screen.findByRole('link', { name: /查看任務/ })

    expect(within(card).getByText('示範工程甲')).toBeInTheDocument()
    fireEvent.click(within(card).getByText('示範工程甲'))
    expect(
      await screen.findByRole('button', { name: '開始查核' }),
    ).toBeInTheDocument()
  })
})

describe('開始查核後返回清單', () => {
  const STARTED = {
    ...DETAIL,
    status: 'IN_PROGRESS',
    started_by: { name_zh: '示範查核員', is_me: true },
  }

  /** 詳情依序回傳 `details`（先看到待開始，開始後才是最新狀態）。 */
  function listFetcher(
    onStart: () => Response,
    details: Array<Record<string, unknown>>,
  ) {
    let detailCalls = 0
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === 'POST') return onStart()
      if (url.includes('status=COMPLETED')) {
        return Response.json({ items: [], next_cursor: null, total_count: 0 })
      }
      if (url.includes('/field/inspection-tasks/task-1')) {
        const next = details[Math.min(detailCalls, details.length - 1)]
        detailCalls += 1
        return Response.json(next)
      }
      const second = {
        ...TASK,
        id: 'task-2',
        name: '第二查核項目',
        item_summary: { first_title: '第二查核項目', item_count: 1 },
      }
      return Response.json({
        items: url.includes('status=PENDING') ? [TASK] : [TASK, second],
        next_cursor: null,
      })
    })
  }

  async function startFirstCard() {
    fireEvent.click(screen.getAllByRole('link', { name: /查看任務/ })[0])
    fireEvent.click(await screen.findByRole('button', { name: '開始查核' }))
    fireEvent.click(screen.getByRole('button', { name: '確認開始查核' }))
  }

  it('成功開始：所有狀態的卡片改為進行中，保留篩選與捲動', async () => {
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollY', 120)
    vi.stubGlobal('scrollTo', scrollTo)
    const fetcher = listFetcher(
      () =>
        Response.json({
          id: 'task-1',
          name: '外牆查核任務',
          status: 'IN_PROGRESS',
        }),
      [DETAIL, STARTED],
    )
    vi.stubGlobal('fetch', fetcher)
    renderPage()
    await screen.findByText('外牆查核任務')
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    await screen.findByRole('link', { name: /第二查核項目/ })
    await startFirstCard()
    expect(await screen.findByText('查核進行中')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /返回任務/ }))
    const cards = await screen.findAllByRole('link', { name: /查看任務/ })
    expect(cards).toHaveLength(2)
    expect(within(cards[0]).getByText('進行中')).toBeInTheDocument()
    expect(within(cards[1]).queryByText('進行中')).toBeNull()
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 120))
    // 列表來自記憶，沒有重抓：只有兩次列表請求。
    const listCalls = fetcher.mock.calls.filter(
      ([input, init]) =>
        !init?.method &&
        !String(input).includes('status=COMPLETED') &&
        !String(input).includes('inspection-tasks/task-1'),
    )
    expect(listCalls).toHaveLength(2)
  })

  it('待開始篩選：開始成功後該筆不再出現在待開始清單', async () => {
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal(
      'fetch',
      listFetcher(
        () =>
          Response.json({
            id: 'task-1',
            name: '外牆查核任務',
            status: 'IN_PROGRESS',
          }),
        [DETAIL, STARTED],
      ),
    )
    renderPage()
    await screen.findByText('外牆查核任務')
    fireEvent.click(screen.getByRole('button', { name: '待開始' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '待開始' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    )
    await startFirstCard()
    await screen.findByText('查核進行中')
    fireEvent.click(screen.getByRole('link', { name: /返回任務/ }))
    expect(await screen.findByText('目前沒有符合的任務')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '待開始' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('取消競態失敗：返回後清單不再出現該筆，其他卡片保留', async () => {
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal(
      'fetch',
      listFetcher(
        () =>
          Response.json(
            { error: { code: 'inspection_task.invalid_transition' } },
            { status: 409 },
          ),
        [
          DETAIL,
          {
            ...DETAIL,
            status: 'CANCELLED',
            cancellation_reason: '施工順序調整',
          },
        ],
      ),
    )
    renderPage()
    await screen.findByText('外牆查核任務')
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    await screen.findByRole('link', { name: /第二查核項目/ })
    await startFirstCard()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '取消原因：施工順序調整。',
    )
    fireEvent.click(screen.getAllByRole('link', { name: /返回任務/ })[0])
    expect(
      await screen.findByRole('link', { name: /第二查核項目/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText('外牆查核任務')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

it('管理者沒有指派任務時預設全部，仍有管理頁入口與 Admin 標記', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    const mine = url.searchParams.get('assigned_to_me') === 'true'
    return Response.json({ items: mine ? [] : [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  renderPage({ user: { is_admin: true } })
  await screen.findByText(TASK.name)
  const scope = screen.getByLabelText('任務範圍')
  expect(within(scope).getByRole('button', { name: '全部' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(screen.queryByRole('region', { name: '我的任務提醒' })).toBeNull()
  expect(screen.getByRole('heading', { name: '全部任務' })).toBeVisible()
  expect(screen.getByText('Admin')).toBeVisible()
  expect(screen.getByRole('link', { name: '人員與公司' })).toHaveAttribute(
    'href',
    '/accounts',
  )
  expect(fieldTaskCalls(fetcher).map(([input]) => String(input))).toEqual([
    expect.stringContaining('assigned_to_me=true'),
    expect.stringContaining('assigned_to_me=false'),
  ])
})

it('有指派的人維持預設我的任務，明確切換不被自動覆蓋', async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      items: [TASK],
      next_cursor: null,
    }),
  )
  vi.stubGlobal('fetch', fetcher)
  renderPage()
  await screen.findByText(TASK.name)
  expect(
    screen.getByRole('heading', { level: 1, name: '我的查驗單' }),
  ).toBeVisible()
  const scope = screen.getByLabelText('任務範圍')
  expect(
    within(scope).getByRole('button', { name: '我的任務' }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(fieldTaskCalls(fetcher)).toHaveLength(1)
  fireEvent.click(within(scope).getByRole('button', { name: '全部' }))
  await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(2))
  fireEvent.click(
    within(screen.getByLabelText('任務範圍')).getByRole('button', {
      name: '我的任務',
    }),
  )
  await waitFor(() => expect(fieldTaskCalls(fetcher)).toHaveLength(3))
  expect(screen.getByTestId('location')).toHaveTextContent('scope=mine')
})

it('我的任務空清單只在空狀態說明，不重複顯示頂部橫幅', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [],
        next_cursor: null,
      }),
    ),
  )
  renderPage()
  await screen.findByText('目前沒有符合的任務')
  fireEvent.click(screen.getByRole('button', { name: '我的任務' }))
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: '我的任務',
      }),
    ).toHaveAttribute('aria-pressed', 'true'),
  )
  expect(screen.queryByRole('region', { name: '我的任務提醒' })).toBeNull()
})

it('現場清單的停用建議人顯示改派提醒', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [
          {
            ...TASK,
            suggested_assignee: {
              name_zh: '示範同事',
              is_active: false,
            },
          },
        ],
        next_cursor: null,
      }),
    ),
  )
  renderPage()
  expect(await screen.findByText('（已停用，請改派）')).toBeVisible()
})

it('我的任務標示結案與封存專案的未完成任務，進行中專案不標示', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [
          { ...TASK, id: 'task-a', name: '進行中專案任務' },
          {
            ...TASK,
            id: 'task-b',
            name: '結案專案任務',
            project_lifecycle_state: 'CLOSED',
          },
          {
            ...TASK,
            id: 'task-c',
            name: '封存專案任務',
            project_lifecycle_state: 'ARCHIVED',
          },
        ],
        next_cursor: null,
      }),
    ),
  )
  renderPage()
  const badges = (name: string) =>
    within(screen.getByText(name).nextElementSibling as HTMLElement)
  await screen.findByText('結案專案任務')
  expect(badges('結案專案任務').getByText('專案已結案')).toBeVisible()
  expect(badges('封存專案任務').getByText('專案已封存')).toBeVisible()
  expect(badges('進行中專案任務').queryByText(/專案已(結案|封存)/)).toBeNull()
})

it('近期已完成預設收合時仍載入未完成清單及完成筆數', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.searchParams.get('status') === 'COMPLETED') {
      return Response.json({ items: [], next_cursor: null, total_count: 2 })
    }
    return Response.json({ items: [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  renderPage()

  expect(await screen.findByText(TASK.name)).toBeVisible()
  expect(
    await screen.findByRole('button', { name: '近期已完成 (2)' }),
  ).toHaveAttribute('aria-expanded', 'false')
  expect(fieldTaskCalls(fetcher)).toHaveLength(1)
  const completedRequest = fetcher.mock.calls.find(([input]) =>
    String(input).includes('status=COMPLETED'),
  )
  expect(completedRequest?.[0]).toContain('assigned_to_me=true')
})

it('CMV-AC33：近期已完成清單卡只在有缺失時並列共用有缺失標示', async () => {
  const completed = (id: string, name: string, hasDefects?: boolean) => ({
    ...TASK,
    id,
    name,
    status: 'COMPLETED',
    completed_at: '2026-12-01T00:00:00Z',
    has_defects: hasDefects,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://testserver')
      if (url.searchParams.get('status') === 'COMPLETED') {
        return Response.json({
          items: [
            completed('done-bad', '有缺失的已完成任務', true),
            completed('done-ok', '無缺失的已完成任務', false),
            completed('done-legacy', '未帶欄位的已完成任務'),
          ],
          next_cursor: null,
          total_count: 3,
        })
      }
      return Response.json({ items: [TASK], next_cursor: null })
    }),
  )
  renderPage()
  fireEvent.click(await screen.findByRole('button', { name: /近期已完成/ }))
  const card = async (name: RegExp) =>
    (await screen.findByRole('link', { name })) as HTMLElement
  const bad = await card(/有缺失的已完成任務/)
  const defect = within(bad).getByText(STATUS_BADGES.HAS_DEFECTS.label)
  expect(defect).toHaveClass(
    'badge',
    `badge-${STATUS_BADGES.HAS_DEFECTS.variant}`,
  )
  expect(within(bad).getByText(STATUS_BADGES.COMPLETED.label)).toHaveClass(
    'badge-success',
  )
  for (const name of [/無缺失的已完成任務/, /未帶欄位的已完成任務/]) {
    const other = await card(name)
    expect(within(other).getByText('已完成')).toBeVisible()
    expect(within(other).queryByText('有缺失')).toBeNull()
  }
  const pending = screen.getByRole('link', { name: new RegExp(TASK.name) })
  expect(within(pending).queryByText('有缺失')).toBeNull()
})

it('切換我的任務與全部會同步篩選近期已完成', async () => {
  const completedCalls: string[] = []
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.searchParams.get('status') === 'COMPLETED') {
      completedCalls.push(url.search)
      return Response.json({ items: [], next_cursor: null, total_count: 0 })
    }
    return Response.json({ items: [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  renderPage()
  await screen.findByRole('button', { name: '近期已完成 (0)' })
  expect(completedCalls).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
  await screen.findByRole('heading', { name: '還沒有已完成的任務' })
  expect(completedCalls).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '全部' }))
  await waitFor(() => expect(completedCalls).toHaveLength(2))
  expect(completedCalls[0]).toContain('assigned_to_me=true')
  expect(completedCalls[1]).toContain('assigned_to_me=false')
})

it('近期已完成展開時顯示載入中', async () => {
  const fetcher = vi.fn((input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.searchParams.get('status') === 'COMPLETED') {
      return new Promise<Response>(() => {})
    }
    return Promise.resolve(Response.json({ items: [TASK], next_cursor: null }))
  })
  vi.stubGlobal('fetch', fetcher)
  renderPage()
  fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
  expect(await screen.findByText('載入近期已完成任務中')).toBeVisible()
})

it('近期已完成預設收合，展開顯示筆數與綠色標籤並可唯讀返回', async () => {
  const completed = {
    ...TASK,
    id: 'completed-1',
    name: '設備間試壓紀錄',
    status: 'COMPLETED',
    completed_at: '2026-10-10T08:00:00Z',
  }
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.pathname.endsWith('/evidence')) {
      return Response.json({ all_points_satisfied: true, items: [] })
    }
    if (url.pathname.endsWith('/photos')) {
      return Response.json({ items: [], next_cursor: null })
    }
    if (url.pathname.endsWith('/completed-1')) {
      return Response.json({
        ...DETAIL,
        ...completed,
        suggested_assignee: { name_zh: '示範查核員', is_me: true },
        started_by: null,
        cancellation_reason: null,
        items: [],
      })
    }
    if (url.searchParams.get('status') === 'COMPLETED') {
      return Response.json({
        items: [completed],
        next_cursor: null,
        total_count: 1,
      })
    }
    return Response.json({ items: [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  Object.defineProperty(window, 'scrollY', { value: 321, configurable: true })
  renderPage()

  const toggle = screen.getByRole('button', { name: /近期已完成/ })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  const card = await screen.findByRole('link', {
    name: /設備間試壓紀錄.*已完成/,
  })
  expect(
    screen.getByRole('button', { name: /近期已完成 \(1\)/ }),
  ).toHaveAttribute('aria-expanded', 'true')
  expect(card.querySelector('.badge-success')).toHaveTextContent('已完成')
  fireEvent.click(card)

  expect(
    await screen.findByRole('heading', { name: '設備間試壓紀錄' }),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '開始查核' })).toBeNull()
  expect(
    await screen.findByText(
      /任務已完成，照片不能直接新增、修改或刪除。要修改請按「更正這一項」/,
    ),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('link', { name: '返回任務' }))
  expect(
    await screen.findByRole('button', { name: /近期已完成 \(1\)/ }),
  ).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 321))
})

it('近期已完成卡片顯示單項與多項摘要並隱藏空摘要', async () => {
  const completed = [
    {
      ...TASK,
      id: 'completed-summary-single',
      name: '單項完成任務',
      status: 'COMPLETED',
      completed_at: '2026-10-10T08:00:00Z',
      item_summary: { first_title: '單一查核項目', item_count: 1 },
    },
    {
      ...TASK,
      id: 'completed-summary-multiple',
      name: '多項完成任務',
      status: 'COMPLETED',
      completed_at: '2026-10-09T08:00:00Z',
      item_summary: { first_title: '首項查核項目', item_count: 3 },
    },
    {
      ...TASK,
      id: 'completed-summary-empty',
      name: '空摘要完成任務',
      status: 'COMPLETED',
      completed_at: '2026-10-08T08:00:00Z',
      item_summary: { first_title: null, item_count: 0 },
    },
  ]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://testserver')
      return url.searchParams.get('status') === 'COMPLETED'
        ? Response.json({
            items: completed,
            next_cursor: null,
            total_count: completed.length,
          })
        : Response.json({ items: [TASK], next_cursor: null })
    }),
  )
  renderPage()
  fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))

  const single = await screen.findByRole('link', { name: /單項完成任務/ })
  const multiple = screen.getByRole('link', { name: /多項完成任務/ })
  const empty = screen.getByRole('link', { name: /空摘要完成任務/ })
  expect(within(single).getByText('單一查核項目')).toBeVisible()
  expect(within(multiple).getByText('首項查核項目等 3 項')).toBeVisible()
  expect(empty.querySelector('.field-card-item-summary')).toBeNull()
})

it('瀏覽器上一頁還原近期已完成第二頁、cursor、展開與捲動位置', async () => {
  const first = {
    ...TASK,
    id: 'history-completed-1',
    name: '歷史第一頁完成任務',
    status: 'COMPLETED',
    completed_at: '2026-10-10T08:00:00Z',
  }
  const second = {
    ...TASK,
    id: 'history-completed-2',
    name: '歷史第二頁完成任務',
    status: 'COMPLETED',
    completed_at: '2026-10-09T08:00:00Z',
  }
  const third = {
    ...TASK,
    id: 'history-completed-3',
    name: '歷史第三頁完成任務',
    status: 'COMPLETED',
    completed_at: '2026-10-08T08:00:00Z',
  }
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.pathname.endsWith('/evidence')) {
      return Response.json({ all_points_satisfied: true, items: [] })
    }
    if (url.pathname.endsWith('/photos')) {
      return Response.json({ items: [], next_cursor: null })
    }
    if (url.pathname.endsWith('/history-completed-2')) {
      return Response.json({
        ...DETAIL,
        ...second,
        suggested_assignee: { name_zh: '示範查核員', is_me: true },
        started_by: null,
        cancellation_reason: null,
        items: [],
      })
    }
    if (url.searchParams.get('status') === 'COMPLETED') {
      const cursor = url.searchParams.get('cursor')
      if (cursor === 'completed-last') {
        return Response.json({
          items: [third],
          next_cursor: null,
          total_count: 3,
        })
      }
      if (cursor === 'completed-next') {
        return Response.json({
          items: [second],
          next_cursor: 'completed-last',
          total_count: 3,
        })
      }
      return Response.json({
        items: [first],
        next_cursor: 'completed-next',
        total_count: 3,
      })
    }
    return Response.json({ items: [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  Object.defineProperty(window, 'scrollY', { value: 444, configurable: true })
  renderPage({ historyBack: true })

  fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
  await screen.findByRole('link', { name: /歷史第一頁完成任務/ })
  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  const secondCard = await screen.findByRole('link', {
    name: /歷史第二頁完成任務/,
  })
  fireEvent.click(secondCard)
  await screen.findByRole('heading', { name: '歷史第二頁完成任務' })

  fireEvent.click(screen.getByRole('button', { name: '瀏覽器上一頁' }))
  expect(
    await screen.findByRole('link', { name: /歷史第二頁完成任務/ }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: /近期已完成 \(3\)/ }),
  ).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 444))
  const completedRequests = () =>
    fetcher.mock.calls.filter(([input]) =>
      String(input).includes('status=COMPLETED'),
    )
  expect(completedRequests()).toHaveLength(2)

  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  await screen.findByRole('link', { name: /歷史第三頁完成任務/ })
  expect(String(completedRequests()[2][0])).toContain('cursor=completed-last')
})

it('近期已完成第二頁詳情返回時保留項目、展開與捲動位置', async () => {
  const first = {
    ...TASK,
    id: 'completed-page-1',
    name: '第一頁已完成任務',
    status: 'COMPLETED',
    completed_at: '2026-10-10T08:00:00Z',
  }
  const second = {
    ...TASK,
    id: 'completed-page-2',
    name: '第二頁已完成任務',
    status: 'COMPLETED',
    completed_at: '2026-10-09T08:00:00Z',
  }
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.pathname.endsWith('/evidence')) {
      return Response.json({ all_points_satisfied: true, items: [] })
    }
    if (url.pathname.endsWith('/photos')) {
      return Response.json({ items: [], next_cursor: null })
    }
    if (url.pathname.endsWith('/completed-page-2')) {
      return Response.json({
        ...DETAIL,
        ...second,
        suggested_assignee: { name_zh: '示範查核員', is_me: true },
        started_by: null,
        cancellation_reason: null,
        items: [],
      })
    }
    if (url.searchParams.get('status') === 'COMPLETED') {
      return Response.json(
        url.searchParams.get('cursor') === 'completed-next'
          ? { items: [second], next_cursor: null, total_count: 2 }
          : {
              items: [first],
              next_cursor: 'completed-next',
              total_count: 2,
            },
      )
    }
    return Response.json({ items: [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  Object.defineProperty(window, 'scrollY', { value: 777, configurable: true })
  renderPage()

  fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
  await screen.findByRole('link', { name: /第一頁已完成任務/ })
  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  const secondPageCard = await screen.findByRole('link', {
    name: /第二頁已完成任務/,
  })
  expect(secondPageCard.querySelector('.badge-success')).toHaveTextContent(
    '已完成',
  )
  fireEvent.click(secondPageCard)

  expect(
    await screen.findByRole('heading', { name: '第二頁已完成任務' }),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '開始查核' })).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '返回任務' }))

  expect(
    await screen.findByRole('link', { name: /第二頁已完成任務/ }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: /近期已完成 \(2\)/ }),
  ).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(scroll).toHaveBeenCalledWith(0, 777))
  expect(
    fetcher.mock.calls.filter(([input]) =>
      String(input).includes('status=COMPLETED'),
    ),
  ).toHaveLength(2)
})

it('近期已完成顯示空狀態與載入錯誤重試', async () => {
  let failCompleted = true
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://testserver')
    if (url.searchParams.get('status') === 'COMPLETED') {
      if (failCompleted) {
        return Response.json(
          { error: { code: 'server.error' } },
          { status: 500 },
        )
      }
      return Response.json({ items: [], next_cursor: null, total_count: 0 })
    }
    return Response.json({ items: [TASK], next_cursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  renderPage()
  fireEvent.click(screen.getByRole('button', { name: /近期已完成/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '無法載入近期已完成任務',
  )
  failCompleted = false
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  expect(
    await screen.findByRole('heading', { name: '還沒有已完成的任務' }),
  ).toBeVisible()
})

describe('完成任務後返回清單', () => {
  const POINT = {
    sequence: 1,
    title: '防火填塞',
    instruction: null,
    text_standard: null,
    numeric_standard: null,
    measurement_fields: [],
    evidence_requirements: [],
  }
  const IN_PROGRESS_DETAIL = {
    ...DETAIL,
    status: 'IN_PROGRESS',
    started_by: { name_zh: '示範查核員', is_me: true },
    items: [
      {
        title: '外牆鋼筋查核',
        instruction: null,
        inspection_points: [POINT],
      },
    ],
  }
  const RESULTS = {
    items: [
      {
        item_id: 'item-1',
        title: '外牆鋼筋查核',
        item_status: 'TODO',
        needs_reinspection: false,
        points: [
          {
            point_id: 'point-1',
            sequence: 1,
            title: '防火填塞',
            measurement_fields: [],
            result: {
              point_id: 'point-1',
              outcome: 'PASS',
              severity: null,
              comment: null,
              na_reason: null,
              measurements: [],
              revision: 1,
              recorded_by: { name_zh: '示範查核員', is_me: true },
              updated_at: '2026-12-01T00:00:00Z',
            },
          },
        ],
      },
    ],
    has_defects: false,
  }

  /** `completed` 為真時，伺服器端的清單已經反映完成。 */
  function completionFetcher() {
    let completed = false
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes(':complete')) {
        completed = true
        return Response.json({ id: 'task-1', status: 'COMPLETED' })
      }
      if (url.endsWith('/completion-check')) {
        return Response.json({
          ready: true,
          problems: [],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 1,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      if (url.endsWith('/results')) return Response.json(RESULTS)
      if (url.endsWith('/workflow-summary')) {
        return Response.json({ viewer_permission_codes: [] })
      }
      if (url.includes('status=COMPLETED')) {
        return Response.json({
          items: completed
            ? [
                {
                  ...TASK,
                  status: 'COMPLETED',
                  completed_at: '2026-12-08T00:00:00Z',
                },
              ]
            : [],
          next_cursor: null,
          total_count: completed ? 1 : 0,
        })
      }
      if (url.includes('/field/inspection-tasks/task-1')) {
        return Response.json(
          completed
            ? { ...IN_PROGRESS_DETAIL, status: 'COMPLETED' }
            : IN_PROGRESS_DETAIL,
        )
      }
      void init
      return Response.json({
        items: completed ? [] : [{ ...TASK, status: 'IN_PROGRESS' }],
        next_cursor: null,
      })
    })
  }

  it('CMV-AC33：完成後按返回任務，清單顯示最新狀態而非舊的進行中', async () => {
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal('fetch', completionFetcher())
    renderPage()
    const card = await screen.findByRole('link', { name: /查看任務/ })
    expect(within(card).getByText('進行中')).toBeInTheDocument()
    fireEvent.click(card)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    await screen.findByRole('heading', { name: '完成前檢查' })
    fireEvent.click(await screen.findByRole('button', { name: '檢查並完成' }))
    const confirmBox = await screen.findByRole('group', {
      name: '確認完成這個任務？',
    })
    fireEvent.click(
      within(confirmBox).getByRole('button', { name: '確認完成任務' }),
    )
    await screen.findByText('任務已完成。')
    fireEvent.click(screen.getByRole('link', { name: /返回任務/ }))

    // 進行中清單不再有這一筆；近期已完成改為重新讀取，筆數與卡片都更新。
    fireEvent.click(await screen.findByRole('button', { name: /近期已完成/ }))
    const done = await screen.findByRole('link', { name: /查看任務/ })
    expect(within(done).getByText('已完成')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /查看任務/ })).toHaveLength(1)
  })
})

it('SHT-R98：暫存返回後空清單回應不得洗掉原有查詢條件', async () => {
  const fetcher = vi.fn(async () =>
    Response.json({ items: [], next_cursor: null, total_count: 0 }),
  )
  vi.stubGlobal('fetch', fetcher)
  const search = '?floor=3F&view=INCOMPLETE&q=DEMO'
  renderPage({ search, state: { restoreTaskList: true } })
  expect(await screen.findByText('目前沒有指派給你的任務')).toBeVisible()
  expect(screen.getByTestId('location')).toHaveTextContent(
    `"search":"${search}"`,
  )
  expect(fieldTaskCalls(fetcher)).toHaveLength(1)
})
