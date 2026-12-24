import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import { currentUserFixture } from '../testing/contractFixtures'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import CompaniesPage from './CompaniesPage'

const api = vi.hoisted(() => ({
  getCompany: vi.fn(),
  listCompaniesPage: vi.fn(),
}))
vi.mock('./api', async (load) => ({
  ...(await load<typeof import('./api')>()),
  ...api,
}))
vi.mock('./CompanyDetail', () => ({
  CompanyDetail: ({
    onDirty,
    onEditingChange,
    onPeopleLoaded,
    dangerActions,
  }: {
    onDirty: (dirty: boolean) => void
    onEditingChange: (editing: boolean) => void
    onPeopleLoaded: (count: number) => void
    dangerActions?: ReactNode
  }) => {
    useEffect(() => onPeopleLoaded(0), [onPeopleLoaded])
    return (
      <>
        <section aria-label="公司資料編輯測試替身">
          <button
            onClick={() => {
              onEditingChange(true)
              onDirty(true)
            }}
            type="button"
          >
            編輯公司資料
          </button>
          <button
            onClick={() => {
              onEditingChange(false)
              onDirty(false)
            }}
            type="button"
          >
            取消編輯公司資料
          </button>
        </section>
        {dangerActions}
      </>
    )
  },
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function renderPage(
  path: string,
  user = currentUserFixture({
    is_admin: false,
    management_rights: { people: true, all_projects: false, templates: false },
  }),
) {
  return render(
    <DataMemoryRouter initialEntries={[path]}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <CompaniesPage />
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

function LocationOutput() {
  const location = useLocation()
  return (
    <output data-testid="current-location">
      {location.pathname + location.search}
    </output>
  )
}

it('people manager opens deleted company URL read-only without fetching profile or contacts', async () => {
  api.getCompany.mockResolvedValue({
    id: '12345678-1234-1234-1234-123456789abc',
    name: '歷史公司',
    is_active: false,
    deleted_at: '2026-12-01T00:00:00Z',
    email: 'private@example.test',
  })
  renderPage('/companies/12345678-1234-1234-1234-123456789abc')
  expect(
    await screen.findByRole('heading', { name: '歷史公司（已刪除）' }),
  ).toBeVisible()
  expect(screen.getByText(/既有工程紀錄仍會保留/)).toBeVisible()
  expect(screen.queryByText('private@example.test')).toBeNull()
  expect(screen.queryByRole('heading', { name: '公司聯絡窗口' })).toBeNull()
  expect(screen.queryByRole('heading', { name: '旗下人員' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Logo' })).toBeNull()
  expect(
    screen.queryByRole('button', { name: /修改|刪除|啟用|停用/ }),
  ).toBeNull()
  expect(api.getCompany).toHaveBeenCalledOnce()
  expect(api.listCompaniesPage).not.toHaveBeenCalled()
})

it('normal user is denied from company route', async () => {
  renderPage(
    '/companies/12345678-1234-1234-1234-123456789abc',
    currentUserFixture({
      is_admin: false,
      management_rights: {
        people: false,
        all_projects: false,
        templates: false,
      },
    }),
  )
  expect(await screen.findByText(/沒有權限|無權限/)).toBeVisible()
  expect(api.getCompany).not.toHaveBeenCalled()
})

it('delegate-only user without people right is denied', async () => {
  renderPage(
    '/companies/12345678-1234-1234-1234-123456789abc',
    currentUserFixture({
      is_admin: false,
      management_rights: {
        people: false,
        all_projects: true,
        templates: false,
      },
    }),
  )
  expect(await screen.findByText(/沒有權限|無權限/)).toBeVisible()
  expect(api.getCompany).not.toHaveBeenCalled()
})

it('deleted/inactive list rows distinguish selection and status', async () => {
  api.listCompaniesPage.mockResolvedValue({
    items: [
      {
        id: '12345678-1234-1234-1234-123456789abc',
        name: '退場公司',
        is_active: false,
        deleted_at: '2026-12-01',
        report_name: '退場公司有限公司',
        tax_id: '12345678',
        work_scope: '設備維護',
        people_count: 2,
        contact_count: 1,
      },
      {
        id: '22345678-1234-1234-1234-123456789abc',
        name: '停用公司',
        is_active: false,
        deleted_at: null,
        report_name: null,
        tax_id: null,
        work_scope: null,
        people_count: 0,
        contact_count: 0,
      },
    ],
    next_cursor: null,
  })
  renderPage('/companies')
  const retired = await screen.findByLabelText('選取公司 退場公司')
  const inactive = screen.getByLabelText('選取公司 停用公司')
  expect(retired).toBeDisabled()
  expect(inactive).toBeEnabled()
  expect(
    screen.getByRole('link', { name: '退場公司（已刪除）' }),
  ).toBeVisible()
  expect(screen.getByText('已刪除')).toBeVisible()
  expect(screen.getByText('12345678')).toBeVisible()
  expect(screen.getByText('設備維護')).toBeVisible()
  expect(screen.getByRole('cell', { name: '2' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '1' })).toBeVisible()
  expect(screen.getByText('停用公司')).toBeVisible()
})

it('409 details.field /name focuses the company name field without echoing input', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        {
          error: {
            code: 'company.unique_conflict',
            details: { field: '/name', reason: 'conflict' },
          },
        },
        { status: 409 },
      ),
    ),
  )
  renderPage('/companies/new')
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'private-company-name' } })
  fireEvent.click(screen.getByRole('button', { name: '新增公司' }))
  expect(
    await screen.findByText('已刪除公司仍保留名稱與代碼，不能重複使用。'),
  ).toBeVisible()
  expect(input).toHaveValue('private-company-name')
  expect(screen.queryByText('private-company-name')).toBeNull()
})

it('dirty公司不可刪除；成功刪除經離頁守衛回清單且不留舊資料', async () => {
  const companyId = '12345678-1234-1234-1234-123456789abc'
  api.getCompany.mockResolvedValue({
    id: companyId,
    name: '待刪除公司',
    is_active: false,
    deleted_at: null,
  })
  api.listCompaniesPage.mockResolvedValue({ items: [], next_cursor: null })
  const fetchMock = vi.fn<typeof fetch>(async (_input, init) =>
    init?.method === 'DELETE'
      ? Response.json({
          id: companyId,
          deleted: true,
          permanently_retired: true,
          physically_deleted: false,
        })
      : Response.json({
          employee_count: 0,
          project_company_count: 0,
          report_project_count: 0,
          unfinished_assignments: 0,
          sole_project_manager: false,
          reference_count: 0,
        }),
  )
  vi.stubGlobal('fetch', fetchMock)
  render(
    <DataMemoryRouter initialEntries={[`/companies/${companyId}`]}>
      <CurrentUserProvider
        value={{
          user: currentUserFixture({ is_admin: true }),
          clear: vi.fn(),
        }}
      >
        <CompaniesPage />
      </CurrentUserProvider>
      <LocationOutput />
    </DataMemoryRouter>,
  )
  expect(await screen.findByText('待刪除公司')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '編輯公司資料' }))
  expect(screen.getByRole('button', { name: '刪除公司…' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '取消編輯公司資料' }))

  fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
  await screen.findByLabelText('刪除影響摘要')
  fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
    target: { value: '待刪除公司' },
  })
  fireEvent.click(screen.getByRole('button', { name: '永久刪除公司' }))

  await waitFor(() =>
    expect(screen.getByTestId('current-location')).toHaveTextContent(
      /^\/companies$/,
    ),
  )
  expect(screen.queryByText('待刪除公司')).toBeNull()
  expect(
    await screen.findByText('公司已永久退場，既有工程紀錄仍會保留。'),
  ).toBeVisible()
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining(`/companies/${companyId}`),
    expect.objectContaining({ method: 'DELETE' }),
  )
})

