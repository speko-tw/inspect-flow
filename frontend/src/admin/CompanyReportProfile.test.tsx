import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanyReportProfile } from './CompanyReportProfile'

const empty = {
  tax_id: null,
  report_name: null,
  report_name_en: null,
  address: null,
  phone: null,
  fax: null,
  email: null,
  website: null,
  has_logo: false,
}
afterEach(() => {
  vi.unstubAllGlobals()
})

it('儲存選填資料，保留管理名稱以外的獨立編輯入口', async () => {
  const user = userEvent.setup()
  const onDirty = vi.fn()
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      return Response.json({ ...empty, ...JSON.parse(String(init.body)) })
    }
    return Response.json(empty)
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={onDirty} />)
  await user.click(
    await screen.findByRole('button', {
      name: '修改報告用公司資料',
    }),
  )
  await user.type(
    screen.getByRole('textbox', {
      name: /報告用完整名稱/,
    }),
    '示範公司完整名稱',
  )
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(true))
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  expect(await screen.findByText('報告用公司資料已儲存。')).toBeVisible()
  expect(screen.getByText('示範公司完整名稱')).toBeVisible()
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(false))
})

it('422 定位欄位並保留草稿', async () => {
  const user = userEvent.setup()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH')
        return Response.json(
          {
            error: {
              code: 'request.validation_failed',
              fields: [{ path: '/report_name', code: 'field.too_long' }],
            },
          },
          { status: 422 },
        )
      return Response.json(empty)
    }),
  )
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', {
      name: '修改報告用公司資料',
    }),
  )
  const name = screen.getByRole('textbox', { name: /報告用完整名稱/ })
  await user.type(name, '示範草稿')
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  expect(await screen.findByText(/此欄位超過長度上限/)).toBeVisible()
  await waitFor(() => expect(name).toHaveFocus())
  expect(name).toHaveValue('示範草稿')
})

it('Logo 上傳失敗保留選檔，移除先確認', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT')
      return Response.json(
        {
          error: {
            code: 'request.validation_failed',
            fields: [{ path: '/logo', code: 'field.invalid' }],
          },
        },
        { status: 422 },
      )
    return Response.json({ ...empty, has_logo: init?.method !== 'DELETE' })
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  const input = await screen.findByLabelText(/選擇 Logo/)
  const file = new File(['invalid'], 'demo.png', { type: 'image/png' })
  await user.upload(input, file)
  await user.click(screen.getByRole('button', { name: '更換 Logo' }))
  expect(await screen.findByText(/Logo 須為/)).toBeVisible()
  expect((input as HTMLInputElement).files?.[0]).toBe(file)
  await user.click(screen.getByRole('button', { name: '移除 Logo' }))
  expect(
    fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE'),
  ).toBe(false)
  await user.click(screen.getByRole('button', { name: '確認移除 Logo' }))
  const logoRegion = screen.getByRole('region', { name: '公司 Logo' })
  expect(await within(logoRegion).findByText('Logo 已移除。')).toBeVisible()
  expect(screen.queryByRole('img', { name: '公司 Logo' })).toBeNull()
})

it('主動操作未知欄位保留草稿，不猜測錯誤欄位', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH')
      return Response.json(
        {
          error: {
            code: 'request.validation_failed',
            fields: [{ path: '/unknown', code: 'field.invalid' }],
          },
        },
        { status: 422 },
      )
    return Response.json(empty)
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', {
      name: '修改報告用公司資料',
    }),
  )
  const name = screen.getByRole('textbox', { name: /報告用完整名稱/ })
  await user.type(name, '示範草稿')
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  const form = screen.getByRole('form', { name: '修改報告用公司資料' })
  expect(await within(form).findByRole('alert')).toBeVisible()
  expect(name).toHaveValue('示範草稿')
  expect(name).not.toHaveAttribute('aria-invalid', 'true')
})
