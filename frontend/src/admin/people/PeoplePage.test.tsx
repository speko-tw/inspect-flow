import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import RealPeoplePage, { AccountCreationProvider } from './PeoplePage'
import { HttpError } from '../../http'

const peopleApiMock = vi.hoisted(() => ({
  request: vi.fn(),
  createUser: vi.fn(),
  listCompanies: vi.fn().mockResolvedValue([]),
  managementErrorMessage: vi.fn((error: { code?: string }) =>
    error.code === 'user.username_conflict'
      ? '帳號名稱已被使用。'
      : '欄位內容不正確。',
  ),
  isAdmin: true,
  isPeopleManager: false,
  listMounts: 0,
}))

vi.mock('../api', () => ({
  request: peopleApiMock.request,
  createUser: peopleApiMock.createUser,
  listCompanies: peopleApiMock.listCompanies,
  managementErrorMessage: peopleApiMock.managementErrorMessage,
}))

vi.mock('../../auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    user: {
      id: 'delegate-self',
      is_admin: peopleApiMock.isAdmin,
      management_rights: {
        people: peopleApiMock.isPeopleManager,
        all_projects: false,
        templates: false,
      },
    },
    clear: vi.fn(),
  }),
}))

function PeoplePage(props: Parameters<typeof RealPeoplePage>[0]) {
  return (
    <AccountCreationProvider>
      <RealPeoplePage {...props} />
    </AccountCreationProvider>
  )
}

vi.mock('../UsersPage', () => {
  function MockUsersPage({
    initialQuery,
    detailUserId,
    listFilters,
    onFilterChange,
    onQueryApplied,
  }: {
    initialQuery: string
    detailUserId?: string | null
    listFilters?: {
      company_id?: string
      is_active?: boolean
      without_projects?: boolean
    }
    onFilterChange?: (key: string, value: string) => void
    onQueryApplied?: (value: string) => void
  }) {
    const location = useLocation()
    useEffect(() => {
      peopleApiMock.listMounts += 1
    }, [])
    return (
      <section>
        <span>搜尋：{initialQuery}</span>
        <input
          aria-label="搜尋人員"
          value={initialQuery}
          onChange={(event) => onQueryApplied?.(event.target.value)}
        />
        <span data-testid="filters">{JSON.stringify(listFilters)}</span>
        <button
          onClick={() => onFilterChange?.('is_active', 'true')}
          type="button"
        >
          測試啟用篩選
        </button>
        <button
          onClick={() => onFilterChange?.('is_active', 'false')}
          type="button"
        >
          測試停用篩選
        </button>
        {detailUserId && <span>詳情：{detailUserId}</span>}
        <Link to={`/accounts/person-1${location.search}`}>開啟林沐青</Link>
      </section>
    )
  }
  return { default: MockUsersPage }
})

