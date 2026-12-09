import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  deploymentLogoUrl,
  fetchDeploymentProfile,
  parseDeploymentProfile,
  PROFILE_TIMEOUT_MS,
} from './api'
import {
  FULL_PROFILE_BODY,
  GENERIC_PROFILE_BODY,
} from '../testing/supportBackend'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('parseDeploymentProfile', () => {
  it('接受完整與通用模式的回應', () => {
    expect(parseDeploymentProfile(FULL_PROFILE_BODY)).toEqual(
      FULL_PROFILE_BODY,
    )
    expect(parseDeploymentProfile(GENERIC_PROFILE_BODY)).toEqual(
      GENERIC_PROFILE_BODY,
    )
  })

  it.each([
    ['不是物件', 'oops'],
    ['缺 support', { ...GENERIC_PROFILE_BODY, support: undefined }],
    [
      'contacts 不是陣列',
      { ...GENERIC_PROFILE_BODY, support: { contacts: {} } },
    ],
    [
      '窗口缺 title',
      {
        ...GENERIC_PROFILE_BODY,
        support: {
          contacts: [{ ...FULL_PROFILE_BODY.support.contacts[0], title: '' }],
        },
      },
    ],
    [
      '窗口欄位型別錯誤',
      {
        ...GENERIC_PROFILE_BODY,
        support: {
          contacts: [{ ...FULL_PROFILE_BODY.support.contacts[0], tel: 12 }],
        },
      },
    ],
    [
      'Logo 尺寸為 0',
      {
        ...GENERIC_PROFILE_BODY,
        branding: {
          logo: {
            alt: null,
            light: { version: 'a', width: 0, height: 10 },
            dark: null,
          },
        },
      },
    ],
    [
      '名稱不是字串',
      {
        ...GENERIC_PROFILE_BODY,
        identity: { display_name: 5, environment_label: null },
      },
    ],
  ])('格式不符（%s）整份視為無效', (_name, body) => {
    expect(parseDeploymentProfile(body)).toBeNull()
  })
})

describe('fetchDeploymentProfile', () => {
  it('非 2xx 與格式不符都拋出錯誤', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    )
    await expect(fetchDeploymentProfile()).rejects.toThrow()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ identity: null })),
    )
    await expect(fetchDeploymentProfile()).rejects.toThrow('malformed')
  })

  it('逾時會中止請求', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new Error('x')),
            )
          }),
      ),
    )
    const result = fetchDeploymentProfile()
    const assertion = expect(result).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(PROFILE_TIMEOUT_MS + 1)
    await assertion
  })
})

describe('deploymentLogoUrl', () => {
  it('各主題帶自己的版本，網址不含別的主題的版本', () => {
    const logo = FULL_PROFILE_BODY.branding.logo!
    expect(deploymentLogoUrl('light', logo.light)).toBe(
      '/api/v1/deployment/logo/light?v=aaaaaaaaaaaa',
    )
    expect(deploymentLogoUrl('dark', logo.dark!)).toBe(
      '/api/v1/deployment/logo/dark?v=bbbbbbbbbbbb',
    )
  })
})
