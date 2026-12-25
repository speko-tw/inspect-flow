import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import userEvent from '@testing-library/user-event'

import { ProjectCompanies } from './ProjectCompanies'

const company = {
  id: 'demo-company',
  name: 'DEMO 示範工程公司',
  is_active: true,
}
const empty = { revision: 0, items: [] }

function mount(readOnly = false) {
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <CurrentUserProvider
          value={{
            user: currentUserFixture({
              company: { id: company.id, name: company.name },
            }),
            clear: vi.fn(),
          }}
        >
          <ProjectCompanies projectId="demo-project" readOnly={readOnly} />
        </CurrentUserProvider>
      ),
    },
  ])
  render(<RouterProvider router={router} />)
}

afterEach(() => vi.unstubAllGlobals())

describe('專案相關公司', () => {
  it('選填公司角色可保存、移除，同公司可有多角色', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body))
        return Response.json({
          revision: body.expected_revision + 1,
          items: body.items.map(
            (row: { role_key: string; company_id: string }) => ({
              ...row,
              company_name: company.name,
              company_is_active: true,
              company_deleted_at: null,
            }),
          ),
        })
      }
      return Response.json(
        String(_url).includes('candidates')
          ? { items: [company], next_cursor: null }
          : empty,
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    mount()
    await screen.findByLabelText('業主')
    fireEvent.change(screen.getByLabelText('業主'), {
      target: { value: company.id },
    })
    fireEvent.change(screen.getByLabelText('承包商'), {
      target: { value: company.id },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
    await screen.findByText('專案相關公司已儲存。')
    const call = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'PUT',
    )
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      expected_revision: 0,
      items: [
        { role_key: 'owner', company_id: company.id },
        { role_key: 'contractor', company_id: company.id },
      ],
    })
    fireEvent.change(screen.getByLabelText('業主'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('承包商'), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT'),
      ).toHaveLength(2),
    )
    expect(
      JSON.parse(
        String(
          fetchMock.mock.calls
            .filter(([, init]) => init?.method === 'PUT')
            .at(-1)?.[1]?.body,
        ),
      ),
    ).toEqual({ expected_revision: 1, items: [] })
  })

  it('衝突保留草稿，不自動覆寫，重新載入須先確認', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PUT')
          return Response.json(
            { error: { code: 'project.company_revision_conflict' } },
            { status: 409 },
          )
        return Response.json(
          String(url).includes('candidates')
            ? { items: [company], next_cursor: null }
            : empty,
        )
      }),
    )
    mount()
    await screen.findByLabelText('業主')
    fireEvent.change(screen.getByLabelText('業主'), {
      target: { value: company.id },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
    await screen.findByText(/已由其他人修改/)
    expect(screen.getByLabelText('業主')).toHaveValue(company.id)
    fireEvent.click(screen.getByRole('button', { name: '重新載入公司設定…' }))
    await screen.findByText('重新載入會捨棄尚未儲存的公司選擇。')
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('業主')).toHaveValue(company.id)
  })

  it('唯讀可看退場公司，不查候選或提供儲存', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        revision: 3,
        items: [
          {
            role_key: 'owner',
            company_id: company.id,
            company_name: company.name,
            company_is_active: false,
            company_deleted_at: '2026-12-01T00:00:00Z',
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    mount(true)
    await screen.findByText(`${company.name}（已刪除）`)
    expect(screen.queryByRole('button', { name: '儲存相關公司' })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('無候選仍可留空，停用的原引用可保存且不提供其他角色新增', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json(
          String(url).includes('candidates')
            ? { items: [], next_cursor: null }
            : {
                revision: 2,
                items: [
                  {
                    role_key: 'owner',
                    company_id: company.id,
                    company_name: company.name,
                    company_is_active: false,
                    company_deleted_at: null,
                  },
                ],
              },
        ),
      ),
    )
    mount()
    await screen.findByLabelText('業主')
    expect(screen.getByLabelText('業主')).toHaveValue(company.id)
    expect(
      screen.getByRole('option', { name: `${company.name}（已停用）` }),
    ).toBeVisible()
    expect(
      screen.getByLabelText('承包商').querySelectorAll('option'),
    ).toHaveLength(1)
    expect(screen.getByText(/目前沒有可新增的公司/)).toBeVisible()
  })
  it('不完整的公司回應只顯示區塊錯誤，不讓整頁失敗', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ id: 'unexpected-project' })),
    )
    mount(true)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '無法連線到伺服器',
    )
    expect(screen.getByRole('heading', { name: '專案相關公司' })).toBeVisible()
  })
})

it('R1-1 每個角色有自己的搜尋與找不到公司的下一步', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.includes('candidates')
          ? { items: [company], next_cursor: null }
          : empty,
      ),
    ),
  )
  mount()
  const search = await screen.findByLabelText('搜尋業主公司')
  fireEvent.change(search, { target: { value: '不存在' } })
  expect(screen.getByText(/找不到符合的公司/)).toBeVisible()
  expect(screen.getAllByText(/請系統管理員/).length).toBeGreaterThan(0)
  expect(
    screen.getByLabelText('承包商').querySelectorAll('option'),
  ).toHaveLength(2)
})

