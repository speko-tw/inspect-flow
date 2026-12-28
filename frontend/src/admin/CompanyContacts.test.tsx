import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanyContacts } from './CompanyContacts'
import { sentBodies, stubRoutes } from './companyTestFixtures'

// 手機一律用明顯的假值，避免公開 repo 出現類似真實號碼的字串。
const contact = (n: number, extra = {}) => ({
  id: `c${n}`,
  name: `示範窗口${n}`,
  title: null,
  phone: `0900-000-00${n}`,
  email: null,
  is_primary: n === 1,
  ...extra,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function mount(onDirty: (dirty: boolean) => void = vi.fn()) {
  function Harness() {
    const [active, setActive] = useState<string | null>(null)
    return (
      <CompanyContacts
        companyId="demo"
        activeSection={active}
        onActiveSectionChange={setActive}
        onChanged={vi.fn()}
        onDirty={onDirty}
      />
    )
  }
  return render(<Harness />)
}

it('沒有窗口時顯示空狀態，點「新增聯絡窗口」預設出現 3 列', async () => {
  const user = userEvent.setup()
  stubRoutes({ 'GET /companies/demo/contacts': Response.json({ items: [] }) })
  mount()
  expect(await screen.findByText('還沒有聯絡窗口')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '新增聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  expect(
    within(form).getAllByRole('group', { name: /^窗口 \d$/ }),
  ).toHaveLength(3)
  expect(within(form).getAllByLabelText(/^姓名/)).toHaveLength(3)
})

it('只填一位：空白列不儲存，自動成為主要窗口', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/contacts': Response.json({ items: [] }),
    'PUT /companies/demo/contacts': (init) => {
      const items = JSON.parse(String(init?.body)).items
      return Response.json({
        items: items.map((item: object, i: number) => ({
          id: `n${i}`,
          title: null,
          email: null,
          ...item,
        })),
      })
    },
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  const [name] = within(form).getAllByLabelText(/^姓名/)
  const [phone] = within(form).getAllByLabelText(/^手機/)
  await user.type(name, ' 示範窗口一 ')
  await user.type(phone, '0900-000-001')
  await user.click(within(form).getByRole('button', { name: '儲存聯絡窗口' }))
  expect(await screen.findByText('聯絡窗口已儲存。')).toBeVisible()
  expect(sentBodies(fetcher, 'PUT', '/contacts')).toEqual([
    {
      items: [
        {
          name: '示範窗口一',
          title: null,
          phone: '0900-000-001',
          email: null,
          is_primary: true,
        },
      ],
    },
  ])
  const table = screen.getByRole('table', { name: '聯絡窗口' })
  expect(within(table).getByText('主要窗口')).toBeVisible()
})

it('可新增第 4 列、改主要窗口；既有窗口帶 id 送出', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/contacts': Response.json({
      items: [contact(1), contact(2)],
    }),
    'PUT /companies/demo/contacts': (init) =>
      Response.json({
        items: JSON.parse(String(init?.body)).items.map(
          (item: object, i: number) => ({ id: `n${i}`, ...item }),
        ),
      }),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '修改聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  // 既有 2 位補到預設 3 列，再手動新增第 4 列。
  await user.click(within(form).getByRole('button', { name: '新增一位窗口' }))
  expect(
    within(form).getAllByRole('group', { name: /^窗口 \d$/ }),
  ).toHaveLength(4)
  const radios = within(form).getAllByRole('radio', { name: '設為主要窗口' })
  expect(radios[0]).toBeChecked()
  expect(radios[2]).toBeDisabled()
  await user.click(radios[1])
  await user.click(within(form).getByRole('button', { name: '儲存聯絡窗口' }))
  await screen.findByText('聯絡窗口已儲存。')
  const [body] = sentBodies(fetcher, 'PUT', '/contacts') as Array<{
    items: Array<{ id?: string; is_primary: boolean }>
  }>
  expect(body.items.map((item) => [item.id, item.is_primary])).toEqual([
    ['c1', false],
    ['c2', true],
  ])
})

it('缺姓名或手機時錯誤指到該列欄位並聚焦，不送出', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/contacts': Response.json({ items: [] }),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  const names = within(form).getAllByLabelText(/^姓名/)
  const phones = within(form).getAllByLabelText(/^手機/)
  await user.type(names[0], '示範窗口一')
  await user.type(phones[1], '0900-000-002')
  await user.click(within(form).getByRole('button', { name: '儲存聯絡窗口' }))
  expect(
    (await within(form).findAllByText('請填寫手機。')).length,
  ).toBeGreaterThan(0)
  expect(within(form).getAllByText('請填寫姓名。').length).toBeGreaterThan(0)
  await waitFor(() => expect(phones[0]).toHaveFocus())
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(
    false,
  )
})

