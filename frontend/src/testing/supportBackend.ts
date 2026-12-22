// 支援頁、登入頁與首次設定頁測試共用的後端替身與示範資料。
// 只用示範資料（示範公司、example.test、0000 電話）。

import { vi } from 'vitest'

import type { DeploymentProfile } from '../deployment/api'
import type { CurrentUser } from '../auth/api'

/** 通用模式：沒有設定檔時 profile 端點回 200 與空資料。 */
export const GENERIC_PROFILE_BODY: DeploymentProfile = {
  identity: { display_name: null, environment_label: null },
  branding: { logo: null },
  support: { contacts: [] },
  auth: {
    password_reset_enabled: false,
    mail_simulated: false,
    mail_delivery_notice: null,
  },
}

/** 完整設定：名稱、環境標籤、淺深色 Logo 與兩位窗口。 */
export const FULL_PROFILE_BODY: DeploymentProfile = {
  auth: {
    password_reset_enabled: false,
    mail_simulated: false,
    mail_delivery_notice: null,
  },
  identity: { display_name: '示範公司', environment_label: '試用環境' },
  branding: {
    logo: {
      alt: '示範公司',
      light: { version: 'aaaaaaaaaaaa', width: 480, height: 120 },
      dark: { version: 'bbbbbbbbbbbb', width: 480, height: 120 },
    },
  },
  support: {
    contacts: [
      {
        title: '系統管理組',
        name: null,
        scope: '帳號與密碼、權限、加入專案',
        phone: '(02) 0000-0000 分機 101',
        tel: '+886200000000,101',
        email: 'it-admin@example.test',
        hours: '週一至週五 08:30–17:30',
        note: null,
      },
      {
        title: '示範廠擴建工程 專案窗口',
        name: null,
        scope: '任務派工、現場操作與查核流程',
        phone: '(02) 0000-0000 分機 205',
        tel: null,
        email: 'site-office@example.test',
        hours: '週一至週六 07:30–17:00',
        note: '現場緊急狀況請直接來電',
      },
    ],
  },
}

export type MeOutcome =
  'guest' | 'network-error' | 'server-error' | CurrentUser

export type ProfileOutcome =
  DeploymentProfile | 'server-error' | 'hang' | unknown

export interface SupportBackendOptions {
  me?: MeOutcome
  /** `'server-error'` 回 500；`'hang'` 永不回應直到被中止。 */
  profile?: ProfileOutcome
  setupRequired?: boolean
}

/** 安裝 fetch 替身並回傳被請求過的 pathname 清單。 */
export function stubSupportBackend(options: SupportBackendOptions = {}) {
  const requested: string[] = []
  const state = { me: options.me ?? 'guest', profile: options.profile }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(String(input), 'http://testserver')
      requested.push(pathname)
      if (pathname.endsWith('/setup/status')) {
        return Response.json({
          setup_required: options.setupRequired ?? false,
        })
      }
      if (pathname.endsWith('/auth/me')) {
        if (state.me === 'guest') return new Response(null, { status: 401 })
        if (state.me === 'network-error') throw new TypeError('offline')
        if (state.me === 'server-error') {
          return new Response(null, { status: 500 })
        }
        return Response.json(state.me)
      }
      if (pathname.endsWith('/deployment/profile')) {
        if (state.profile === 'server-error') {
          return new Response(null, { status: 500 })
        }
        if (state.profile === 'hang') {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          })
        }
        return Response.json(state.profile ?? GENERIC_PROFILE_BODY)
      }
      return new Response(null, { status: 404 })
    }),
  )
  return {
    requested,
    /** 之後的請求改用新的結果（例如重試成功）。 */
    set(next: Partial<SupportBackendOptions>) {
      if (next.me !== undefined) state.me = next.me
      if ('profile' in next) state.profile = next.profile
    },
  }
}
