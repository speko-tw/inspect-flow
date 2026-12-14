import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import WorkCategoriesPage from './WorkCategoriesPage'
import { sentBodies, stubRoutes } from './companyTestFixtures'

const admin = { id: 'admin', is_admin: true } as CurrentUser
const electric = {
  id: 'cat-1',
  name: '水電',
  code: 'EL',
  name_en: 'Electrical',
  sort_order: 2,
}
const hvac = {
  id: 'cat-2',
  name: '空調',
  code: 'HV',
  name_en: null,
  sort_order: null,
}
const list = (items: object[]) => Response.json({ items, next_cursor: null })

afterEach(() => {
  vi.unstubAllGlobals()
})

function mount(user: CurrentUser = admin) {
  return render(
    <CurrentUserProvider value={{ user, clear: vi.fn() }}>
      <DataMemoryRouter initialEntries={['/work-categories']}>
        <WorkCategoriesPage />
      </DataMemoryRouter>
    </CurrentUserProvider>,
  )
}

it('非 Admin 看到無權限頁，不讀取資料', () => {
  const fetcher = stubRoutes({})
  mount({ id: 'u', is_admin: false } as CurrentUser)
  expect(screen.getByRole('heading', { name: '無權限' })).toBeVisible()
  expect(fetcher).not.toHaveBeenCalled()
})

it('沒有資料時顯示空狀態，主要動作只有一個', async () => {
  const user = userEvent.setup()
  stubRoutes({ 'GET /work-categories': list([]) })
  mount()
  expect(await screen.findByText('還沒有工項類別')).toBeVisible()
  expect(screen.getAllByRole('button', { name: '新增工項類別' })).toHaveLength(
    1,
  )
  await user.click(screen.getByRole('button', { name: '新增工項類別' }))
  expect(screen.getByRole('form', { name: '新增工項類別' })).toBeVisible()
})

it('清單依排序（空值最後）與代碼列出，欄位有欄名', async () => {
  stubRoutes({ 'GET /work-categories': list([hvac, electric]) })
  mount()
  const table = await screen.findByRole('table', { name: '工項類別' })
  const rows = within(table).getAllByRole('row').slice(1)
  expect(
    rows.map((row) => within(row).getAllByRole('cell')[1].textContent),
  ).toEqual(['EL', 'HV'])
  expect(within(table).getByText('Electrical')).toBeVisible()
})

it('新增：前端先擋不合法代碼，成功後出現在清單', async () => {
  const user = userEvent.setup()
  let created = false
  const fetcher = stubRoutes({
    'GET /work-categories': () => list(created ? [electric] : [hvac]),
    'POST /work-categories': (init) => {
      created = true
      return Response.json(
        { ...electric, ...JSON.parse(String(init?.body)) },
        { status: 201 },
      )
    },
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增工項類別' }))
  const form = screen.getByRole('form', { name: '新增工項類別' })
  await user.type(within(form).getByLabelText(/^名稱/), '水電')
  await user.type(within(form).getByLabelText(/^代碼/), 'E-L')
  await user.click(within(form).getByRole('button', { name: '新增工項類別' }))
  expect(
    (await within(form).findAllByText('代碼只能使用英文字母或數字。')).length,
  ).toBeGreaterThan(0)
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false,
  )
  const code = within(form).getByLabelText(/^代碼/)
  await user.clear(code)
  await user.type(code, 'EL')
  await user.type(within(form).getByLabelText('排序'), '2')
  await user.click(within(form).getByRole('button', { name: '新增工項類別' }))
  expect(await screen.findByText('已新增工項類別「水電」。')).toBeVisible()
  expect(sentBodies(fetcher, 'POST', '/work-categories')).toEqual([
    { name: '水電', code: 'EL', name_en: null, sort_order: 2 },
  ])
})

it('名稱或代碼重複時錯誤指到欄位並聚焦', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /work-categories': list([hvac]),
    'POST /work-categories': Response.json(
      { error: { code: 'work_category.code_conflict' } },
      { status: 409 },
    ),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增工項類別' }))
  const form = screen.getByRole('form', { name: '新增工項類別' })
  await user.type(within(form).getByLabelText(/^名稱/), '電力')
  const code = within(form).getByLabelText(/^代碼/)
  await user.type(code, 'hv')
  await user.click(within(form).getByRole('button', { name: '新增工項類別' }))
  expect(
    (await within(form).findAllByText('這個代碼已被其他工項類別使用。'))
      .length,
  ).toBeGreaterThan(0)
  await waitFor(() => expect(code).toHaveFocus())
})

