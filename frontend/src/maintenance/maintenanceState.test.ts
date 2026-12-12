import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError, httpErrorMessage, request } from '../http'
import {
  MAINTENANCE_MESSAGE,
  SERVER_ERROR_MESSAGE,
  UPSTREAM_UNAVAILABLE_MESSAGE,
} from '../http'
import {
  checkHealth,
  classifyOutage,
  enterMaintenance,
  getMaintenanceState,
  observeResponse,
  outageKindOf,
  parseRetryAfter,
  sleepUnlessMaintenance,
  waitForRecovery,
} from './maintenanceState'

afterEach(() => vi.unstubAllGlobals())

const TEMP = 'server.temporarily_unavailable'

function proxyResponse(
  status: number,
  reason: string,
  headers: Record<string, string> = {},
) {
  return Response.json(
    { error: { code: TEMP, details: { reason } } },
    { status, headers: { 'Cache-Control': 'no-store', ...headers } },
  )
}

describe('parseRetryAfter（UDS-R40）', () => {
  it.each([
    ['120', 120],
    ['45', 45],
    ['3', 5],
    ['0', 5],
    ['9999', 120],
    [null, 30],
    [undefined, 30],
    ['', 30],
    ['soon', 30],
    ['-5', 30],
    ['1.5', 30],
    ['Wed, 21 Oct 2026 07:28:00 GMT', 30],
  ])('%j → %s 秒', (value, expected) => {
    expect(parseRetryAfter(value)).toBe(expected)
  })
})

describe('classifyOutage', () => {
  it('503 + temporarily_unavailable + maintenance 是維護', () => {
    expect(classifyOutage(503, TEMP, { reason: 'maintenance' })).toBe(
      'maintenance',
    )
  })

  it.each([502, 504])('%s + upstream_unavailable 是上游中斷', (status) => {
    expect(
      classifyOutage(status, TEMP, { reason: 'upstream_unavailable' }),
    ).toBe('upstream')
  })

  it.each([
    ['app 自己的 503（SQLite 寫鎖）', 503, TEMP, undefined],
    ['503 但 reason 不是 maintenance', 503, TEMP, { reason: 'busy' }],
    [
      '503 reason 對但 code 不對',
      503,
      'other.code',
      { reason: 'maintenance' },
    ],
    ['502 沒有 reason', 502, undefined, undefined],
    ['502 reason 不是 upstream_unavailable', 502, TEMP, { reason: 'x' }],
    ['500', 500, TEMP, { reason: 'maintenance' }],
    ['429', 429, TEMP, { reason: 'maintenance' }],
  ])('%s 不誤判', (_name, status, code, details) => {
    expect(classifyOutage(status, code, details)).toBeNull()
  })

  it('outageKindOf 只認帶 status 的 Error', () => {
    expect(
      outageKindOf(new HttpError(503, TEMP, { reason: 'maintenance' })),
    ).toBe('maintenance')
    expect(outageKindOf(new HttpError(503, TEMP))).toBeNull()
    expect(outageKindOf(new TypeError('Failed to fetch'))).toBeNull()
    expect(outageKindOf('maintenance')).toBeNull()
  })
})

describe('request() 偵測代理維護', () => {
  it('503 maintenance 進入維護，Retry-After 120 記為 120 秒', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          proxyResponse(503, 'maintenance', { 'Retry-After': '120' }),
        ),
    )
    await expect(request('/projects')).rejects.toBeInstanceOf(HttpError)
    expect(getMaintenanceState()).toMatchObject({
      active: true,
      kind: 'maintenance',
      retryAfterSeconds: 120,
    })
  })

  it('沒有 Retry-After 時用預設 30 秒', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(proxyResponse(503, 'maintenance')),
    )
    await expect(request('/projects')).rejects.toBeInstanceOf(HttpError)
    expect(getMaintenanceState().retryAfterSeconds).toBe(30)
  })

  it.each([502, 504])('%s upstream_unavailable 進入維護', async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(proxyResponse(status, 'upstream_unavailable')),
    )
    await expect(request('/projects')).rejects.toBeInstanceOf(HttpError)
    expect(getMaintenanceState()).toMatchObject({
      active: true,
      kind: 'upstream',
    })
  })

  it('app 自己的 503（沒有 maintenance reason）不進入維護', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: { code: TEMP } },
            { status: 503, headers: { 'Retry-After': '5' } },
          ),
        ),
    )
    await expect(request('/auth/login', { method: 'POST' })).rejects.toThrow()
    expect(getMaintenanceState().active).toBe(false)
  })

  it('維護中不預先攔截請求（不做唯讀模式），寫入照常送出', async () => {
    enterMaintenance('maintenance', 30)
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    await request('/things', { method: 'POST', body: '{}' })
    await request('/things')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('寫入收到維護回應時，就地拿到「未儲存」文案', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(proxyResponse(503, 'maintenance')),
    )
    const error = await request('/things', {
      method: 'POST',
      body: '{}',
    }).catch((e) => e)
    expect(httpErrorMessage(error)).toBe(MAINTENANCE_MESSAGE)
    expect(getMaintenanceState().active).toBe(true)
  })

  it('維護與上游中斷各有專屬文案，其他 5xx 不變', () => {
    expect(
      httpErrorMessage(new HttpError(503, TEMP, { reason: 'maintenance' })),
    ).toBe(MAINTENANCE_MESSAGE)
    expect(
      httpErrorMessage(
        new HttpError(504, TEMP, { reason: 'upstream_unavailable' }),
      ),
    ).toBe(UPSTREAM_UNAVAILABLE_MESSAGE)
    expect(httpErrorMessage(new HttpError(503, TEMP))).toBe(
      SERVER_ERROR_MESSAGE,
    )
  })
})

