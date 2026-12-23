import { managerCompanyReminder } from '../projects/managerCompanyReminder'
import { currentUserFixture } from '../../testing/contractFixtures'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AssignManager } from './AssignManager'

const api = vi.hoisted(() => ({ request: vi.fn(), search: vi.fn() }))
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  request: api.request,
}))
vi.mock('../projects/api', async (original) => ({
  ...(await original<typeof import('../projects/api')>()),
  searchManagerCandidates: api.search,
}))
beforeEach(() => {
  vi.clearAllMocks()
  api.search.mockResolvedValue({
    items: [
      {
        id: 'person-1',
        username: 'demo-one',
        name_zh: 'DEMO 一',
        company_name: 'DEMO 公司',
      },
      {
        id: 'person-2',
        username: 'demo-two',
        name_zh: 'DEMO 二',
        company_name: 'DEMO 公司',
      },
    ],
    hasMore: false,
  })
  api.request.mockResolvedValue({})
})
it('候選可由標籤選取，換人必須重新確認；成功才重查', async () => {
  const changed = vi.fn()
  render(<AssignManager projectId="demo-project" onChanged={changed} />)
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋經理人選' }), {
    target: { value: 'demo' },
  })
  await screen.findByRole('option', { name: /DEMO 一/ })
  const select = screen.getByLabelText('經理人選', { exact: true })
  fireEvent.change(select, { target: { value: 'person-1' } })
  expect(screen.getByRole('button', { name: '確認指定' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.change(select, { target: { value: 'person-2' } })
  expect(screen.getByRole('checkbox')).not.toBeChecked()
  expect(api.request).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: '確認指定' }))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  expect(api.request).toHaveBeenCalledWith(
    '/projects/demo-project/manager-assignment',
    {
      method: 'POST',
      body: JSON.stringify({ user_id: 'person-2' }),
    },
  )
})
it('搜尋失敗可就地重試，無候選不能送出', async () => {
  api.search.mockRejectedValueOnce(new Error('offline'))
  render(<AssignManager projectId="demo-project" onChanged={vi.fn()} />)
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'demo' },
  })
  fireEvent.click(await screen.findByRole('button', { name: '重新搜尋' }))
  expect(
    await screen.findByRole('option', { name: /DEMO 一/ }),
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '確認指定' })).toBeDisabled()
  expect(api.request).not.toHaveBeenCalled()
})

it('跨公司只提醒、可確認送出，停用原因與按鈕關聯', async () => {
  const changed = vi.fn()
  render(
    <AssignManager
      projectId="demo"
      user={currentUserFixture({
        company: { id: 'other', name: 'DEMO 別家公司' },
      })}
      onChanged={changed}
    />,
  )
  expect(
    screen.getByRole('button', { name: '確認指定' }),
  ).toHaveAccessibleDescription('請先搜尋並選擇經理人選。')
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'demo' },
  })
  await screen.findByRole('option', { name: /DEMO 一/ })
  fireEvent.change(screen.getByLabelText('經理人選', { exact: true }), {
    target: { value: 'person-1' },
  })
  expect(
    screen.getByText('此人與您的公司不同，仍可指定為專案經理。'),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: '確認指定' }),
  ).toHaveAccessibleDescription('請先勾選確認指定此人為專案經理。')
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: '確認指定' }))
  await waitFor(() => expect(changed).toHaveBeenCalledOnce())
})

it('新案預設自己時，不因候選快照未帶公司而誤報跨公司提醒', () => {
  const self = currentUserFixture({
    id: 'self',
    is_admin: false,
    company: { id: 'same', name: 'DEMO 公司' },
  })
  expect(
    managerCompanyReminder(self, {
      id: self.id,
      username: self.username,
      name_zh: self.name_zh,
      company_name: null,
    }),
  ).toBe('')
})
