import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import type { OverdueSheetItem } from '../../sheets'
import { OverduePlans } from './OverduePlans'
import { listOverdueSheets } from './overdueSheetsApi'

vi.mock('./overdueSheetsApi', () => ({ listOverdueSheets: vi.fn() }))

function row(n: number, extra: Partial<OverdueSheetItem> = {}) {
  return {
    project_id: 'p1',
    project_name: 'DEMO 專案',
    sheet_id: `s${n}`,
    name: `DEMO 逾期單 ${n}`,
    due_date: '2026-12-20',
    overdue_days: 8 - n,
    status: 'IN_PROGRESS' as const,
    assignee_name: '林查核',
    ...extra,
  }
}

function show(canOpen = true, projectId = 'p1') {
  return render(
    <MemoryRouter>
      <OverduePlans projectId={projectId} canOpen={canOpen} />
    </MemoryRouter>,
  )
}

beforeEach(() => vi.resetAllMocks())

it('以單為單位列出逾期明細：名稱連到該單、預定日、逾期天數、狀態、派給', async () => {
  vi.mocked(listOverdueSheets).mockResolvedValue({
    items: [row(1), row(2, { assignee_name: null, status: 'PENDING' })],
    next_cursor: null,
  })
  show()
  expect(
    await screen.findByRole('link', { name: 'DEMO 逾期單 1' }),
  ).toHaveAttribute('href', '/projects/p1/sheets/s1')
  expect(screen.getByText('7 天')).toBeVisible()
  expect(screen.getByText('還沒派人')).toBeVisible()
  expect(screen.getByText('2', { selector: 'strong' })).toBeVisible()
  expect(listOverdueSheets).toHaveBeenCalledWith('p1')
})

it('只有跨專案管理權（進不了專案內頁）的人連到概況版的單頁', async () => {
  vi.mocked(listOverdueSheets).mockResolvedValue({
    items: [row(1)],
    next_cursor: null,
  })
  show(false)
  expect(
    await screen.findByRole('link', { name: 'DEMO 逾期單 1' }),
  ).toHaveAttribute('href', '/overview/projects/p1/sheets/s1')
})

it('口徑說明與實際一致：待填與進行中才算，草稿不算，不寫「含還沒派出」', async () => {
  vi.mocked(listOverdueSheets).mockResolvedValue({
    items: [row(1)],
    next_cursor: null,
  })
  show()
  await screen.findByRole('link', { name: 'DEMO 逾期單 1' })
  expect(screen.getByText(/待填、進行中）才算；草稿不算/)).toBeVisible()
  expect(screen.queryByText(/含還沒派出/)).toBeNull()
})

it('沒有逾期：說明沒有，不是空白', async () => {
  vi.mocked(listOverdueSheets).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  show()
  expect(await screen.findByText('目前沒有逾期的查驗單。')).toBeVisible()
  // 只說一次，不另外列「0 張」的口徑說明。
  expect(screen.getAllByText(/沒有逾期的查驗單/)).toHaveLength(1)
  expect(screen.queryByText(/逾期查驗單 0 張/)).toBeNull()
})

it('載入更多：接在後面、沒有下一頁就收起；換專案重新讀取', async () => {
  vi.mocked(listOverdueSheets)
    .mockResolvedValueOnce({ items: [row(1)], next_cursor: 'c1' })
    .mockResolvedValueOnce({ items: [row(2)], next_cursor: null })
  show()
  fireEvent.click(
    await screen.findByRole('button', { name: '載入更多逾期查驗單' }),
  )
  expect(
    await screen.findByRole('link', { name: 'DEMO 逾期單 2' }),
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'DEMO 逾期單 1' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: '載入更多逾期查驗單' }),
  ).toBeNull()
  expect(listOverdueSheets).toHaveBeenLastCalledWith('p1', 'c1')
})

it('讀取失敗可重試；載入更多失敗不丟掉已讀到的', async () => {
  vi.mocked(listOverdueSheets)
    .mockRejectedValueOnce(new Error('down'))
    .mockResolvedValueOnce({ items: [row(1)], next_cursor: 'c1' })
    .mockRejectedValueOnce(new Error('down'))
    .mockResolvedValueOnce({ items: [row(2)], next_cursor: null })
  show()
  fireEvent.click(
    await screen.findByRole('button', { name: '重新載入查核逾期' }),
  )
  await screen.findByRole('link', { name: 'DEMO 逾期單 1' })
  fireEvent.click(screen.getByRole('button', { name: '載入更多逾期查驗單' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('載入失敗')
  expect(screen.getByRole('link', { name: 'DEMO 逾期單 1' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新載入查核逾期' }))
  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'DEMO 逾期單 2' })).toBeVisible(),
  )
  expect(screen.queryByRole('alert')).toBeNull()
})