describe('observeResponse', () => {
  it('讀 clone 的本文判斷，原回應仍可讀', async () => {
    const response = proxyResponse(503, 'maintenance', { 'Retry-After': '60' })
    observeResponse(response)
    await vi.waitFor(() => expect(getMaintenanceState().active).toBe(true))
    expect(getMaintenanceState().retryAfterSeconds).toBe(60)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: TEMP },
    })
  })

  it('不是 502／503／504 就不處理，也容許殘缺的 mock 回應', () => {
    observeResponse(Response.json({}, { status: 200 }))
    observeResponse({ status: 503 } as Response)
    expect(getMaintenanceState().active).toBe(false)
  })
})

describe('checkHealth', () => {
  it('回 200 就離開維護並標記已恢復', async () => {
    enterMaintenance('maintenance', 30)
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ status: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(checkHealth()).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/health',
      expect.objectContaining({ cache: 'no-store' }),
    )
    expect(getMaintenanceState()).toMatchObject({
      active: false,
      recovered: true,
      checking: false,
    })
  })

  it('仍是 503 就留在維護，依新的 Retry-After 重排', async () => {
    enterMaintenance('maintenance', 30)
    const before = getMaintenanceState().generation
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          proxyResponse(503, 'maintenance', { 'Retry-After': '90' }),
        ),
    )
    await expect(checkHealth()).resolves.toBe(false)
    const state = getMaintenanceState()
    expect(state.active).toBe(true)
    expect(state.retryAfterSeconds).toBe(90)
    expect(state.generation).toBe(before + 1)
  })

  it('連不上也留在維護，不丟例外', async () => {
    enterMaintenance('upstream', 30)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(checkHealth()).resolves.toBe(false)
    expect(getMaintenanceState()).toMatchObject({
      active: true,
      checking: false,
    })
  })

  it('已有檢查進行中、或不在維護中都不重複送出', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({}))
    vi.stubGlobal('fetch', fetchMock)
    await checkHealth()
    expect(fetchMock).not.toHaveBeenCalled()

    enterMaintenance('maintenance', 30)
    let release: (value: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve
      }),
    )
    const first = checkHealth()
    await checkHealth()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    release(Response.json({}))
    await first
  })

  it('持續失敗的其他請求不會把輪詢往後推', () => {
    enterMaintenance('maintenance', 30)
    const { generation } = getMaintenanceState()
    enterMaintenance('maintenance', 120)
    expect(getMaintenanceState()).toMatchObject({
      generation,
      retryAfterSeconds: 30,
    })
  })
})

describe('waitForRecovery／sleepUnlessMaintenance', () => {
  it('沒在維護就立刻 resolve；維護中等到恢復才 resolve', async () => {
    await expect(waitForRecovery()).resolves.toBeUndefined()
    enterMaintenance('maintenance', 30)
    let done = false
    const waiting = waitForRecovery().then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})))
    await checkHealth()
    await waiting
    expect(done).toBe(true)
  })

  it('等待可被中止', async () => {
    enterMaintenance('maintenance', 30)
    const controller = new AbortController()
    const waiting = waitForRecovery(controller.signal)
    controller.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('睡眠到時間就醒；開始維護時提早醒並清掉計時器', async () => {
    vi.useFakeTimers()
    try {
      const slept = vi.fn()
      void sleepUnlessMaintenance(1000).then(slept)
      await vi.advanceTimersByTimeAsync(999)
      expect(slept).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(slept).toHaveBeenCalledTimes(1)

      const early = vi.fn()
      void sleepUnlessMaintenance(60_000).then(early)
      enterMaintenance('maintenance', 30)
      await vi.advanceTimersByTimeAsync(0)
      expect(early).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
