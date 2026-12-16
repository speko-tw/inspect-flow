import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CompanyDeleteAction } from './CompanyDeleteAction'
import type { Company } from './api'

const active: Company = {
  id: 'acme/1',
  name: '示範公司',
  is_active: true,
  deleted_at: null,
}
const inactive: Company = { ...active, is_active: false }
const impact = {
  referenced_project_count: 2,
  incomplete_assignment_count: 1,
  sole_project_manager: true,
  visible_projects: [{ id: 'project-1', name: '示範專案' }],
}
const impactResponse = () => Response.json(impact)

afterEach(() => vi.unstubAllGlobals())

describe('CompanyDeleteAction', () => {
  it('deleted company has no destructive action', () => {
    render(
      <CompanyDeleteAction
        company={{ ...inactive, deleted_at: '2026-12-01' }}
        onDeleted={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /刪除公司/ })).toBeNull()
    expect(
      screen.getByText('此公司已永久退場，既有工程紀錄仍會保留。'),
    ).toBeVisible()
  })
  it('active 公司不提供刪除操作', () => {
    render(<CompanyDeleteAction company={active} onDeleted={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '刪除公司…' })).toBeNull()
    expect(screen.getByText('請先停用公司，再進行永久刪除。')).toBeVisible()
  })

  it('依公司旗下人員讀取結果要求先移轉；空清單仍交由後端決定', () => {
    const onDeleted = vi.fn()
    const { rerender } = render(
      <CompanyDeleteAction
        company={inactive}
        requireEmptyPeople
        onDeleted={onDeleted}
      />,
    )
    expect(screen.getByText('確認旗下人員後才能刪除公司。')).toBeVisible()
    expect(screen.queryByRole('button', { name: '刪除公司…' })).toBeNull()

    rerender(
      <CompanyDeleteAction
        company={inactive}
        requireEmptyPeople
        peopleCount={1}
        onDeleted={onDeleted}
      />,
    )
    expect(screen.getByText(/仍有 1 位旗下人員，請先移轉/)).toBeVisible()
    expect(screen.queryByRole('button', { name: '刪除公司…' })).toBeNull()

    rerender(
      <CompanyDeleteAction
        company={inactive}
        requireEmptyPeople
        peopleCount={0}
        onDeleted={onDeleted}
      />,
    )
    expect(screen.getByRole('button', { name: '刪除公司…' })).toBeEnabled()
  })

  it('inactive 公司須輸入完整公司名，取消會關閉確認欄', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => impactResponse()),
    )
    render(<CompanyDeleteAction company={inactive} onDeleted={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    const input = screen.getByLabelText(/輸入公司名稱/)
    await screen.findByLabelText('刪除影響摘要')
    const submit = screen.getByRole('button', { name: '永久刪除公司' })
    expect(submit).toBeDisabled()
    fireEvent.change(input, { target: { value: '示範' } })
    expect(submit).toBeDisabled()
    fireEvent.change(input, { target: { value: '示範公司' } })
    expect(submit).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText(/輸入公司名稱/)).toBeNull()
  })

  it('開啟確認先載入並顯示刪除影響摘要', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => impactResponse()),
    )
    render(<CompanyDeleteAction company={inactive} onDeleted={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    expect(await screen.findByLabelText('刪除影響摘要')).toHaveTextContent(
      '示範專案',
    )
    expect(screen.getByText('引用專案：2')).toBeVisible()
    expect(screen.getByText('未完成指派：1')).toBeVisible()
  })

  it('摘要仍在載入或讀取失敗時不能送 DELETE，可重試', async () => {
    let attempt = 0
    const fetchMock = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) {
        return Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        )
      }
      return impactResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<CompanyDeleteAction company={inactive} onDeleted={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    const submit = screen.getByRole('button', { name: '永久刪除公司' })
    fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
      target: { value: '示範公司' },
    })
    expect(submit).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重試載入摘要' }))
    expect(await screen.findByLabelText('刪除影響摘要')).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('送出正確 DELETE body，成功後回呼公司清單導覽', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) =>
      init?.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : impactResponse(),
    )
    vi.stubGlobal('fetch', fetchMock)
    const onDeleted = vi.fn()
    render(<CompanyDeleteAction company={inactive} onDeleted={onDeleted} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
      target: { value: '示範公司' },
    })
    const submit = screen.getByRole('button', { name: '永久刪除公司' })
    expect(submit).toHaveAttribute('type', 'submit')
    fireEvent.click(submit)
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce())
    const [url, init] = fetchMock.mock.calls.find(
      ([, options]) => options?.method === 'DELETE',
    )!
    expect(String(url)).toContain('/companies/acme%2F1')
    expect(init?.method).toBe('DELETE')
    expect(JSON.parse(String(init?.body))).toEqual({
      confirmation_name: '示範公司',
    })
  })

  it('資料區塊dirty時互鎖刪除表單與送出', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) =>
      init?.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : impactResponse(),
    )
    vi.stubGlobal('fetch', fetchMock)
    const onDeleted = vi.fn()
    const view = render(
      <CompanyDeleteAction company={inactive} onDeleted={onDeleted} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
      target: { value: '示範公司' },
    })
    view.rerender(
      <CompanyDeleteAction
        company={inactive}
        disabled
        onDeleted={onDeleted}
      />,
    )
    expect(screen.getByLabelText(/輸入公司名稱/)).toBeDisabled()
    expect(screen.getByRole('button', { name: '永久刪除公司' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '永久刪除公司' }))
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE'),
    ).toBe(false)
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it.each([
    [422, 'request.validation_failed', '資料格式不正確，請檢查輸入內容。'],
    [409, undefined, '操作失敗，請稍後再試。'],
  ] as const)('顯示 %i API 錯誤原因', async (status, code, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init) =>
        init?.method === 'DELETE'
          ? Response.json({ error: { code } }, { status })
          : impactResponse(),
      ),
    )
    render(<CompanyDeleteAction company={inactive} onDeleted={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
      target: { value: '示範公司' },
    })
    const submit = screen.getByRole('button', { name: '永久刪除公司' })
    expect(submit).toHaveAttribute('type', 'submit')
    fireEvent.click(submit)
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
