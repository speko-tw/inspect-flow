import { act, render, screen, waitFor, within } from '@testing-library/react'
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

it('Logo multipart 成功後更新預覽且保留正在編輯的文字', async () => {
  const user = userEvent.setup()
  let resolveText: ((response: Response) => void) | undefined
  let resolveLogo: ((response: Response) => void) | undefined
  const fetcher = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      return new Promise<Response>((resolve) => {
        resolveText = resolve
      })
    }
    if (init?.method === 'PUT') {
      expect(init.body).toBeInstanceOf(FormData)
      expect(init.headers).not.toHaveProperty('Content-Type')
      return new Promise<Response>((resolve) => {
        resolveLogo = resolve
      })
    }
    return Promise.resolve(Response.json(empty))
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  const name = screen.getByRole('textbox', { name: /報告用完整名稱/ })
  await user.type(name, '新公司名稱')
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  const input = screen.getByLabelText(/選擇 Logo/)
  await user.upload(
    input,
    new File(['png'], 'logo.png', { type: 'image/png' }),
  )
  await user.click(screen.getByRole('button', { name: '上傳 Logo' }))

  resolveText?.(Response.json({ ...empty, report_name: '新公司名稱' }))
  await screen.findByText('新公司名稱')
  resolveLogo?.(Response.json({ ...empty, has_logo: true }))
  expect(
    await screen.findByRole('img', { name: '公司 Logo' }),
  ).toHaveAttribute('src', expect.stringContaining('v=1'))
  expect(screen.getByText('新公司名稱')).toBeVisible()
})

it('文字儲存回應較晚時仍保留先完成的 Logo 更新', async () => {
  const user = userEvent.setup()
  let resolveText: ((response: Response) => void) | undefined
  let resolveLogo: ((response: Response) => void) | undefined
  const fetcher = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      return new Promise<Response>((resolve) => {
        resolveText = resolve
      })
    }
    if (init?.method === 'PUT') {
      expect(init.body).toBeInstanceOf(FormData)
      return new Promise<Response>((resolve) => {
        resolveLogo = resolve
      })
    }
    return Promise.resolve(Response.json(empty))
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  await user.type(
    screen.getByRole('textbox', { name: /報告用完整名稱/ }),
    '稍後回應的文字',
  )
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  const input = screen.getByLabelText(/選擇 Logo/)
  await user.upload(
    input,
    new File(['png'], 'logo.png', { type: 'image/png' }),
  )
  await user.click(screen.getByRole('button', { name: '上傳 Logo' }))

  resolveLogo?.(Response.json({ ...empty, has_logo: true }))
  expect(await screen.findByRole('img', { name: '公司 Logo' })).toBeVisible()
  resolveText?.(Response.json({ ...empty, report_name: '稍後回應的文字' }))
  expect(await screen.findByText('稍後回應的文字')).toBeVisible()
  expect(screen.getByRole('img', { name: '公司 Logo' })).toBeVisible()
})

it('首次讀取失敗可重試並恢復報告資料與 Logo 操作', async () => {
  const user = userEvent.setup()
  let attempts = 0
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      expect(init.body).toBeInstanceOf(FormData)
      return Response.json({ ...empty, has_logo: true })
    }
    attempts += 1
    return attempts === 1
      ? Response.json({ error: { code: 'server.error' } }, { status: 500 })
      : Response.json(empty)
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: '重試載入公司報告資料' }),
  )
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  await user.type(
    screen.getByRole('textbox', { name: /報告用完整名稱/ }),
    '恢復操作',
  )
  await user.click(screen.getByRole('button', { name: '取消修改' }))
  const input = screen.getByLabelText(/選擇 Logo/)
  await user.upload(
    input,
    new File(['png'], 'logo.png', { type: 'image/png' }),
  )
  await user.click(screen.getByRole('button', { name: '上傳 Logo' }))
  expect(await screen.findByRole('img', { name: '公司 Logo' })).toBeVisible()
})

it('統一編號格式即時提示且無效時不送出', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return Response.json(empty)
    return Response.json(empty)
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  const taxId = screen.getByRole('textbox', { name: /統一編號（8 位數字）/ })
  await user.type(taxId, '123')
  expect(screen.getByText('統一編號須為 8 位數字。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(
    false,
  )
})

it('null 與空字串視為相同，文字 PATCH 僅送變更欄位', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH')
      return Response.json({ ...empty, report_name: '只改此欄' })
    return Response.json(empty)
  })
  vi.stubGlobal('fetch', fetcher)
  const onDirty = vi.fn()
  render(<CompanyReportProfile companyId="demo" onDirty={onDirty} />)
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  const email = screen.getByRole('textbox', { name: /Email/ })
  await user.type(email, 'x@y.test')
  await user.clear(email)
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(false))
  await user.type(
    screen.getByRole('textbox', { name: /報告用完整名稱/ }),
    '只改此欄',
  )
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  const patch = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
    report_name: '只改此欄',
  })
})

