import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RequestTimeoutError } from '../../http'
import { flushEffects, waitForFocus } from '../../testing/focus'
import { PeopleCreateForm } from './PeopleCreateForm'

afterEach(() => vi.unstubAllGlobals())

function setup(
  fetcher: typeof fetch = vi.fn(async () =>
    Response.json({ items: [], next_cursor: null }),
  ),
) {
  const onCreated = vi.fn()
  const onCancel = vi.fn()
  const onDirtyChange = vi.fn()
  const onForbidden = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const view = render(
    <PeopleCreateForm
      onCreated={onCreated}
      onCancel={onCancel}
      onDirtyChange={onDirtyChange}
      onForbidden={onForbidden}
    />,
  )
  return {
    ...view,
    onCreated,
    onCancel,
    onDirtyChange,
    onForbidden,
    fetcher,
  }
}

function fillRequired() {
  fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
    target: { value: '王小明' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
    target: { value: 'wang' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
    target: { value: 'w@example.com' },
  })
}

it('送出五欄資料、電話與未連結公司 null，僅顯示啟用公司', async () => {
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathname = new URL(String(input), 'http://localhost').pathname
      if (pathname === '/api/v1/companies')
        return Response.json({
          items: [
            { id: 'active', name: '啟用公司', is_active: true },
            { id: 'inactive', name: '停用公司', is_active: false },
          ],
          next_cursor: null,
        })
      if (pathname === '/api/v1/users')
        return Response.json({ id: 'u1', temporary_password: 'once' })
      throw new Error(`unexpected ${String(input)} ${init?.method}`)
    },
  )
  setup(fetcher)
  expect(screen.getByRole('textbox', { name: '姓名' })).toBeRequired()
  expect(screen.getByRole('textbox', { name: '帳號名稱' })).toBeRequired()
  expect(screen.getByRole('textbox', { name: '電子郵件' })).toBeRequired()
  expect(await screen.findByRole('option', { name: '啟用公司' })).toBeVisible()
  expect(screen.queryByRole('option', { name: '停用公司' })).toBeNull()
  fillRequired()
  fireEvent.change(screen.getByLabelText('電話'), {
    target: { value: '0912345678' },
  })
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }))
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('/users'),
      expect.objectContaining({ method: 'POST', body: expect.any(String) }),
    ),
  )
  expect(
    JSON.parse(String(fetcher.mock.calls.at(-1)?.[1]?.body)),
  ).toMatchObject({
    username: 'wang',
    email: 'w@example.com',
    name_zh: '王小明',
    mobile: '0912345678',
    company_id: null,
    name_en: null,
    department: null,
    location: null,
    employee_no: null,
  })
})

it('保留dirty通知並可取消', async () => {
  const { onCancel, onDirtyChange } = setup()
  fireEvent.change(screen.getByLabelText(/姓名/), {
    target: { value: '小明' },
  })
  expect(onDirtyChange).toHaveBeenCalledWith(true)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(onCancel).toHaveBeenCalledOnce()
})

it('表單欄位留在卡片內，取消與送出操作在卡片外', async () => {
  const { container } = setup()
  const form = container.querySelector('#people-create-form')
  const actions = container.querySelector('.people-create-form__actions')

  expect(form).toHaveClass('people-create-form')
  expect(actions?.parentElement).toHaveClass('people-create-form-shell')
  expect(form?.contains(actions)).toBe(false)
  expect(screen.getByRole('button', { name: '新增人員' })).toHaveAttribute(
    'form',
    'people-create-form',
  )
})

it('公司選項載入失敗可重試並保留表單草稿', async () => {
  let companyCalls = 0
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies') {
      companyCalls += 1
      if (companyCalls === 1)
        return Response.json(
          { error: { code: 'server.error' } },
          { status: 500 },
        )
      return Response.json({ items: [], next_cursor: null })
    }
    throw new Error(`unexpected ${String(input)}`)
  })
  setup(fetcher)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '公司清單載入失敗，請重試。',
  )
  fillRequired()
  fireEvent.click(screen.getByRole('button', { name: '重新載入選項' }))
  await waitFor(() => expect(companyCalls).toBe(2))
  expect(await screen.findByRole('button', { name: '新增人員' })).toBeEnabled()
  expect(screen.getByRole('textbox', { name: '姓名' })).toHaveValue('王小明')
  expect(screen.getByRole('textbox', { name: '帳號名稱' })).toHaveValue('wang')
})

