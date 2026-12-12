import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Form, FormSubmitButton } from '../ui/Form'
import {
  MaintenanceBanner,
  MaintenanceHint,
  waitText,
} from './MaintenanceBanner'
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
    expect(banner).toHaveTextContent('系統維護中')
    expect(banner).toHaveTextContent('約 2 分鐘後自動重試')
    expect(banner).toHaveTextContent('已儲存的資料不會遺失')
    expect(banner).toHaveTextContent('恢復後請再操作一次')
  })

  it('502／504：說明連不上伺服器', () => {
    render(<MaintenanceBanner />)
    act(() => {
      noteOutage(504, TEMP, { reason: 'upstream_unavailable' })
    })
    expect(screen.getByRole('status')).toHaveTextContent('暫時連不上伺服器')
    expect(screen.getByRole('status')).toHaveTextContent('約 30 秒後')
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
    expect(screen.getByRole('status')).toHaveTextContent('約 1 分鐘後')

    await act(() => vi.advanceTimersByTimeAsync(59_000))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const recovered = screen.getByRole('status')
    expect(recovered).toHaveClass('notice-success')
    expect(recovered).toHaveTextContent('系統已恢復')
    expect(recovered).toHaveTextContent('請再操作一次')
    // 恢復只會提示，不會自動重送任何寫入，也不會再輪詢。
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

describe('維護中暫停送出', () => {
  it('FormSubmitButton 停用並在旁邊說明原因，恢復後回復可按', async () => {
    const onSubmit = vi.fn()
    render(
      <Form onSubmit={onSubmit}>
        <FormSubmitButton>儲存設定</FormSubmitButton>
      </Form>,
    )
    const button = screen.getByRole('button', { name: '儲存設定' })
    expect(button).toBeEnabled()

    act(() => enterMaintenance('maintenance', 30))
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(/系統維護中，暫時無法送出/)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})))
    const { checkHealth } = await import('./maintenanceState')
    await act(() => checkHealth())
    expect(button).toBeEnabled()
    expect(button).not.toHaveAccessibleDescription(/系統維護中/)
    // 恢復後不會自動送出。
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('MaintenanceHint 只在維護中出現', () => {
    render(<MaintenanceHint>暫停原因</MaintenanceHint>)
    expect(screen.queryByText('暫停原因')).not.toBeInTheDocument()
    act(() => enterMaintenance('upstream', 30))
    expect(screen.getByText('暫停原因')).toBeInTheDocument()
  })
})
