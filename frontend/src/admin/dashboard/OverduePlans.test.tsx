import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { listOverduePlans } from './api'
import contract from './fixtures/overdue-plans-contract.json'
import { OverduePlans } from './OverduePlans'

vi.mock('./api', () => ({ listOverduePlans: vi.fn() }))
const list = vi.mocked(listOverduePlans)
beforeEach(() => vi.resetAllMocks())

it('shows the server counts and expands the complete whitelist', async () => {
  list.mockResolvedValue({
    ...contract,
    items: [{ ...contract.items[0], reschedule_count: 3 }, contract.items[1]],
  })
  render(<OverduePlans projectId="project-1" />)
  expect(screen.getByRole('status')).toHaveTextContent('正在載入')
  await screen.findByText('未設日期', { exact: false })
  expect(list).toHaveBeenCalledWith('project-1')
  fireEvent.click(screen.getByText('展開逾期明細'))
  expect(screen.getByRole('heading', { name: '昨天' })).toBeVisible()
  expect(screen.getAllByText('2026/11/29')).toHaveLength(2)
  expect(screen.getByText('2 件')).toBeVisible()
  expect(screen.getByText('0 次')).toBeVisible()
  expect(screen.getByText('3 次')).toBeVisible()
  expect(screen.getAllByText('1 天')).toHaveLength(2)
  const region = screen.getByRole('region', { name: '查核逾期' })
  expect(region).toHaveTextContent('逾期計畫 2 個')
  expect(region).not.toHaveTextContent('；')
  expect(region).toHaveTextContent('未設日期 1 個')
  expect(region).toHaveTextContent('以臺灣 2026/11/30 判定')
  // 徽章是單一字串：裡面不再放 <strong>，否則 inline-flex 會吃掉空白。
  const badge = screen.getByText('未設日期 1 個')
  expect(badge).toHaveClass('badge-warning')
  expect(badge.querySelector('strong')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
})

it('retries failures and loads remaining details without losing prior rows', async () => {
  list
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      ...contract,
      items: [contract.items[0]],
      next_cursor: 'next',
    })
    .mockResolvedValueOnce({ ...contract, items: [contract.items[1]] })
  render(<OverduePlans />)
  await screen.findByText('查核逾期載入失敗，請重新載入。')
  fireEvent.click(screen.getByRole('button', { name: '重新載入查核逾期' }))
  await screen.findByText('展開逾期明細')
  fireEvent.click(screen.getByText('展開逾期明細'))
  fireEvent.click(screen.getByRole('button', { name: '載入更多逾期計畫' }))
  await screen.findByRole('heading', { name: '空計畫' })
  expect(screen.getByRole('heading', { name: '昨天' })).toBeVisible()
  expect(list).toHaveBeenLastCalledWith(undefined, 'next')
})

it('does not reuse a previous scope when remounted by the dashboard key', async () => {
  let resolve!: (page: typeof contract) => void
  list
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    .mockResolvedValueOnce({ ...contract, items: [], overdue_count: 0 })
  const view = render(<OverduePlans key="old" projectId="old" />)
  view.rerender(<OverduePlans key="new" projectId="new" />)
  await screen.findByText('展開逾期明細')
  resolve(contract)
  await waitFor(() => expect(list).toHaveBeenCalledWith('new'))
  fireEvent.click(screen.getByText('展開逾期明細'))
  expect(screen.getByText('還沒有查核逾期計畫')).toBeVisible()
  expect(screen.queryByRole('heading', { name: '昨天' })).toBeNull()
})

it('keeps existing rows and focuses a manual pagination failure locally', async () => {
  list
    .mockResolvedValueOnce({ ...contract, next_cursor: 'next' })
    .mockRejectedValueOnce(new Error('offline'))
  render(<OverduePlans />)
  await screen.findByText('展開逾期明細')
  const region = screen.getByRole('region', { name: '查核逾期' })
  fireEvent.click(within(region).getByText('展開逾期明細'))
  fireEvent.click(
    within(region).getByRole('button', { name: '載入更多逾期計畫' }),
  )
  const alert = await within(region).findByRole('alert')
  await waitFor(() => expect(alert).toHaveFocus())
  expect(within(region).getByRole('heading', { name: '昨天' })).toBeVisible()
})