it('刪除結果回報實體移除時，清單提示依實際結果呈現', async () => {
  const companyId = '12345678-1234-1234-1234-123456789abc'
  api.getCompany.mockResolvedValue({
    id: companyId,
    name: '實體刪除公司',
    is_active: false,
    deleted_at: null,
  })
  api.listCompaniesPage.mockResolvedValue({ items: [], next_cursor: null })
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_input, init) =>
      init?.method === 'DELETE'
        ? Response.json({
            id: companyId,
            deleted: true,
            permanently_retired: false,
            physically_deleted: true,
          })
        : Response.json({
            employee_count: 0,
            project_company_count: 0,
            report_project_count: 0,
            unfinished_assignments: 0,
            sole_project_manager: false,
            reference_count: 0,
          }),
    ),
  )
  renderPage(`/companies/${companyId}`)
  await screen.findByText('實體刪除公司')
  fireEvent.click(await screen.findByRole('button', { name: '刪除公司…' }))
  await screen.findByLabelText('刪除影響摘要')
  fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
    target: { value: '實體刪除公司' },
  })
  fireEvent.click(screen.getByRole('button', { name: '永久刪除公司' }))
  expect(await screen.findByText('公司已實體刪除。')).toBeVisible()
  expect(screen.getByRole('heading', { name: '人員與公司' })).toBeVisible()
})
