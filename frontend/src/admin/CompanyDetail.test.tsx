import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanyDetail } from './CompanyDetail'
import { stubRoutes } from './companyTestFixtures'

const company = { id: 'demo', name: '示範廠商', is_active: true }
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
  }),
  'GET /companies/demo/contacts': Response.json({ items: [] }),
  'GET /companies/demo/work-categories': Response.json({ items: [] }),
  'GET /work-categories': Response.json({
    items: [
      { id: 'c1', name: '水電', code: 'EL', name_en: null, sort_order: null },
    ],
    next_cursor: null,
  }),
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
      missing_for_vendor: [
        '/report_name',
        '/vendor_code',
        '/work_category_ids',
        '/contacts',
      ],
      tax_id_duplicates: [],
    }),
  })
  mount()
  expect(
    await screen.findByText(/還需要補齊：全名、廠商代碼、工項類別、聯絡窗口/),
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