it.each([409, 500])(
  '新增請求 %i 失敗後保留草稿並可再次送出',
  async (status) => {
    let createCalls = 0
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const pathname = new URL(String(input), 'http://localhost').pathname
      if (pathname === '/api/v1/companies')
        return Response.json({ items: [], next_cursor: null })
      if (pathname === '/api/v1/users') {
        createCalls += 1
        if (createCalls === 1)
          return Response.json(
            {
              error:
                status === 409
                  ? {
                      code: 'user.username_conflict',
                      details: { field: '/username', reason: 'conflict' },
                    }
                  : { code: 'server.internal_error' },
            },
            { status },
          )
        return Response.json(
          { id: 'u1', temporary_password: 'once' },
          { status: 201 },
        )
      }
      throw new Error(`unexpected ${String(input)}`)
    })
    const { onCreated } = setup(fetcher)
    fillRequired()
    fireEvent.change(screen.getByLabelText('電話'), {
      target: { value: '0912345678' },
    })
    const submit = screen.getByRole('button', {
      name: '新增人員',
    }) as HTMLButtonElement
    expect(submit.form?.checkValidity()).toBe(true)
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)
    await waitFor(() => expect(createCalls).toBe(1))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      status === 409
        ? '帳號名稱已被使用。'
        : '伺服器暫時無法處理，請稍後再試。',
    )
    const retry = screen.getByRole('button', { name: '新增人員' })
    expect(retry).toBeEnabled()
    expect(screen.getByRole('textbox', { name: '姓名' })).toHaveValue('王小明')
    expect(screen.getByRole('textbox', { name: '帳號名稱' })).toHaveValue(
      'wang',
    )
    expect(screen.getByRole('textbox', { name: '電子郵件' })).toHaveValue(
      'w@example.com',
    )
    expect(screen.getByLabelText('電話')).toHaveValue('0912345678')

    fireEvent.click(retry)
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(createCalls).toBe(2)
    const posts = fetcher.mock.calls.filter(
      ([input]) =>
        new URL(String(input), 'http://localhost').pathname ===
        '/api/v1/users',
    )
    expect(posts).toHaveLength(2)
    expect(posts.map(([, init]) => init?.method)).toEqual(['POST', 'POST'])
    expect(onCreated).toHaveBeenCalledWith({
      id: 'u1',
      temporary_password: 'once',
    })
    expect(
      JSON.parse(String(fetcher.mock.calls.at(-1)?.[1]?.body)),
    ).toMatchObject({
      username: 'wang',
      email: 'w@example.com',
      name_zh: '王小明',
      mobile: '0912345678',
    })
  },
)

it('公司選項回傳 403 時通知頁面拒絕新增', async () => {
  const onForbidden = vi.fn()
  const fetcher = vi.fn(async () =>
    Response.json({ error: { code: 'permission.denied' } }, { status: 403 }),
  )
  vi.stubGlobal('fetch', fetcher)
  render(
    <PeopleCreateForm
      onCancel={vi.fn()}
      onCreated={vi.fn()}
      onDirtyChange={vi.fn()}
      onForbidden={onForbidden}
    />,
  )
  await waitFor(() => expect(onForbidden).toHaveBeenCalledOnce())
})

it('公司選項回傳 401 時提示重新登入且不允許送出', async () => {
  const onForbidden = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { error: { code: 'auth.not_authenticated' } },
        { status: 401 },
      ),
    ),
  )
  render(
    <PeopleCreateForm
      onCancel={vi.fn()}
      onCreated={vi.fn()}
      onDirtyChange={vi.fn()}
      onForbidden={onForbidden}
    />,
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('請重新登入')
  expect(screen.getByRole('button', { name: '新增人員' })).toBeDisabled()
  expect(onForbidden).not.toHaveBeenCalled()
})

it('把 422 欄位錯誤標到電話與公司並在請求中停用送出', async () => {
  let finish!: (response: Response) => void
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies')
      return Response.json({ items: [], next_cursor: null })
    return new Promise<Response>((resolve) => {
      finish = resolve
    })
  })
  setup(fetcher)
  fillRequired()
  fireEvent.change(screen.getByLabelText('電話'), { target: { value: 'x' } })
  const submitButton = screen.getByRole('button', { name: '新增人員' })
  await waitFor(() => expect(submitButton).toBeEnabled())
  fireEvent.click(submitButton)
  expect(submitButton).toBeDisabled()
  fireEvent.click(submitButton)
  expect(
    fetcher.mock.calls.filter(
      ([input]) =>
        new URL(String(input), 'http://localhost').pathname ===
        '/api/v1/users',
    ),
  ).toHaveLength(1)
  finish(
    Response.json(
      {
        error: {
          code: 'request.validation_failed',
          fields: [
            { path: '/mobile', code: 'invalid' },
            { path: '/company_id', code: 'invalid' },
          ],
        },
      },
      { status: 422 },
    ),
  )
  expect(await screen.findAllByRole('alert')).toHaveLength(2)
  expect(screen.getByLabelText('電話')).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByLabelText('公司')).toHaveAttribute('aria-invalid', 'true')
  await waitForFocus(() => screen.getByLabelText('電話'))
})

