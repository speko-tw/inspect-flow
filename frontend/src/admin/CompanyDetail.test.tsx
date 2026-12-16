import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanyDetail } from './CompanyDetail'
import { stubRoutes } from './companyTestFixtures'

const company = {
  id: 'demo',
  name: '示範廠商',
  is_active: true,
  deleted_at: null,
}
const emptyRoutes = {
  'GET /companies/demo/report-profile': Response.json({
    report_name: null,
    report_name_en: null,
    tax_id: null,
    address: null,
    phone: null,
    fax: null,
    email: null,
    website: null,
    has_logo: false,
  }),
  'GET /companies/demo/vendor-profile': Response.json({
    vendor_code: null,
    erp_vendor_code: null,
    remarks: null,
    work_scope: null,
  }),
  'GET /companies/demo/contacts': Response.json({ items: [] }),
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function mount(onEditingChange = vi.fn()) {
  return render(
    <MemoryRouter>
      <CompanyDetail
        company={company}
        onCompanyChange={vi.fn()}
        onDirty={vi.fn()}
        onEditingChange={onEditingChange}
      />
    </MemoryRouter>,
  )
}

it('尚缺廠商必填資料時提示補哪些，且不阻擋其他操作', async () => {
  stubRoutes({
    ...emptyRoutes,
    'GET /companies/demo/checks': Response.json({
      missing_for_vendor: ['/report_name', '/vendor_code', '/contacts'],
      tax_id_duplicates: [],
    }),
  })
  mount()
  expect(
    await screen.findByText(/還需要補齊：全名、廠商代碼、聯絡窗口/),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '修改基本資料' })).toBeEnabled()
})

it('都補齊時不顯示提示', async () => {
  stubRoutes({
    ...emptyRoutes,
    'GET /companies/demo/checks': Response.json({
      missing_for_vendor: [],
      tax_id_duplicates: [],
    }),
  })
  mount()
  await screen.findByRole('button', { name: '修改基本資料' })
  expect(screen.queryByText(/還需要補齊/)).toBeNull()
})

it('Logo 摘要收在公司資料內，修改後才顯示上傳欄位', async () => {
  const user = userEvent.setup()
  stubRoutes({
    ...emptyRoutes,
    'GET /companies/demo/checks': Response.json({
      missing_for_vendor: [],
      tax_id_duplicates: [],
    }),
  })
  mount()
  const basics = await screen.findByRole('region', { name: '基本資料' })
  expect(
    within(basics).getByRole('heading', { name: '公司 Logo' }),
  ).toBeVisible()
  expect(within(basics).queryByLabelText(/選擇 Logo/)).toBeNull()
  await user.click(within(basics).getByRole('button', { name: '修改 Logo' }))
  expect(await within(basics).findByLabelText(/選擇 Logo/)).toBeVisible()
})

it('同一時間只修改一個區塊：其他區塊的修改鈕鎖住並說明原因', async () => {
  const user = userEvent.setup()
  const onEditingChange = vi.fn()
  stubRoutes({
    ...emptyRoutes,
    'GET /companies/demo/contacts': Response.json({
      items: [
        {
          id: 'x',
          name: '示範窗口',
          title: null,
          phone: '0900-000-001',
          email: null,
          is_primary: true,
        },
      ],
    }),
    'GET /companies/demo/checks': Response.json({
      missing_for_vendor: [],
      tax_id_duplicates: [],
    }),
  })
  mount(onEditingChange)
  await user.click(await screen.findByRole('button', { name: '修改基本資料' }))
  await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith(true))
  const contactsButton = await screen.findByRole('button', {
    name: '修改聯絡窗口',
  })
  expect(contactsButton).toBeDisabled()
  expect(contactsButton).toHaveAccessibleDescription(
    /請先儲存或取消正在修改的區塊/,
  )
  await user.click(screen.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(contactsButton).toBeEnabled())
  expect(onEditingChange).toHaveBeenLastCalledWith(false)
})

it('其他區塊修改中，空狀態的入口不能繞過鎖定，草稿不會被丟掉', async () => {
  const user = userEvent.setup()
  stubRoutes({
    ...emptyRoutes,
    'GET /companies/demo/checks': Response.json({
      missing_for_vendor: [],
      tax_id_duplicates: [],
    }),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '修改基本資料' }))
  const form = screen.getByRole('form', { name: '修改基本資料' })
  await user.type(within(form).getByLabelText('備註'), '尚未儲存的草稿')
  // 聯絡窗口空狀態會說明新增條件；基本資料草稿仍保留。
  expect(await screen.findByText(/才能新增聯絡窗口/)).toBeVisible()
  expect(screen.queryByRole('button', { name: '新增聯絡窗口' })).toBeNull()
  expect(screen.queryByRole('form', { name: '修改聯絡窗口' })).toBeNull()
  expect(within(form).getByLabelText('備註')).toHaveValue('尚未儲存的草稿')
  // 取消後（捨棄草稿）入口恢復。
  await user.click(within(form).getByRole('button', { name: '取消' }))
  await user.click(screen.getByRole('button', { name: '捨棄變更' }))
  expect(
    await screen.findByRole('button', { name: '新增聯絡窗口' }),
  ).toBeVisible()
})
