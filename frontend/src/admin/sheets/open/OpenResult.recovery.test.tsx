import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import {
  sheetsApi,
  SheetsApiError,
  SheetsTimeoutError,
  type SheetDetail,
} from '../../../sheets'
import { createMockSheets } from '../../../sheets/mock'
import { OpenResult } from './OpenResult'

afterEach(() => vi.restoreAllMocks())
function setup(count = 1, permitted = true) {
  const world = createMockSheets({ role: 'engineer' }).controls.world()
  const original = world.sheets.find((row) => row.status === 'DRAFT')!
  const rows: SheetDetail[] = Array.from({ length: count }, (_, index) => ({
    ...structuredClone(original),
    id: `demo-sheet-${index}`,
    name: `DEMO ${index + 1}`,
    assignee: null,
    allowed_actions: permitted ? ['dispatch'] : [],
  }))
  const dispatch = vi
    .spyOn(sheetsApi, 'dispatchBatch')
    .mockResolvedValue({ items: [] })
  const get = vi
    .spyOn(sheetsApi, 'get')
    .mockImplementation(async (id) =>
      structuredClone(rows.find((row) => row.id === id)!),
    )
  render(
    <MemoryRouter>
      <OpenResult
        projectId={world.project.id}
        result={{
          mode: 'DRAFT',
          count,
          creation_group_id: 'demo-group',
          items: rows.map((sheet, index) => ({
            row_index: index,
            location_index: 0,
            sheet,
          })),
        }}
        assignees={[
          { id: 'person-a', username: 'demo-a', name_zh: 'DEMO 甲' },
          { id: 'person-b', username: 'demo-b', name_zh: 'DEMO 乙' },
        ]}
        onRepeat={vi.fn()}
        onUndone={vi.fn()}
      />
    </MemoryRouter>,
  )
  return { rows, dispatch, get, user: userEvent.setup() }
}
it('沒有派出動作的結果不出現就地派出入口', () => {
  setup(1, false)
  expect(screen.queryByRole('button', { name: /^派出這/ })).toBeNull()
  expect(screen.queryByLabelText('派給', { exact: false })).toBeNull()
})
it('權限拒絕和未知結果分開說明，改選人後可以再試', async () => {
  const { user, dispatch } = setup()
  dispatch.mockRejectedValueOnce(new SheetsApiError(403, 'forbidden'))
  await user.selectOptions(screen.getByLabelText(/派給/), 'person-a')
  await user.click(screen.getByRole('button', { name: '派出這 1 張' }))
  expect(await screen.findByText(/沒有派出權限/)).toBeVisible()
  await user.selectOptions(screen.getByLabelText(/派給/), 'person-b')
  expect(screen.getByRole('button', { name: '派出這 1 張' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: '派出這 1 張' }))
  await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2))
  expect(dispatch.mock.calls[1]?.[1].assignee_id).toBe('person-b')
})
it('衝突後移除已被派出的單，其餘可重新派出', async () => {
  const { user, rows, dispatch, get } = setup(2)
  dispatch.mockRejectedValueOnce(
    new SheetsApiError(409, 'inspection_task.not_draft'),
  )
  get.mockImplementation(async (id) =>
    id === rows[0]!.id
      ? { ...rows[0]!, status: 'PENDING', allowed_actions: [] }
      : rows[1]!,
  )
  await user.selectOptions(screen.getByLabelText(/派給/), 'person-a')
  await user.click(screen.getByRole('button', { name: '派出這 2 張' }))
  const retry = await screen.findByRole('button', { name: '派出這 1 張' })
  expect(screen.queryByRole('checkbox', { name: '派出 DEMO 1' })).toBeNull()
  await user.click(retry)
  await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2))
  expect(dispatch.mock.calls[1]?.[1].task_ids).toEqual([rows[1]!.id])
})
it('不確定的寫入先核對，讀回草稿後解除限制', async () => {
  const { user, dispatch, get } = setup()
  dispatch.mockRejectedValueOnce(new SheetsTimeoutError('POST'))
  await user.selectOptions(screen.getByLabelText(/派給/), 'person-a')
  await user.click(screen.getByRole('button', { name: '派出這 1 張' }))
  expect(await screen.findByText(/還不確定有沒有派出/)).toBeVisible()
  expect(screen.getByRole('button', { name: '派出這 1 張' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '重新載入核對' }))
  await waitFor(() => expect(get).toHaveBeenCalledOnce())
  expect(screen.getByRole('button', { name: '派出這 1 張' })).toBeEnabled()
})
it('衝突後可以排除其中一張，只重試仍勾選的單', async () => {
  const { user, rows, dispatch } = setup(2)
  dispatch.mockRejectedValueOnce(
    new SheetsApiError(409, 'inspection_task.invalid_assignee'),
  )
  await user.selectOptions(screen.getByLabelText(/派給/), 'person-a')
  await user.click(screen.getByRole('button', { name: '派出這 2 張' }))
  await screen.findByText(/狀態或選擇已變更/)
  await user.click(screen.getByRole('checkbox', { name: '派出 DEMO 1' }))
  await user.click(screen.getByRole('button', { name: '派出這 1 張' }))
  await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2))
  expect(dispatch.mock.calls[1]?.[1].task_ids).toEqual([rows[1]!.id])
})