it('送出失敗只聚焦一次；在本欄打字清錯時焦點不跳到另一個錯誤欄', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies')
      return Response.json({ items: [], next_cursor: null })
    return Response.json(
      {
        error: {
          code: 'request.validation_failed',
          fields: [
            { path: '/mobile', code: 'invalid' },
            { path: '/company_id', code: 'invalid' },
          ],
        },
      },
      { status: 422 },
    )
  })
  setup(fetcher)
  fillRequired()
  const submit = screen.getByRole('button', { name: '新增人員' })
  await waitFor(() => expect(submit).toBeEnabled())
  fireEvent.click(submit)
  expect(await screen.findAllByRole('alert')).toHaveLength(2)
  const mobile = screen.getByLabelText('電話')
  await waitForFocus(mobile)

  fireEvent.change(mobile, { target: { value: '0912345678' } })

  expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(screen.getByLabelText('公司')).toHaveAttribute('aria-invalid', 'true')
  expect(mobile).toHaveFocus()
  expect(screen.getByLabelText('公司')).not.toHaveFocus()
})

it('使用者重試公司選項仍失敗時，焦點移到警示', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies')
      return Response.json(
        { error: { code: 'server.error' } },
        { status: 500 },
      )
    throw new Error(`unexpected ${String(input)}`)
  })
  setup(fetcher)
  const alert = await screen.findByRole('alert')
  // 初次載入失敗是背景讀取，不搶焦點。
  // 第一個錯誤的 effect 要先跑完，否則重試旗標會被它消耗掉，
  // 也要先跑完才有意義地斷言「初次失敗不搶焦點」。
  await flushEffects()
  expect(alert).not.toHaveFocus()

  fireEvent.click(screen.getByRole('button', { name: '重新載入選項' }))

  await waitForFocus(() => screen.getByRole('alert'))
})

it.each([
  [401, '登入狀態已失效，請重新登入後再新增人員。'],
  [403, '目前帳號沒有新增人員的權限。'],
])('新增人員遇到 %i 時顯示明確提示', async (status, message) => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies')
      return Response.json({ items: [], next_cursor: null })
    return Response.json(
      {
        error: {
          code:
            status === 401 ? 'auth.not_authenticated' : 'permission.denied',
        },
      },
      { status },
    )
  })
  setup(fetcher)
  fillRequired()
  fireEvent.click(await screen.findByRole('button', { name: '新增人員' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
})

it.each([
  ['/username', 'user.username_conflict', '帳號名稱已被使用。'],
  ['/email', 'user.email_conflict', '電子郵件已被使用。'],
])(
  '依 409 details.field 將唯一性錯誤標在 %s 欄位',
  async (field, code, message) => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input), 'http://localhost').pathname
      if (pathname === '/api/v1/companies')
        return Response.json({ items: [], next_cursor: null })
      return Response.json(
        {
          error: {
            code,
            details: { field, reason: 'conflict' },
          },
        },
        { status: 409 },
      )
    })
    setup(fetcher)
    fillRequired()
    const submit = screen.getByRole('button', { name: '新增人員' })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)

    const expected = field === '/username' ? '帳號名稱' : '電子郵件'
    const other = field === '/username' ? '電子郵件' : '帳號名稱'
    const input = screen.getByRole('textbox', { name: expected })
    expect(await screen.findByText(message)).toBeVisible()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('textbox', { name: other })).toHaveAttribute(
      'aria-invalid',
      'false',
    )
  },
)

it('未知 409 欄位路徑不標錯欄，改顯示表單層級錯誤', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies')
      return Response.json({ items: [], next_cursor: null })
    return Response.json(
      {
        error: {
          code: 'request.validation_failed',
          details: { field: '/unknown', reason: 'conflict' },
        },
      },
      { status: 409 },
    )
  })
  setup(fetcher)
  fillRequired()
  const submit = screen.getByRole('button', { name: '新增人員' })
  await waitFor(() => expect(submit).toBeEnabled())
  fireEvent.click(submit)

  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByRole('textbox', { name: '帳號名稱' })).toHaveAttribute(
    'aria-invalid',
    'false',
  )
  expect(screen.getByRole('textbox', { name: '電子郵件' })).toHaveAttribute(
    'aria-invalid',
    'false',
  )
})

it('三個必填欄位的星號都是共用標記，不會掉到下一行（#1195）', () => {
  setup()
  for (const id of ['create-name', 'create-username', 'create-email']) {
    const label = document.querySelector(`label[for="${id}"]`)
    expect(label).not.toBeNull()
    expect(label!.querySelectorAll(':scope > .required-mark')).toHaveLength(1)
    expect(label!.querySelector(':scope > :not(.required-mark)')).toBeNull()
  }
})

it('新增人員逾時時明確提示先確認，不自動重送', async () => {
  let createAttempts = 0
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'http://localhost').pathname
    if (pathname === '/api/v1/companies')
      return Response.json({ items: [], next_cursor: null })
    if (pathname === '/api/v1/users') {
      createAttempts += 1
      throw new RequestTimeoutError('POST')
    }
    throw new Error(`unexpected ${String(input)}`)
  })
  setup(fetcher)
  await screen.findByRole('button', { name: '新增人員' })
  fillRequired()
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }))
  expect(
    await screen.findByText('還不確定有沒有新增，請回人員清單確認。'),
  ).toBeVisible()
  expect(createAttempts).toBe(1)
})
