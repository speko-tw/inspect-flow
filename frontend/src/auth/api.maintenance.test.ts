import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  changePassword,
  fetchCurrentUser,
  login,
  logout,
  saveAppearance,
} from './api'
import { getMaintenanceState } from '../maintenance/maintenanceState'

afterEach(() => vi.unstubAllGlobals())

const TEMP = 'server.temporarily_unavailable'

function stubProxy(status: number, reason: string, retryAfter?: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () =>
      Response.json(
        { error: { code: TEMP, details: { reason } } },
        {
          status,
          headers: retryAfter ? { 'Retry-After': retryAfter } : undefined,
        },
      ),
    ),
  )
}

// 認證 API 不經共用的 request()，收到代理維護回應也要進入維護狀態，
// 頂端橫幅才會出現（UDS-R40、#1007 AC1）。
const calls: [string, () => Promise<unknown>][] = [
  ['fetchCurrentUser（me）', () => fetchCurrentUser()],
  ['login', () => login('u', 'p')],
  ['logout', () => logout()],
  ['changePassword', () => changePassword('a', 'b')],
  ['saveAppearance', () => saveAppearance('system')],
]

describe('認證 API 遇到代理維護回應（UDS-R40）', () => {
  it.each(calls)('%s：503 maintenance 進入維護', async (_name, call) => {
    stubProxy(503, 'maintenance', '120')
    await expect(call()).rejects.toMatchObject({ status: 503 })
    await vi.waitFor(() => expect(getMaintenanceState().active).toBe(true))
    expect(getMaintenanceState()).toMatchObject({
      kind: 'maintenance',
      retryAfterSeconds: 120,
    })
  })

  it.each(calls)('%s：502 upstream_unavailable 進入維護', async (_n, call) => {
    stubProxy(502, 'upstream_unavailable')
    await expect(call()).rejects.toMatchObject({ status: 502 })
    await vi.waitFor(() => expect(getMaintenanceState().active).toBe(true))
    expect(getMaintenanceState()).toMatchObject({
      kind: 'upstream',
      retryAfterSeconds: 30,
    })
  })

  it('app 自己的 503（沒有 maintenance reason）不進入維護', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ error: { code: TEMP } }, { status: 503 }),
        ),
    )
    await expect(login('u', 'p')).rejects.toMatchObject({ status: 503 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(getMaintenanceState().active).toBe(false)
  })
})