it('後端回報某一列欄位錯誤時，指到該列並保留草稿', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/contacts': Response.json({ items: [] }),
    'PUT /companies/demo/contacts': Response.json(
      {
        error: {
          code: 'request.validation_failed',
          fields: [{ path: '/contacts/1/phone', code: 'field.too_long' }],
        },
      },
      { status: 422 },
    ),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  const names = within(form).getAllByLabelText(/^姓名/)
  const phones = within(form).getAllByLabelText(/^手機/)
  await user.type(names[0], '甲')
  await user.type(phones[0], '0900-000-001')
  await user.type(names[1], '乙')
  await user.type(phones[1], '0900-000-002')
  await user.click(within(form).getByRole('button', { name: '儲存聯絡窗口' }))
  expect(
    (await within(form).findAllByText('最多 32 個字元。')).length,
  ).toBeGreaterThan(0)
  await waitFor(() => expect(phones[1]).toHaveFocus())
  expect(names[1]).toHaveValue('乙')
})

it('後端要求主要窗口時，錯誤聚焦到主要窗口群組', async () => {
  const user = userEvent.setup()
  stubRoutes({
    'GET /companies/demo/contacts': Response.json({ items: [] }),
    'PUT /companies/demo/contacts': Response.json(
      {
        error: {
          code: 'request.validation_failed',
          fields: [{ path: '/contacts', code: 'field.invalid' }],
        },
      },
      { status: 422 },
    ),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '新增聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  await user.type(within(form).getAllByLabelText(/^姓名/)[0], '甲')
  await user.type(within(form).getAllByLabelText(/^手機/)[0], '0900-000-001')
  await user.click(within(form).getByRole('button', { name: '儲存聯絡窗口' }))

  expect(
    (await within(form).findAllByText('請選出一位主要窗口。')).length,
  ).toBeGreaterThan(0)
  await waitFor(() =>
    expect(
      within(form).getByRole('radiogroup', { name: '主要窗口' }),
    ).toHaveFocus(),
  )
})

it('移除主要窗口後由下一位有資料的窗口接任', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/contacts': Response.json({
      items: [contact(1), contact(2)],
    }),
    'PUT /companies/demo/contacts': (init) =>
      Response.json({
        items: JSON.parse(String(init?.body)).items.map(
          (item: object, i: number) => ({ id: `n${i}`, ...item }),
        ),
      }),
  })
  mount()
  await user.click(await screen.findByRole('button', { name: '修改聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  await user.click(within(form).getByRole('button', { name: '移除窗口 1' }))
  await user.click(within(form).getByRole('button', { name: '儲存聯絡窗口' }))
  await screen.findByText('聯絡窗口已儲存。')
  const [body] = sentBodies(fetcher, 'PUT', '/contacts') as Array<{
    items: Array<{ name: string; is_primary: boolean }>
  }>
  expect(body.items).toEqual([
    expect.objectContaining({ name: '示範窗口2', is_primary: true }),
  ])
})

it('取消有變更的修改先確認，沒改動則直接離開', async () => {
  const user = userEvent.setup()
  const onDirty = vi.fn()
  stubRoutes({
    'GET /companies/demo/contacts': Response.json({ items: [contact(1)] }),
  })
  mount(onDirty)
  await user.click(await screen.findByRole('button', { name: '修改聯絡窗口' }))
  const form = screen.getByRole('form', { name: '修改聯絡窗口' })
  await user.click(within(form).getByRole('button', { name: '取消' }))
  expect(screen.queryByRole('button', { name: '捨棄變更' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '修改聯絡窗口' }))
  const edited = screen.getByRole('form', { name: '修改聯絡窗口' })
  await user.type(within(edited).getAllByLabelText(/^職稱/)[0], '經理')
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(true))
  await user.click(within(edited).getByRole('button', { name: '取消' }))
  await user.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(within(edited).getAllByLabelText(/^職稱/)[0]).toHaveValue('經理')
  await user.click(within(edited).getByRole('button', { name: '取消' }))
  const discard = screen.getByRole('button', { name: '捨棄變更' })
  expect(discard).toHaveClass('btn-danger')
  await user.click(discard)
  expect(screen.queryByRole('form', { name: '修改聯絡窗口' })).toBeNull()
})
