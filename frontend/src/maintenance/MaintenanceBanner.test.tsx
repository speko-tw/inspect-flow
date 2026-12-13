import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MaintenanceBanner, waitText } from './MaintenanceBanner'
import {
  enterMaintenance,
  getMaintenanceState,
  noteOutage,
} from './maintenanceState'

const TEMP = 'server.temporarily_unavailable'

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('waitText', () => {
  it.each([
    [30, '30 秒'],
    [59, '59 秒'],
    [60, '1 分鐘'],
    [120, '2 分鐘'],
    [90, '2 分鐘'],
  ])('%s 秒 → %s', (seconds, text) => {
    expect(waitText(seconds)).toBe(text)
  })
})

describe('MaintenanceBanner（UDS-R40）', () => {
  it('平常不顯示', () => {
    const { container } = render(<MaintenanceBanner />)
    expect(container).toBeEmptyDOMElement()
  })

  it('503 maintenance：顯示橫幅，說明等待時間與資料不會遺失', () => {
    render(<MaintenanceBanner />)
    act(() => {
      noteOutage(503, TEMP, { reason: 'maintenance' }, '120')
    })
    const banner = screen.getByRole('status')
    expect(banner).toHaveClass('notice-warning')
    expect(banner).toHaveTextContent('系統維護中，約 2 分鐘後恢復')
    expect(banner).toHaveTextContent('已儲存的資料不會遺失')
    expect(banner).toHaveTextContent('恢復後自動繼續上傳')
  })

  it('502／504：說明連不上伺服器', () => {
    render(<MaintenanceBanner />)
    act(() => {
      noteOutage(504, TEMP, { reason: 'upstream_unavailable' })
    })
    expect(screen.getByRole('status')).toHaveTextContent('系統暫時無法連線')
    expect(screen.getByRole('status')).toHaveTextContent('約 30 秒後')
    expect(screen.getByRole('status')).not.toHaveTextContent('維護')
  })

  it('非維護的 503 不顯示橫幅', () => {
    const { container } = render(<MaintenanceBanner />)
    act(() => {
      noteOutage(503, TEMP, undefined, '5')
    })
    expect(container).toBeEmptyDOMElement()
  })

  it('依 Retry-After 輪詢；恢復後換成已恢復提示，關閉後收起', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: TEMP, details: { reason: 'maintenance' } } },
          { status: 503, headers: { 'Retry-After': '60' } },
        ),
      )
      .mockResolvedValueOnce(Response.json({ status: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)
    render(<MaintenanceBanner />)
    act(() => {
      noteOutage(503, TEMP, { reason: 'maintenance' }, '30')
    })

    await act(() => vi.advanceTimersByTimeAsync(29_000))
    expect(fetchMock).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // 仍在維護：改成新的 60 秒間隔，橫幅不消失。
    expect(screen.getByRole('status')).toHaveTextContent('約 1 分鐘後恢復')

    await act(() => vi.advanceTimersByTimeAsync(59_000))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const recovered = screen.getByRole('status')
    expect(recovered).toHaveClass('notice-success')
    expect(recovered).toHaveTextContent('系統已恢復')
    expect(recovered).toHaveTextContent('自動繼續上傳')
    // 恢復後不會再輪詢。
    await act(() => vi.advanceTimersByTimeAsync(300_000))
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: '知道了' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('「現在重試」立刻檢查', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ status: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)
    render(<MaintenanceBanner />)
    act(() => enterMaintenance('maintenance', 120))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: '現在重試' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getMaintenanceState().active).toBe(false)
  })
})