it('離開未儲存文字前確認，捨棄時不送 PATCH', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(empty))
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyReportProfile companyId="demo" onDirty={vi.fn()} />)
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  await user.type(
    screen.getByRole('textbox', { name: /報告用完整名稱/ }),
    '尚未儲存',
  )
  await user.click(screen.getByRole('button', { name: '取消修改' }))
  expect(
    await screen.findByText('尚未儲存的報告用公司資料會消失。'),
  ).toBeVisible()
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(
    false,
  )
  await user.click(screen.getByRole('button', { name: '捨棄變更' }))
  expect(screen.queryByText('尚未儲存')).toBeNull()
})

it('切換公司時忽略前一家公司的延遲讀取回應', async () => {
  let resolveOld: ((response: Response) => void) | undefined
  const fetcher = vi.fn((url: string) => {
    if (url.includes('/old/')) {
      return new Promise<Response>((resolve) => {
        resolveOld = resolve
      })
    }
    return Promise.resolve(
      Response.json({ ...empty, report_name: '新公司資料' }),
    )
  })
  vi.stubGlobal('fetch', fetcher)
  const { rerender } = render(
    <CompanyReportProfile companyId="old" onDirty={vi.fn()} />,
  )
  rerender(<CompanyReportProfile companyId="new" onDirty={vi.fn()} />)
  expect(await screen.findByText('新公司資料')).toBeVisible()
  resolveOld?.(Response.json({ ...empty, report_name: '舊公司資料' }))
  await waitFor(() => expect(screen.getByText('新公司資料')).toBeVisible())
  expect(screen.queryByText('舊公司資料')).toBeNull()
})

it('切換公司後舊文字與 Logo 回應不會改動新公司的資料', async () => {
  const user = userEvent.setup()
  let resolveText: ((response: Response) => void) | undefined
  let resolveLogo: ((response: Response) => void) | undefined
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      return new Promise<Response>((resolve) => {
        resolveText = resolve
      })
    }
    if (init?.method === 'PUT') {
      return new Promise<Response>((resolve) => {
        resolveLogo = resolve
      })
    }
    return Promise.resolve(
      Response.json({
        ...empty,
        report_name: url.includes('/new/') ? '新公司資料' : '舊公司資料',
      }),
    )
  })
  vi.stubGlobal('fetch', fetcher)
  const props = { onDirty: vi.fn() }
  const { rerender } = render(
    <CompanyReportProfile companyId="old" {...props} />,
  )
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  await user.type(
    screen.getByRole('textbox', { name: /報告用完整名稱/ }),
    '編輯',
  )
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  await user.upload(
    screen.getByLabelText(/選擇 Logo/),
    new File(['png'], 'logo.png', { type: 'image/png' }),
  )
  await user.click(screen.getByRole('button', { name: '上傳 Logo' }))
  expect(resolveText).toBeTypeOf('function')
  expect(resolveLogo).toBeTypeOf('function')

  rerender(<CompanyReportProfile companyId="new" {...props} />)
  expect(await screen.findByText('新公司資料')).toBeVisible()
  await act(async () => {
    resolveLogo?.(Response.json({ ...empty, has_logo: true }))
    resolveText?.(Response.json({ ...empty, report_name: '舊公司回應' }))
  })
  expect(screen.getByText('新公司資料')).toBeVisible()
  expect(screen.queryByText('舊公司回應')).toBeNull()
  expect(screen.queryByRole('img', { name: '公司 Logo' })).toBeNull()
})

it('操作後切換公司，載入失敗仍顯示重試並可恢復', async () => {
  const user = userEvent.setup()
  let newCompanyAttempts = 0
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH')
      return Response.json({ ...empty, report_name: '已儲存' })
    if (url.includes('/new/')) {
      newCompanyAttempts += 1
      return newCompanyAttempts === 1
        ? Response.json({ error: { code: 'server.error' } }, { status: 500 })
        : Response.json({ ...empty, report_name: '載入成功' })
    }
    return Response.json(empty)
  })
  vi.stubGlobal('fetch', fetcher)
  const props = { onDirty: vi.fn() }
  const { rerender } = render(
    <CompanyReportProfile companyId="old" {...props} />,
  )
  await user.click(
    await screen.findByRole('button', { name: '修改報告用公司資料' }),
  )
  await user.type(
    screen.getByRole('textbox', { name: /報告用完整名稱/ }),
    '儲存',
  )
  await user.click(screen.getByRole('button', { name: '儲存報告用公司資料' }))
  rerender(<CompanyReportProfile companyId="new" {...props} />)
  await screen.findByRole('alert')
  await user.click(
    await screen.findByRole('button', { name: '重試載入公司報告資料' }),
  )
  expect(await screen.findByText('載入成功')).toBeVisible()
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
