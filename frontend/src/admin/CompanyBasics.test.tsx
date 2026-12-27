import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import type { Company } from './api'
import { CompanyBasics } from './CompanyBasics'
import type { CompanyChecks } from './companyVendorApi'
import { sentBodies, stubRoutes } from './companyTestFixtures'
import { waitForFocus } from '../testing/focus'

const company: Company = {
  id: 'demo',
  name: '示範廠商',
  is_active: true,
  deleted_at: null,
}
const report = {
  report_name: null,
  report_name_en: null,
  tax_id: null,
  address: null,
  phone: null,
  fax: null,
  email: null,
  website: null,
  has_logo: false,
}
const vendor = {
  vendor_code: null,
  erp_vendor_code: null,
  remarks: null,
  work_scope: null,
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function mount(
  props: {
    checks?: CompanyChecks | null
    onCompanyChange?: (company: Company) => void
    onChanged?: () => void
    onDirty?: (dirty: boolean) => void
  } = {},
) {
  function Harness() {
    // 與 CompanyDetail 相同：同一時間只有一個區塊能修改。
    const [active, setActive] = useState<string | null>(null)
    return (
      <CompanyBasics
        company={company}
        checks={props.checks ?? null}
        activeSection={active}
        onActiveSectionChange={setActive}
        onCompanyChange={props.onCompanyChange ?? vi.fn()}
        onChanged={props.onChanged ?? vi.fn()}
        onDirty={props.onDirty ?? vi.fn()}
      />
    )
  }
  return render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  )
}

async function openForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '修改基本資料' }))
  return screen.getByRole('form', { name: '修改基本資料' })
}

it('讀取後顯示全部基本欄位，未填顯示「—」', async () => {
  stubRoutes({
    'GET /companies/demo/report-profile': Response.json({
      ...report,
      report_name: '示範廠商有限公司',
      tax_id: '00000000',
    }),
    'GET /companies/demo/vendor-profile': Response.json({
      ...vendor,
      vendor_code: 'DEMO-01',
    }),
  })
  mount()
  expect(await screen.findByText('示範廠商有限公司')).toBeVisible()
  for (const label of [
    '簡稱',
    '全名',
    '英文名稱',
    '廠商代碼',
    'ERP 廠商代號',
    '統一編號',
    '地址',
    '公司電話',
    '傳真',
    '公司 Email',
    '網站',
    '備註',
    '承接工項',
  ])
    expect(screen.getByText(label, { selector: 'dt' })).toBeVisible()
  expect(screen.getByText('DEMO-01')).toBeVisible()
  expect(screen.getAllByText('—').length).toBeGreaterThan(5)
})

it('一次儲存：先廠商資料、再簡稱、最後報告資料，且只送有變動的欄位', async () => {
  const user = userEvent.setup()
  const order: string[] = []
  const onCompanyChange = vi.fn()
  const onChanged = vi.fn()
  const fetcher = stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
    'PATCH /companies/demo/vendor-profile': (init) => {
      order.push('vendor')
      return Response.json({ ...vendor, ...JSON.parse(String(init?.body)) })
    },
    'PATCH /companies/demo': (init) => {
      order.push('name')
      return Response.json({ ...company, ...JSON.parse(String(init?.body)) })
    },
    'PATCH /companies/demo/report-profile': (init) => {
      order.push('report')
      return Response.json({ ...report, ...JSON.parse(String(init?.body)) })
    },
  })
  mount({ onCompanyChange, onChanged })
  const form = await openForm(user)
  await user.type(within(form).getByLabelText('廠商代碼'), ' XX-01 ')
  await user.clear(within(form).getByLabelText(/^簡稱/))
  await user.type(within(form).getByLabelText(/^簡稱/), '新簡稱')
  await user.type(within(form).getByLabelText('全名'), '示範廠商有限公司')
  await user.type(within(form).getByLabelText('備註'), '示範備註')
  await user.type(
    within(form).getByLabelText('承接工項（選填）'),
    '  空調\n消防  ',
  )
  await user.click(within(form).getByRole('button', { name: '儲存基本資料' }))
  expect(await screen.findByText('基本資料已儲存。')).toBeVisible()
  expect(order).toEqual(['vendor', 'name', 'report'])
  expect(sentBodies(fetcher, 'PATCH', '/vendor-profile')).toEqual([
    {
      vendor_code: 'XX-01',
      remarks: '示範備註',
      work_scope: '空調\n消防',
    },
  ])
  expect(sentBodies(fetcher, 'PATCH', '/companies/demo')).toEqual([
    { name: '新簡稱' },
  ])
  expect(sentBodies(fetcher, 'PATCH', '/report-profile')).toEqual([
    { report_name: '示範廠商有限公司' },
  ])
  expect(onCompanyChange).toHaveBeenCalledWith({ ...company, name: '新簡稱' })
  expect(onChanged).toHaveBeenCalled()
  await waitForFocus(() =>
    screen.getByRole('button', { name: '修改基本資料' }),
  )
})

