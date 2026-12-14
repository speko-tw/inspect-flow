import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanyWorkCategories } from './CompanyWorkCategories'
import { sentBodies, stubRoutes } from './companyTestFixtures'

const electric = {
  id: 'cat-1',
  name: '水電',
  code: 'EL',
  name_en: null,
  sort_order: 1,
}
const hvac = {
  id: 'cat-2',
  name: '空調',
  code: 'HV',
  name_en: null,
  sort_order: 2,
}
const list = (items: object[]) => Response.json({ items, next_cursor: null })

afterEach(() => {
  vi.unstubAllGlobals()
})

function mount() {
  function Harness() {
    const [active, setActive] = useState<string | null>(null)
    return (
      <MemoryRouter>
        <CompanyWorkCategories
          companyId="demo"
          activeSection={active}
          onActiveSectionChange={setActive}
          onChanged={vi.fn()}
          onDirty={vi.fn()}
        />
      </MemoryRouter>
    )
  }
  return render(<Harness />)
}

it('顯示已選的工項類別，可複選後儲存', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/work-categories': Response.json({
      items: [electric],
    }),
    'GET /work-categories': list([electric, hvac]),
    'PUT /companies/demo/work-categories': Response.json({
      items: [electric, hvac],
    }),
  })
  mount()
  const tags = await screen.findByRole('list', { name: '工項類別' })
  expect(within(tags).getByText('水電（EL）')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '修改工項類別' }))
  const form = screen.getByRole('form', { name: '修改工項類別' })
  expect(
    within(form).getByRole('checkbox', { name: '水電（EL）' }),
  ).toBeChecked()
  await user.click(within(form).getByRole('checkbox', { name: '空調（HV）' }))
  await user.click(within(form).getByRole('button', { name: '儲存工項類別' }))
  expect(await screen.findByText('工項類別已儲存。')).toBeVisible()
  expect(sentBodies(fetcher, 'PUT', '/work-categories')).toEqual([
    { work_category_ids: ['cat-1', 'cat-2'] },
  ])
  expect(screen.getByRole('button', { name: '修改工項類別' })).toHaveFocus()
})

it('公司還沒選時顯示空狀態並可直接選擇', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/work-categories': Response.json({ items: [] }),
    'GET /work-categories': list([electric]),
  })
  mount()
  expect(await screen.findByText('還沒有這家公司的工項類別')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '選擇工項類別' }))
  expect(screen.getByRole('form', { name: '修改工項類別' })).toBeVisible()
})

it('尚未建立任何工項類別時引導到管理頁，不顯示修改鈕', async () => {
  stubRoutes({
    'GET /companies/demo/work-categories': Response.json({ items: [] }),
    'GET /work-categories': list([]),
  })
  mount()
  expect(await screen.findByText('還沒有工項類別')).toBeVisible()
  expect(screen.getByRole('link', { name: '工項類別管理' })).toHaveAttribute(
    'href',
    '/work-categories',
  )
  expect(screen.queryByRole('button', { name: '選擇工項類別' })).toBeNull()
})

it('儲存失敗在區塊內顯示錯誤並保留選擇', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/work-categories': Response.json({ items: [] }),
    'GET /work-categories': list([electric]),
    'PUT /companies/demo/work-categories': Response.json(
      { error: { code: 'x' } },
      { status: 500 },
    ),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '選擇工項類別' }))
  const form = screen.getByRole('form', { name: '修改工項類別' })
  await user.click(within(form).getByRole('checkbox', { name: '水電（EL）' }))
  await user.click(within(form).getByRole('button', { name: '儲存工項類別' }))
  expect(
    (await within(form).findAllByText(/伺服器暫時無法處理/)).length,
  ).toBeGreaterThan(0)
  expect(
    within(form).getByRole('checkbox', { name: '水電（EL）' }),
  ).toBeChecked()
})
