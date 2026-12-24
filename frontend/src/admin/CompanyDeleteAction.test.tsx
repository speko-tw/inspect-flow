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
  employee_count: 0,
  project_company_count: 0,
  report_project_count: 2,
  unfinished_assignments: 1,
  sole_project_manager: true,
  reference_count: 4,
}
const impactResponse = () =>
  Response.json({
    ...impact,
    visible_projects: [{ id: 'private-id', name: '私人專案名稱' }],
  })
const deleteResponse = (physicallyDeleted = false) =>
  Response.json({
    id: inactive.id,
    deleted: true,
    permanently_retired: !physicallyDeleted,
    physically_deleted: physicallyDeleted,
    ignored: '不回傳',
  })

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
      '報告映射專案：2',
    )
    expect(screen.getByText('旗下人員：0')).toBeVisible()
    expect(screen.getByText('未完成指派：1')).toBeVisible()
    expect(screen.getByText('目前引用記錄：4')).toBeVisible()
    expect(screen.queryByText('私人專案名稱')).toBeNull()
  })

  it('公司摘要 shape 不完整時禁止刪除且不假設旗下人員為零', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        project_company_count: 0,
        report_project_count: 2,
        unfinished_assignments: 1,
        sole_project_manager: false,
        reference_count: 4,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<CompanyDeleteAction company={inactive} onDeleted={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除公司…' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
      target: { value: inactive.name },
    })
    expect(screen.getByRole('button', { name: '永久刪除公司' })).toBeDisabled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('可見名冊為空但全量摘要仍有人員時禁止 DELETE', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'DELETE'
          ? deleteResponse()
          : Response.json({ ...impact, employee_count: 2 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(
      <CompanyDeleteAction
        company={inactive}
        onDeleted={vi.fn()}
        peopleCount={0}
        requireEmptyPeople
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '刪除公司…' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '全量盤點仍有 2 位旗下人員，請先移轉後再刪除公司。',
    )
    fireEvent.change(screen.getByLabelText(/輸入公司名稱/), {
      target: { value: inactive.name },
    })
    expect(screen.getByRole('button', { name: '永久刪除公司' })).toBeDisabled()
    expect(fetchMock.mock.calls).toHaveLength(1)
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
    fireEvent.click(screen.getByRole('button', { name: '重新載入摘要' }))
    expect(await screen.findByLabelText('刪除影響摘要')).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('送出正確 DELETE body，成功後回呼公司清單導覽', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) =>
      init?.method === 'DELETE' ? deleteResponse() : impactResponse(),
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
    await waitFor(() =>
      expect(onDeleted).toHaveBeenCalledWith({
        id: inactive.id,
        deleted: true,
        permanently_retired: true,
        physically_deleted: false,
      }),
    )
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
      init?.method === 'DELETE' ? deleteResponse() : impactResponse(),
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
