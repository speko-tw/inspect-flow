import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
        <ProjectCompanies projectId="demo-project" readOnly={readOnly} />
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
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))).toEqual(
      { expected_revision: 1, items: [] },
    )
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
