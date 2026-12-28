import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanyLogo } from './CompanyLogo'
import { stubRoutes } from './companyTestFixtures'
import { WRITE_TIMEOUT_MS } from './api'

const profile = (hasLogo: boolean) =>
  Response.json({
    report_name: null,
    report_name_en: null,
    tax_id: null,
    address: null,
    phone: null,
    fax: null,
    email: null,
    website: null,
    has_logo: hasLogo,
  })

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('上傳失敗保留選檔並說明限制，移除先確認', async () => {
  const user = userEvent.setup()
  const fetcher = stubRoutes({
    'GET /companies/demo/report-profile': profile(true),
    'PUT /companies/demo/logo': Response.json(
      {
        error: {
          code: 'request.validation_failed',
          fields: [{ path: '/logo', code: 'field.invalid' }],
        },
      },
      { status: 422 },
    ),
    'DELETE /companies/demo/logo': profile(false),
  })
  render(<CompanyLogo companyId="demo" onDirty={vi.fn()} />)
  const input = await screen.findByLabelText(/選擇 Logo/)
  const file = new File(['invalid'], 'demo.png', { type: 'image/png' })
  await user.upload(input, file)
  await user.click(screen.getByRole('button', { name: '更換 Logo' }))
  expect(await screen.findByText(/Logo 須為/)).toBeVisible()
  // 錯誤進入畫面、處理中解除後，焦點回到選檔欄位。
  await waitFor(() => expect(input).toHaveFocus())
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect((input as HTMLInputElement).files?.[0]).toBe(file)
  await user.click(screen.getByRole('button', { name: '移除 Logo' }))
  expect(
    fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE'),
  ).toBe(false)
  const box = screen.getByRole('group', { name: /移除此公司的 Logo/ })
  await user.click(within(box).getByRole('button', { name: '確認移除 Logo' }))
  expect(await screen.findByText('Logo 已移除。')).toBeVisible()
  expect(screen.queryByRole('img', { name: '公司 Logo' })).toBeNull()
})

it('上傳成功用 multipart 送出，更新預覽，選檔期間回報未儲存', async () => {
  const user = userEvent.setup()
  const onDirty = vi.fn()
  stubRoutes({
    'GET /companies/demo/report-profile': profile(false),
    'PUT /companies/demo/logo': (init) => {
      expect(init?.body).toBeInstanceOf(FormData)
      return profile(true)
    },
  })
  render(<CompanyLogo companyId="demo" onDirty={onDirty} />)
  const input = await screen.findByLabelText(/選擇 Logo/)
  await user.upload(
    input,
    new File(['png'], 'demo.png', { type: 'image/png' }),
  )
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(true))
  await user.click(screen.getByRole('button', { name: '上傳 Logo' }))
  expect(await screen.findByText('Logo 已儲存。')).toBeVisible()
  expect(await screen.findByRole('img', { name: '公司 Logo' })).toBeVisible()
  await waitFor(() => expect(onDirty).toHaveBeenLastCalledWith(false))
})

it('Logo 上傳逾時只送一次並提示結果仍不確定', async () => {
  const fetcher = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/report-profile')) {
      return Promise.resolve(profile(false))
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('已中止', 'AbortError')),
      )
    })
  })
  vi.stubGlobal('fetch', fetcher)
  render(<CompanyLogo companyId="demo" onDirty={vi.fn()} />)
  const input = await screen.findByLabelText(/選擇 Logo/)
  const file = new File(['png'], 'demo.png', { type: 'image/png' })
  fireEvent.change(input, { target: { files: [file] } })
  vi.useFakeTimers()
  fireEvent.click(screen.getByRole('button', { name: '上傳 Logo' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS + 1)
  })
  expect(screen.queryByText(/還不確定有沒有存到/)).toBeVisible()
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls[1]?.[1]?.method).toBe('PUT')
})
