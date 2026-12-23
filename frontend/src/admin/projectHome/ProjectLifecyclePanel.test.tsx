import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { ManagementApiError } from '../api'
import ProjectLifecyclePanel from './ProjectLifecyclePanel'

const request = vi.hoisted(() => vi.fn())
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  request,
}))

beforeEach(() => {
  request.mockReset()
})

it('先列影響、取消不寫入，確認時帶版本，連按只送一次', async () => {
  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 7,
    unfinished_task_count: 3,
    member_count: 5,
  })
  const changed = vi.fn()
  render(
    <ProjectLifecyclePanel
      projectId="demo"
      state="ACTIVE"
      onChanged={changed}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByText('未完成任務 3 筆，專案成員 5 人。')
  expect(request).toHaveBeenCalledTimes(1)
  // 確認框先提交 DOM，取消焦點由 passive effect 接手（ADM-R38）。
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus(),
  )
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(request).toHaveBeenCalledTimes(1)

  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 7,
    unfinished_task_count: 3,
    member_count: 5,
  })
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  let resolve: () => void = () => undefined
  request.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        resolve = done
      }),
  )
  const confirm = screen.getByRole('button', { name: '結案專案' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  expect(request).toHaveBeenCalledTimes(3)
  expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({
    state: 'CLOSED',
    expected_revision: 7,
    reason: null,
  })
  resolve()
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
})

it('封存恢復到結案，空白原因不寫入，衝突時保留輸入與說明', async () => {
  request.mockResolvedValueOnce({
    state: 'ARCHIVED',
    revision: 2,
    unfinished_task_count: 1,
    member_count: 2,
  })
  const changed = vi.fn()
  render(
    <ProjectLifecyclePanel
      projectId="demo"
      state="ARCHIVED"
      onChanged={changed}
    />,
  )
  expect(
    screen.queryByRole('button', { name: '結案專案' }),
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '恢復專案' }))
  const reason = await screen.findByLabelText('恢復原因（必填）')
  fireEvent.click(screen.getByRole('button', { name: '恢復專案' }))
  expect(await screen.findByText('請填寫恢復原因。')).toBeVisible()
  expect(reason).toHaveFocus()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.change(reason, { target: { value: '  補辦報告  ' } })
  request.mockRejectedValueOnce(
    new ManagementApiError(409, 'project.lifecycle_conflict'),
  )
  fireEvent.click(screen.getByRole('button', { name: '恢復專案' }))
  await screen.findByText('專案狀態已變更，請重新載入後再操作。')
  expect(reason).toHaveValue('  補辦報告  ')
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    state: 'CLOSED',
    expected_revision: 2,
    reason: '補辦報告',
  })
  expect(changed).not.toHaveBeenCalled()
})
