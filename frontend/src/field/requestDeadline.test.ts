import { afterEach, expect, it, vi } from 'vitest'
import { SHEETS_REQUEST_TIMEOUT_MS, SheetsTimeoutError } from '../sheets'
import { withFieldDeadline } from './requestDeadline'

afterEach(() => vi.useRealTimers())
it('沿用共用時限，成功不誤判逾時', async () => {
  expect(await withFieldDeadline(Promise.resolve('saved'), 'PATCH')).toBe(
    'saved',
  )
})
it('無回應寫入期限到時回報結果未知', async () => {
  vi.useFakeTimers()
  const result = withFieldDeadline(new Promise(() => {}), 'PATCH')
  const rejected = expect(result).rejects.toMatchObject({
    method: 'PATCH',
    uncertain: true,
  })
  await vi.advanceTimersByTimeAsync(SHEETS_REQUEST_TIMEOUT_MS)
  await rejected
  expect(new SheetsTimeoutError('PATCH')).toBeInstanceOf(Error)
})