describe('PeoplePage', () => {
  beforeEach(() => {
    peopleApiMock.isAdmin = true
    peopleApiMock.isPeopleManager = false
    peopleApiMock.request.mockReset()
    peopleApiMock.listMounts = 0
  })

  it('keeps restricted access on the shared people route without create action', async () => {
    peopleApiMock.isAdmin = false
    render(
      <DataMemoryRouter initialEntries={['/accounts']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(screen.queryByRole('link', { name: '新增人員' })).toBeNull()
    expect(screen.getByText('搜尋：')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '開啟林沐青' }))
    expect(screen.getByText('詳情：person-1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新增人員' })).toBeNull()
    expect(peopleApiMock.request).not.toHaveBeenCalled()
  })

  it('P2 people manager can open the single-page person form directly', () => {
    peopleApiMock.isAdmin = false
    peopleApiMock.isPeopleManager = true
    render(
      <DataMemoryRouter initialEntries={['/accounts/new']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(
      screen.getByRole('heading', { name: '新增人員', level: 1 }),
    ).toBeVisible()
    expect(screen.getByRole('textbox', { name: '姓名' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: '帳號名稱' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: '電子郵件' })).toBeVisible()
  })

  it('一般使用者直開新增人員網址會被拒絕', () => {
    peopleApiMock.isAdmin = false
    render(
      <DataMemoryRouter initialEntries={['/accounts/new']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(screen.getByText('你沒有新增人員的權限。')).toBeVisible()
    expect(screen.queryByRole('textbox', { name: '帳號名稱' })).toBeNull()
  })

  it('routes person detail through UsersPage instead of the legacy delegate API', async () => {
    peopleApiMock.isAdmin = false
    render(
      <DataMemoryRouter initialEntries={['/accounts/person-1']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )
    expect(screen.getByText('詳情：person-1')).toBeVisible()
    expect(peopleApiMock.request).not.toHaveBeenCalledWith(
      expect.stringContaining('/module-delegate/'),
    )
  })

  it('uses the shared account list instead of the legacy delegate search API', async () => {
    peopleApiMock.isAdmin = false
    peopleApiMock.request.mockResolvedValue({
      items: [
        { id: 'delegate-person', username: 'field.member', name_zh: '林沐青' },
      ],
      next_cursor: null,
    })
    render(
      <DataMemoryRouter initialEntries={['/accounts']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(screen.getByText('搜尋：')).toBeVisible()
    expect(peopleApiMock.request).not.toHaveBeenCalledWith(
      expect.stringContaining('/module-delegate/users'),
    )
  })

  it('搜尋更新網址但不重掛清單，輸入焦點與其他篩選保持', () => {
    render(
      <DataMemoryRouter
        initialEntries={['/accounts?company_id=company-1&is_active=false']}
      >
        <PeoplePage onTemporaryPassword={vi.fn()} />
        <RouteProbe />
      </DataMemoryRouter>,
    )
    const search = screen.getByRole('textbox', { name: '搜尋人員' })
    search.focus()
    fireEvent.change(search, { target: { value: 'anna' } })
    expect(search).toHaveFocus()
    expect(screen.getByTestId('route')).toHaveTextContent(
      '/accounts?company_id=company-1&is_active=false&q=anna',
    )
    expect(peopleApiMock.listMounts).toBe(1)
  })

  it('新增帳號是帳號頁的主要按鈕', async () => {
    peopleApiMock.request.mockResolvedValue({ items: [] })
    render(
      <DataMemoryRouter initialEntries={['/accounts']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(await screen.findByRole('link', { name: '新增人員' })).toHaveClass(
      'btn-primary',
    )
    expect(
      screen.getByRole('heading', { level: 1, name: '人員與公司' }),
    ).toBeVisible()
    expect(
      screen.getByText('管理人員帳號、公司資料與專案角色。'),
    ).toBeVisible()
  })

  it('新增頁公司選項回傳 403 時顯示無權限頁', async () => {
    peopleApiMock.listCompanies.mockRejectedValueOnce(new HttpError(403))
    render(
      <DataMemoryRouter initialEntries={['/accounts/new']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: '無權限' }),
    ).toBeVisible()
    expect(screen.queryByRole('textbox', { name: '帳號名稱' })).toBeNull()
  })

  it.each(['返回人員清單', '取消'])(
    'ADM-AC56：%s 保留搜尋且遵守各自歷史行為',
    async (action) => {
      render(
        <DataMemoryRouter
          initialEntries={['/companies', '/accounts/new?q=anna']}
          initialIndex={1}
        >
          <PeoplePage onTemporaryPassword={vi.fn()} />
          <RouteProbe />
        </DataMemoryRouter>,
      )
      expect(screen.getByRole('heading', { name: '新增人員' })).toBeVisible()
      expect(screen.queryByText('詳情：new')).toBeNull()
      fireEvent.click(
        screen.getByRole(action === '取消' ? 'button' : 'link', {
          name: action,
        }),
      )
      expect(screen.getByTestId('route')).toHaveTextContent('/accounts?q=anna')
      fireEvent.click(screen.getByRole('button', { name: '測試上一頁' }))
      await waitFor(() =>
        expect(screen.getByTestId('route')).toHaveTextContent(
          action === '取消' ? '/companies' : '/accounts/new?q=anna',
        ),
      )
    },
  )

  it('ADM-AC56：建立成功以 replace 進詳情並保留一次性密碼', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    peopleApiMock.createUser.mockResolvedValue({
      id: 'person-1',
      username: 'anna',
      name_zh: '新帳號',
      temporary_password: 'once-only-password',
    })
    render(
      <DataMemoryRouter
        initialEntries={['/companies', '/accounts/new?q=anna']}
        initialIndex={1}
      >
        <AccountCreationProvider>
          <PeoplePage onTemporaryPassword={vi.fn()} />
        </AccountCreationProvider>
        <RouteProbe />
      </DataMemoryRouter>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
      target: { value: 'anna' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
      target: { value: '新帳號' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
      target: { value: 'anna@example.test' },
    })
    const createButton = screen.getByRole('button', { name: '新增人員' })
    await waitFor(() => expect(createButton).toBeEnabled())
    fireEvent.click(createButton)
    expect(await screen.findByText('詳情：person-1')).toBeVisible()
    expect(screen.getByTestId('route')).toHaveTextContent(
      '/accounts/person-1?q=anna',
    )
    expect(
      screen.getByRole('heading', { name: '已新增人員：新帳號' }),
    ).toBeVisible()
    // UDS-R18：建立表單已消失，完成結果承接焦點，不能掉到 body。
    // 焦點由 effect／rAF 交接，不是同步完成，故用 waitFor 等待。
    await waitFor(() =>
      expect(
        screen
          .getByRole('heading', { name: '已新增人員：新帳號' })
          .closest('.notice'),
      ).toHaveFocus(),
    )
    expect(screen.getByLabelText('臨時密碼')).toHaveTextContent(
      'once-only-password',
    )
    fireEvent.click(screen.getByRole('button', { name: '測試上一頁' }))
    await waitFor(() =>
      expect(screen.getByTestId('route')).toHaveTextContent('/companies'),
    )
    expect(screen.queryByLabelText('臨時密碼')).toBeNull()
    confirm.mockRestore()
  })

  it('刪除人員後導回清單，成功提示承接焦點', async () => {
    render(
      <DataMemoryRouter
        initialEntries={[
          {
            pathname: '/accounts',
            state: { managementNotice: '已刪除人員「林沐青」。' },
          },
        ]}
      >
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    const notice = await screen.findByText('已刪除人員「林沐青」。')

    await waitFor(() =>
      expect(notice.closest('[role="status"]')).toHaveFocus(),
    )
  })

  it('補預設啟用篩選時保留導頁帶來的 state', async () => {
    render(
      <DataMemoryRouter
        initialEntries={[
          { pathname: '/accounts', state: { notice: '密碼已變更。' } },
        ]}
      >
        <PeoplePage onTemporaryPassword={vi.fn()} />
        <RouteProbe />
      </DataMemoryRouter>,
    )

    await waitFor(() =>
      expect(screen.getByTestId('route')).toHaveTextContent(
        '/accounts?is_active=true',
      ),
    )
    expect(screen.getByTestId('route-state')).toHaveTextContent(
      '{"notice":"密碼已變更。"}',
    )
  })

  it('將帳號名稱 API 欄位錯誤標在帳號欄位', async () => {
    const apiError = new HttpError(409, 'user.username_conflict')
    apiError.fields = [{ path: '/username', code: 'user.username_conflict' }]
    peopleApiMock.createUser.mockRejectedValue(apiError)
    render(
      <DataMemoryRouter initialEntries={['/accounts/new']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
      target: { value: 'taken' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
      target: { value: '測試人員' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
      target: { value: 'test@example.test' },
    })
    const createButton = screen.getByRole('button', { name: '新增人員' })
    await waitFor(() => expect(createButton).toBeEnabled())
    fireEvent.click(createButton)
    expect(await screen.findByText('帳號名稱已被使用。')).toBeVisible()
    expect(screen.getByRole('textbox', { name: '帳號名稱' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(screen.getByDisplayValue('測試人員')).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('新增表單有輸入後返回會先要求確認', async () => {
    render(
      <DataMemoryRouter initialEntries={['/accounts/new']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
        <RouteProbe />
      </DataMemoryRouter>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
      target: { value: 'draft' },
    })
    fireEvent.click(screen.getByRole('link', { name: '返回人員清單' }))
    expect(
      await screen.findByRole('heading', { name: '有尚未儲存的變更' }),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '繼續編輯' })).toBeVisible()
    expect(screen.getByRole('button', { name: '捨棄變更' })).toBeVisible()
    expect(screen.getByTestId('route')).toHaveTextContent('/accounts/new')
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByRole('textbox', { name: '帳號名稱' })).toHaveValue(
      'draft',
    )
  })

  it('以 URL 初始化篩選並在切換狀態後更新網址與 request filters', () => {
    render(
      <DataMemoryRouter
        initialEntries={[
          '/accounts?q=ana&company_id=company-1&is_active=false&without_projects=true&cursor=old-page',
        ]}
      >
        <PeoplePage onTemporaryPassword={vi.fn()} />
        <RouteProbe />
      </DataMemoryRouter>,
    )
    expect(screen.getByTestId('filters')).toHaveTextContent(
      '{"company_id":"company-1","is_active":false,"without_projects":true}',
    )
    fireEvent.click(screen.getByRole('button', { name: '測試啟用篩選' }))
    expect(screen.getByTestId('route')).toHaveTextContent(
      '/accounts?q=ana&company_id=company-1&is_active=true&without_projects=true',
    )
  })

  it('未指定狀態預設啟用中並保留其他篩選', async () => {
    render(
      <DataMemoryRouter
        initialEntries={[
          '/accounts?q=ana&company_id=company-1&without_projects=true&cursor=old',
        ]}
      >
        <PeoplePage onTemporaryPassword={vi.fn()} />
        <RouteProbe />
      </DataMemoryRouter>,
    )

    expect(screen.getByTestId('filters')).toHaveTextContent(
      '{"company_id":"company-1","is_active":true,"without_projects":true}',
    )
    await waitFor(() =>
      expect(screen.getByTestId('route')).toHaveTextContent(
        '/accounts?q=ana&company_id=company-1&without_projects=true&is_active=true',
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: '測試停用篩選' }))
    expect(screen.getByTestId('filters')).toHaveTextContent(
      '{"company_id":"company-1","is_active":false,"without_projects":true}',
    )
    expect(screen.getByTestId('route')).toHaveTextContent(
      '/accounts?q=ana&company_id=company-1&without_projects=true&is_active=false',
    )
    fireEvent.click(screen.getByRole('link', { name: '開啟林沐青' }))
    expect(screen.getByText('詳情：person-1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回人員清單' })).toHaveAttribute(
      'href',
      '/accounts?q=ana&company_id=company-1&without_projects=true&is_active=false',
    )
  })

  it.each(['新增人員', '開啟林沐青'])(
    '清單到 %s 使用一般導頁，上一頁回清單',
    async (label) => {
      render(
        <DataMemoryRouter initialEntries={['/accounts?q=anna']}>
          <PeoplePage onTemporaryPassword={vi.fn()} />
          <RouteProbe />
        </DataMemoryRouter>,
      )
      fireEvent.click(screen.getByRole('link', { name: label }))
      expect(screen.getByTestId('route')).not.toHaveTextContent(
        '/accounts?q=anna',
      )
      fireEvent.click(screen.getByRole('button', { name: '測試上一頁' }))
      await waitFor(() =>
        expect(screen.getByTestId('route')).toHaveTextContent(
          '/accounts?q=anna',
        ),
      )
    },
  )

  it('缺少 provider 立即報錯，不能靜默丟失密碼', () => {
    render(
      <DataMemoryRouter>
        <RealPeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )
    expect(
      screen.getByText('PeoplePage requires AccountCreationProvider'),
    ).toBeVisible()
  })

  it('shows not-found for a malformed account id without any request', () => {
    render(
      <DataMemoryRouter initialEntries={['/accounts/..%2Fcompanies%3Fx']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(screen.getByText('找不到這個帳號')).toBeVisible()
    expect(peopleApiMock.request).not.toHaveBeenCalled()
    expect(screen.queryByText('模組授權')).toBeNull()
  })

  it('shows not-found instead of crashing on a broken percent encoding', () => {
    render(
      <DataMemoryRouter initialEntries={['/accounts/%E0%A4%A']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(screen.getByText('找不到這個帳號')).toBeVisible()
    expect(peopleApiMock.request).not.toHaveBeenCalled()
  })

  it('does not render a second participating-project section', async () => {
    peopleApiMock.request.mockResolvedValue({ items: [] })
    render(
      <DataMemoryRouter initialEntries={['/accounts/person-1']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(screen.getByText('詳情：person-1')).toBeVisible()
    expect(screen.queryByRole('heading', { name: '參與專案' })).toBeNull()
    expect(peopleApiMock.request).not.toHaveBeenCalledWith(
      '/users/person-1/participating-projects',
    )
  })

  it('keeps list search in the route when opening a person', () => {
    peopleApiMock.request.mockResolvedValue({ items: [] })
    render(
      <DataMemoryRouter initialEntries={['/accounts?q=林沐']}>
        <PeoplePage onTemporaryPassword={vi.fn()} />
      </DataMemoryRouter>,
    )

    expect(
      screen.getByRole('heading', { name: '人員與公司' }),
    ).toBeInTheDocument()
    expect(screen.getByText('搜尋：林沐')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '開啟林沐青' }))

    expect(screen.getByRole('link', { name: '返回人員清單' })).toHaveAttribute(
      'href',
      '/accounts?q=%E6%9E%97%E6%B2%90&is_active=true',
    )
    expect(screen.getByText('詳情：person-1')).toBeInTheDocument()
    expect(screen.getByText('搜尋：林沐')).toBeInTheDocument()
  })
})

function RouteProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output data-testid="route">
        {location.pathname}
        {location.search}
      </output>
      <span data-testid="route-state">{JSON.stringify(location.state)}</span>
      <button onClick={() => navigate(-1)}>測試上一頁</button>
    </>
  )
}