it('R1-2 儲存成功會重新查詢候選', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT')
      return Response.json({
        revision: 1,
        items: [
          {
            role_key: 'owner',
            company_id: company.id,
            company_name: company.name,
            company_is_active: true,
            company_deleted_at: null,
          },
        ],
      })
    return Response.json(
      url.includes('candidates')
        ? { items: [company], next_cursor: null }
        : empty,
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  mount()
  fireEvent.change(await screen.findByLabelText('業主'), {
    target: { value: company.id },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
  await screen.findByText('專案相關公司已儲存。')
  expect(
    fetchMock.mock.calls.filter(([url]) => url.includes('candidates')),
  ).toHaveLength(2)
})

it('R1-3 搜尋框按 Enter 不送出選到一半的草稿', async () => {
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(
      url.includes('candidates')
        ? { items: [company], next_cursor: null }
        : empty,
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
  mount()
  fireEvent.change(await screen.findByLabelText('業主'), {
    target: { value: company.id },
  })
  const user = userEvent.setup()
  const search = screen.getByLabelText('搜尋業主公司')
  await user.type(search, 'DEMO{Enter}')
  expect(fetchMock.mock.calls).toHaveLength(2)
  expect(screen.getByLabelText('業主')).toHaveValue(company.id)
})

it('422 指到對應角色；封存 409 不會誤稱他人修改', async () => {
  let code = 'request.validation_failed'
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT')
        return Response.json(
          {
            error: {
              code,
              fields:
                code === 'request.validation_failed'
                  ? [{ path: '/items/0/company_id', code: 'field.invalid' }]
                  : undefined,
            },
          },
          { status: code === 'request.validation_failed' ? 422 : 409 },
        )
      return Response.json(
        url.includes('candidates')
          ? { items: [company], next_cursor: null }
          : empty,
      )
    }),
  )
  mount()
  fireEvent.change(await screen.findByLabelText('業主'), {
    target: { value: company.id },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
  await screen.findByText('這家公司目前不能選用，請改選其他公司。')
  expect(screen.getByLabelText('業主')).toHaveAttribute('aria-invalid', 'true')
  code = 'project.archived'
  fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
  await screen.findByText(/專案已封存，您的選擇已保留/)
  expect(screen.queryByText(/公司設定已由其他人修改/)).toBeNull()
  expect(
    screen.queryByRole('button', { name: '重新載入公司設定…' }),
  ).toBeNull()
  code = 'project.company_revision_conflict'
  fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
  await screen.findByText(/公司設定已由其他人修改/)
  fireEvent.click(screen.getByRole('button', { name: '重新載入公司設定…' }))
  fireEvent.click(
    await screen.findByRole('button', { name: '捨棄變更並重新載入' }),
  )
  await waitFor(() =>
    expect(
      screen.getByRole('heading', { name: '專案相關公司' }),
    ).toHaveFocus(),
  )
})

it('移除後不能自行選回時先確認，取消不送出', async () => {
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(
      url.includes('candidates')
        ? { items: [company], next_cursor: null }
        : {
            revision: 1,
            items: [
              {
                role_key: 'owner',
                company_id: 'other',
                company_name: 'DEMO 業主',
                company_is_active: true,
                company_deleted_at: null,
              },
            ],
          },
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
  mount()
  fireEvent.change(await screen.findByLabelText('業主'), {
    target: { value: company.id },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
  await screen.findByText(/確定繼續嗎/)
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(screen.getByLabelText('業主')).toHaveValue(company.id)
})

it('R2 公司角色下拉按 Enter 不送出表單', async () => {
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(
      url.includes('candidates')
        ? { items: [company], next_cursor: null }
        : empty,
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
  mount()
  const owner = await screen.findByLabelText('業主')
  fireEvent.change(owner, { target: { value: company.id } })
  expect(fireEvent.keyDown(owner, { key: 'Enter' })).toBe(false)
  expect(fetchMock.mock.calls).toHaveLength(2)
})

it('R2 儲存後重取候選期間不閃「找不到符合的公司」', async () => {
  let candidateCalls = 0
  let release: (value: Response) => void = () => {}
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT')
      return Response.json({
        revision: 1,
        items: [
          {
            role_key: 'owner',
            company_id: company.id,
            company_name: company.name,
            company_is_active: true,
            company_deleted_at: null,
          },
        ],
      })
    if (url.includes('candidates')) {
      candidateCalls++
      if (candidateCalls === 2)
        return new Promise<Response>((resolve) => (release = resolve))
      return Response.json({ items: [company], next_cursor: null })
    }
    return Response.json(empty)
  })
  vi.stubGlobal('fetch', fetchMock)
  mount()
  fireEvent.change(await screen.findByLabelText('業主'), {
    target: { value: company.id },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存相關公司' }))
  await screen.findByText('正在更新公司選項…')
  expect(screen.queryByText(/找不到符合的公司/)).toBeNull()
  expect(screen.queryByText(/目前沒有可新增的公司/)).toBeNull()
  release(Response.json({ items: [company], next_cursor: null }))
  await screen.findByText('專案相關公司已儲存。')
  expect(screen.queryByText('正在更新公司選項…')).toBeNull()
  expect(screen.queryByText(/找不到符合的公司/)).toBeNull()
  expect(
    screen.getByLabelText('承包商').querySelectorAll('option'),
  ).toHaveLength(2)
})