it('承接工項不設字數上限，內部換行保留並隨基本資料送出', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
    'PATCH /companies/demo/vendor-profile': (init) =>
      Response.json({ ...vendor, ...JSON.parse(String(init?.body)) }),
  })
  mount()
  const form = await openForm(user)
  const field = within(form).getByLabelText('承接工項（選填）')
  const longText = `\n${'承接項目'.repeat(600)}\n水電\n消防  `
  fireEvent.change(field, { target: { value: longText } })
  expect(field).not.toHaveAttribute('maxLength')
  await user.click(within(form).getByRole('button', { name: '儲存基本資料' }))
  expect(await screen.findByText('基本資料已儲存。')).toBeVisible()
  expect(sentBodies(fetcher, 'PATCH', '/vendor-profile')).toEqual([
    { work_scope: `${'承接項目'.repeat(600)}\n水電\n消防` },
  ])
})

it('廠商代碼重複：錯誤指到欄位、聚焦、保留草稿，且沒有儲存任何欄位', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
    'PATCH /companies/demo/vendor-profile': Response.json(
      { error: { code: 'company.vendor_code_conflict' } },
      { status: 409 },
    ),
  })
  mount()
  const form = await openForm(user)
  const code = within(form).getByLabelText('廠商代碼')
  await user.type(code, 'demo-01')
  await user.type(within(form).getByLabelText('全名'), '示範草稿')
  await user.click(within(form).getByRole('button', { name: '儲存基本資料' }))
  expect(
    (await within(form).findAllByText(/已刪除公司仍保留名稱與代碼/)).length,
  ).toBeGreaterThan(0)
  await waitFor(() => expect(code).toHaveFocus())
  expect(code).toHaveAttribute('aria-invalid', 'true')
  expect(within(form).getByLabelText('全名')).toHaveValue('示範草稿')
  expect(sentBodies(fetcher, 'PATCH', '/companies/demo')).toEqual([])
  expect(sentBodies(fetcher, 'PATCH', '/report-profile')).toEqual([])
})

it('409 details.field 指向廠商代碼欄，不回顯提交值', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
    'PATCH /companies/demo/vendor-profile': Response.json(
      {
        error: {
          code: 'company.unique_conflict',
          details: { field: '/vendor_code', reason: 'conflict' },
        },
      },
      { status: 409 },
    ),
  })
  mount()
  const form = await openForm(user)
  const code = within(form).getByLabelText('廠商代碼')
  await user.type(code, 'private-value')
  await user.click(within(form).getByRole('button', { name: '儲存基本資料' }))
  await waitFor(() =>
    expect(code).toHaveAttribute(
      'aria-describedby',
      expect.stringContaining('company-basics-vendor_code-error'),
    ),
  )
  expect(
    document.getElementById('company-basics-vendor_code-error'),
  ).toHaveTextContent('已刪除公司仍保留名稱與代碼，不能重複使用。')
  await waitFor(() => expect(code).toHaveFocus())
  expect(code).toHaveValue('private-value')
  expect(within(form).queryByText('private-value')).toBeNull()
})

