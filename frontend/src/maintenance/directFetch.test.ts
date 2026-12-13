import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  changePassword,
  fetchCurrentUser,
  login,
  logout,
  saveAppearance,
} from '../auth/api'
import { fetchDeploymentProfile } from '../deployment/api'
import { uploadPhoto } from '../field/evidence/evidenceApi'
import { uploadRequest } from '../field/evidence/testFixtures'
import { fetchFieldPhotoHash } from '../field/results/photoCorrectionsApi'
import { outageKindOf, getMaintenanceState } from './maintenanceState'
import { fetchSetupRequired, setAdminPassword } from '../setup/api'
import { listAllPages, request } from '../http'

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

// frontend/src 內所有 fetch() 呼叫點（grep `fetch(` 盤點）：共用 request()
// 之外，每個直接 fetch 的入口收到代理回應後都要進入維護狀態（UDS-R40）。
// 健康檢查本身（maintenanceState.checkHealth）就是維護狀態的來源，不在此列。
const entries: [string, () => Promise<unknown>][] = [
  ['http.request（GET）', () => request('/projects')],
  [
    'http.request（POST）',
    () => request('/x', { method: 'POST', body: '{}' }),
  ],
  ['http.listAllPages', () => listAllPages('/projects')],
  ['auth.fetchCurrentUser', () => fetchCurrentUser()],
  ['auth.login', () => login('u', 'p')],
  ['auth.logout', () => logout()],
  ['auth.changePassword', () => changePassword('a', 'b')],
  ['auth.saveAppearance', () => saveAppearance('dark')],
  ['setup.fetchSetupRequired', () => fetchSetupRequired()],
  ['setup.setAdminPassword', () => setAdminPassword('c', 'p')],
  ['deployment.fetchDeploymentProfile', () => fetchDeploymentProfile()],
  [
    'photoCorrections.fetchFieldPhotoHash',
    () => fetchFieldPhotoHash('t', 'p', 'v'),
  ],
  ['evidence.uploadPhoto', () => uploadPhoto('t', uploadRequest())],
]

describe('每個直接 fetch 的入口都偵測代理回應（UDS-R40）', () => {
  it.each(entries)('%s：503 maintenance', async (_name, call) => {
    stubProxy(503, 'maintenance', '120')
    await expect(call()).rejects.toBeDefined()
    await vi.waitFor(() => expect(getMaintenanceState().active).toBe(true))
    expect(getMaintenanceState()).toMatchObject({
      kind: 'maintenance',
      retryAfterSeconds: 120,
    })
  })

  it.each(entries)('%s：504 upstream_unavailable', async (_name, call) => {
    stubProxy(504, 'upstream_unavailable')
    await expect(call()).rejects.toBeDefined()
    await vi.waitFor(() => expect(getMaintenanceState().active).toBe(true))
    expect(getMaintenanceState()).toMatchObject({
      kind: 'upstream',
      retryAfterSeconds: 30,
    })
  })

  it.each(entries)('%s：app 自己的 503 不進入維護', async (_name, call) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ error: { code: TEMP } }, { status: 503 }),
        ),
    )
    await expect(call()).rejects.toBeDefined()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(getMaintenanceState().active).toBe(false)
  })

  it.each([
    ['auth.login', () => login('u', 'p')],
    ['auth.logout', () => logout()],
    ['auth.changePassword', () => changePassword('a', 'b')],
    ['auth.saveAppearance', () => saveAppearance('dark')],
    ['auth.fetchCurrentUser', () => fetchCurrentUser()],
    ['setup.fetchSetupRequired', () => fetchSetupRequired()],
    ['setup.setAdminPassword', () => setAdminPassword('c', 'p')],
  ] as [string, () => Promise<unknown>][])(
    '%s：拋出的錯誤保留 code 與 details，outageKindOf 認得',
    async (_name, call) => {
      stubProxy(503, 'maintenance')
      const error = await call().catch((e) => e)
      expect(error).toMatchObject({
        status: 503,
        code: TEMP,
        details: { reason: 'maintenance' },
      })
      expect(outageKindOf(error)).toBe('maintenance')
    },
  )
})
