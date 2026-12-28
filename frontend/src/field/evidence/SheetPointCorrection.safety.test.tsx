import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { fieldApi, SheetsApiError } from '../../sheets'
import * as api from '../api'
import { point, resultFor, sheet } from '../results/sheet/testFixtures'
import { SheetPointCorrection } from './SheetPointCorrection'

beforeEach(() => {
  vi.spyOn(fieldApi, 'get').mockResolvedValue({
    ...sheet,
    points: [{ ...point, result: resultFor('10') }],
  })
})
function mount() {
  const saved = vi.fn()
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <SheetPointCorrection
          sheetId="sheet-1"
          point={{ ...point, result: resultFor('10') }}
          onCancel={vi.fn()}
          onSaved={saved}
        />
      ),
    },
  ])
  const rendered = render(<RouterProvider router={router} />)
  return { ...rendered, saved }
}
it('409 重讀最新版本後保留輸入，以新版本重送', async () => {
  const patch = vi
    .spyOn(api, 'correctFieldResult')
    .mockRejectedValueOnce(new SheetsApiError(409, 'result.revision_conflict'))
    .mockResolvedValue({
      ...resultFor('20'),
      recorded_by: { name_zh: 'DEMO', is_me: true },
    })
  const { saved } = mount()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled(),
  )
  const input = screen.getByLabelText(/長度/)
  fireEvent.change(input, { target: { value: '20' } })
  fireEvent.change(screen.getByLabelText(/更正原因/), {
    target: { value: 'DEMO 修正' },
  })
  vi.mocked(fieldApi.get).mockResolvedValue({
    ...sheet,
    points: [{ ...point, result: { ...resultFor('15'), revision: 4 } }],
  })
  fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
  await screen.findByText(/內容已變動，已讀取目前內容/)
  expect(input).toHaveValue('20')
  expect(screen.getByLabelText(/更正原因/)).toHaveValue('DEMO 修正')
  fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(patch.mock.calls[1]![2]).toMatchObject({
    expected_revision: 4,
    measurements: [{ field_id: 'length', value: '20' }],
  })
})
it('關閉後重開會重讀版本，日期時間使用 datetime-local', async () => {
  const latest = {
    ...point,
    measurement_fields: [
      { ...point.measurement_fields[0], field_type: 'datetime' as const },
    ],
    result: { ...resultFor('2026-12-27T09:00'), revision: 5 },
  }
  vi.mocked(fieldApi.get).mockResolvedValue({ ...sheet, points: [latest] })
  const patch = vi.spyOn(api, 'correctFieldResult').mockResolvedValue({
    ...latest.result,
    recorded_by: { name_zh: 'DEMO', is_me: true },
  })
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <SheetPointCorrection
          sheetId="sheet-1"
          point={{ ...latest, result: { ...latest.result, revision: 1 } }}
          onCancel={vi.fn()}
          onSaved={vi.fn()}
        />
      ),
    },
  ])
  render(<RouterProvider router={router} />)
  await screen.findByText(/內容已變動，已讀取目前內容/)
  const input = screen.getByLabelText(/長度/)
  expect(input).toHaveAttribute('type', 'datetime-local')
  fireEvent.change(input, { target: { value: '2026-12-27T10:00' } })
  fireEvent.change(screen.getByLabelText(/更正原因/), {
    target: { value: 'DEMO 修正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
  await waitFor(() => expect(patch).toHaveBeenCalledOnce())
  expect(patch.mock.calls[0]![2].expected_revision).toBe(5)
})
it.each([401, 403, 404, 422])(
  '%s 依錯誤種類顯示且保留輸入',
  async (status) => {
    vi.spyOn(api, 'correctFieldResult').mockRejectedValue(
      new SheetsApiError(status),
    )
    mount()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '確認更正' })).toBeEnabled(),
    )
    const input = screen.getByLabelText(/長度/)
    fireEvent.change(input, { target: { value: '-2.5' } })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: 'DEMO 修正' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認更正' }))
    await screen.findByText(
      status === 401
        ? /登入已過期/
        : status === 403
          ? /沒有權限/
          : status === 404
            ? /找不到這一項/
            : /不符合規則/,
    )
    expect(input).toHaveValue('-2.5')
  },
)