it('修改：只送整份欄位，取消有變更先確認', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /work-categories': list([electric]),
    'PATCH /work-categories/cat-1': (init) =>
      Response.json({ ...electric, ...JSON.parse(String(init?.body)) }),
  })
  mount()
  await user.click(
    await screen.findByRole('button', { name: '修改工項類別 水電' }),
  )
  const form = screen.getByRole('form', { name: '修改工項類別' })
  const name = within(form).getByLabelText(/^名稱/)
  await user.clear(name)
  await user.type(name, '機電')
  await user.click(within(form).getByRole('button', { name: '取消' }))
  await user.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(name).toHaveValue('機電')
  await user.click(within(form).getByRole('button', { name: '儲存工項類別' }))
  expect(await screen.findByText('已儲存工項類別「機電」。')).toBeVisible()
  expect(sentBodies(fetcher, 'PATCH', '/cat-1')).toEqual([
    { name: '機電', code: 'EL', name_en: 'Electrical', sort_order: 2 },
  ])
})

it('刪除先確認；仍被公司使用時顯示原因並保留確認框', async () => {
  const user = userEvent.setup()
  let removed = false
  const fetcher = stubRoutes({
    'GET /work-categories': () => list(removed ? [] : [electric]),
    'DELETE /work-categories/cat-1': () =>
      removed
        ? new Response(null, { status: 204 })
        : Response.json(
            { error: { code: 'work_category.in_use' } },
            { status: 409 },
          ),
  })
  mount()
  await user.click(
    await screen.findByRole('button', { name: '刪除工項類別 水電' }),
  )
  expect(
    fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE'),
  ).toBe(false)
  await user.click(screen.getByRole('button', { name: '確認刪除工項類別' }))
  expect(await screen.findByText(/還有公司使用這個工項類別/)).toBeVisible()
  removed = true
  await user.click(screen.getByRole('button', { name: '確認刪除工項類別' }))
  expect(await screen.findByText('已刪除工項類別「水電」。')).toBeVisible()
})

it('有未儲存變更時切換編輯對象先確認：繼續編輯保留草稿，捨棄變更才切換', async () => {
  const user = userEvent.setup()
  stubRoutes({ 'GET /work-categories': list([electric, hvac]) })
  mount()
  await user.click(
    await screen.findByRole('button', { name: '修改工項類別 水電' }),
  )
  const form = screen.getByRole('form', { name: '修改工項類別' })
  const name = within(form).getByLabelText(/^名稱/)
  await user.clear(name)
  await user.type(name, '機電草稿')
  // 切到另一列：先確認，原草稿仍在。
  await user.click(screen.getByRole('button', { name: '修改工項類別 空調' }))
  expect(screen.getByText('捨棄工項類別的變更？')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(within(form).getByLabelText(/^名稱/)).toHaveValue('機電草稿')
  // 確認捨棄後才切到空調。
  await user.click(screen.getByRole('button', { name: '修改工項類別 空調' }))
  await user.click(screen.getByRole('button', { name: '捨棄變更' }))
  await waitFor(() =>
    expect(
      within(
        screen.getByRole('form', { name: '修改工項類別' }),
      ).getByLabelText(/^名稱/),
    ).toHaveValue('空調'),
  )
})

it('新增表單有內容時切到既有列修改，同樣先確認；沒改動則直接切換', async () => {
  const user = userEvent.setup()
  stubRoutes({ 'GET /work-categories': list([electric]) })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增工項類別' }))
  expect(screen.getByRole('form', { name: '新增工項類別' })).toBeVisible()
  // 沒有任何輸入時直接切換，不跳確認。
  await user.click(screen.getByRole('button', { name: '修改工項類別 水電' }))
  expect(screen.queryByText('捨棄工項類別的變更？')).toBeNull()
  let form = screen.getByRole('form', { name: '修改工項類別' })
  await user.click(within(form).getByRole('button', { name: '取消' }))
  await user.click(screen.getByRole('button', { name: '新增工項類別' }))
  form = screen.getByRole('form', { name: '新增工項類別' })
  await user.type(within(form).getByLabelText(/^名稱/), '尚未儲存')
  await user.click(screen.getByRole('button', { name: '修改工項類別 水電' }))
  expect(screen.getByText('捨棄工項類別的變更？')).toBeVisible()
  expect(
    screen.getByRole('form', { name: '新增工項類別' }),
  ).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '捨棄變更' }))
  expect(
    await screen.findByRole('form', { name: '修改工項類別' }),
  ).toBeVisible()
})