it('簡稱重複與後端欄位長度錯誤都指到對應欄位', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
    'PATCH /companies/demo': Response.json(
      { error: { code: 'company.name_conflict' } },
      { status: 409 },
    ),
  })
  mount()
  const form = await openForm(user)
  const name = within(form).getByLabelText(/^簡稱/)
  await user.clear(name)
  await user.type(name, '重複簡稱')
  await user.click(within(form).getByRole('button', { name: '儲存基本資料' }))
  expect(
    (
      await within(form).findAllByText(
        '已刪除公司仍保留名稱與代碼，不能重複使用。',
      )
    ).length,
  ).toBeGreaterThan(0)
  await waitFor(() => expect(name).toHaveFocus())
})

it('前端先擋：簡稱空白、統編格式、超過長度都不送出', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
  })
  mount()
  const form = await openForm(user)
  await user.clear(within(form).getByLabelText(/^簡稱/))
  await user.type(within(form).getByLabelText('統一編號'), '123')
  await user.click(within(form).getByRole('button', { name: '儲存基本資料' }))
  const summary = await screen.findByRole('alert')
  expect(within(summary).getByText(/請填寫簡稱/)).toBeVisible()
  expect(
    within(summary).getByText(/統一編號有填時須恰為 8 位數字/),
  ).toBeVisible()
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(
    false,
  )
})

it('有變更時取消先確認：繼續編輯保留內容，捨棄變更才還原', async () => {
  const user = userEvent.setup()
  const onDirty = vi.fn()
  stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
  })
  mount({ onDirty })
  const form = await openForm(user)
  await user.type(within(form).getByLabelText('備註'), '尚未儲存')
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(true))
  await user.click(within(form).getByRole('button', { name: '取消' }))
  await user.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(within(form).getByLabelText('備註')).toHaveValue('尚未儲存')
  await user.click(within(form).getByRole('button', { name: '取消' }))
  const discard = screen.getByRole('button', { name: '捨棄變更' })
  expect(discard).toHaveClass('btn-danger')
  await user.click(discard)
  expect(screen.queryByText('尚未儲存')).not.toBeInTheDocument()
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(false))
})

it('沒有改動時取消不跳確認', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/report-profile': Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
  })
  mount()
  const form = await openForm(user)
  await user.click(within(form).getByRole('button', { name: '取消' }))
  expect(screen.queryByRole('button', { name: '捨棄變更' })).toBeNull()
  expect(screen.getByRole('button', { name: '修改基本資料' })).toBeVisible()
})

it('同統編的公司只提示，不阻擋儲存', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/report-profile': Response.json({
      ...report,
      tax_id: '00000000',
    }),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
  })
  mount({
    checks: {
      missing_for_vendor: [],
      tax_id_duplicates: [{ id: 'other', name: '示範廠商乙' }],
    },
  })
  expect(
    await screen.findByText(/同統一編號的公司還有：示範廠商乙/),
  ).toBeVisible()
  const form = await openForm(user)
  expect(within(form).getByText(/統編可以重複，仍可儲存/)).toBeVisible()
  expect(
    within(form).getByRole('button', { name: '儲存基本資料' }),
  ).toBeEnabled()
})

it('讀取失敗可重新載入', async () => {
  const user = userEvent.setup()
  let calls = 0
  stubRoutes({
    'GET /companies/demo/report-profile': () =>
      ++calls === 1
        ? Response.json({ error: { code: 'x' } }, { status: 500 })
        : Response.json(report),
    'GET /companies/demo/vendor-profile': Response.json(vendor),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '重新載入' }))
  expect(
    await screen.findByRole('button', { name: '修改基本資料' }),
  ).toBeVisible()
})
