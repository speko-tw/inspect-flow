import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AppearanceSettings from '../auth/AppearanceSettings'
import { AppearanceProvider } from '../auth/AppearanceProvider'
import ChangePasswordPage from '../auth/ChangePasswordPage'
import LoginPage from '../auth/LoginPage'
import LogoutButton from '../auth/LogoutButton'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import { MAINTENANCE_MESSAGE, UPSTREAM_UNAVAILABLE_MESSAGE } from '../http'
import SetupPage from '../setup/SetupPage'
import { currentUserFixture } from '../testing/contractFixtures'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { getMaintenanceState } from './maintenanceState'

// 這份測試只驗外觀；「我的範本建議」區塊會自己讀 API，另有專屬測試。
vi.mock('../admin/templates/suggestions/SettingsSuggestionsSection', () => ({
  SettingsSuggestionsSection: () => null,
}))

afterEach(() => vi.unstubAllGlobals())

const TEMP = 'server.temporarily_unavailable'

/** 代理回應；每次呼叫產生新的 Response，避免本文被讀兩次。 */
function stubProxy(
  status: number,
  reason: string,
  passthrough: (url: string) => Response | null = () => null,
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : String(input)
      return (
        passthrough(url) ??
        Response.json(
          { error: { code: TEMP, details: { reason } } },
          { status, headers: { 'Retry-After': '120' } },
        )
      )
    }),
  )
}

const MAINTENANCE = [503, 'maintenance', MAINTENANCE_MESSAGE] as const
const UPSTREAM = [
  502,
  'upstream_unavailable',
  UPSTREAM_UNAVAILABLE_MESSAGE,
] as const

describe('各操作區就地顯示維護文案（UDS-R40）', () => {
  it.each([MAINTENANCE, UPSTREAM])(
    '登入頁 %s：不顯示忙碌、網路或帳密錯誤',
    async (status, reason, message) => {
      stubProxy(status, reason)
      render(
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>,
      )
      fireEvent.change(screen.getByLabelText('帳號名稱或 Email'), {
        target: { value: 'user@example.com' },
      })
      fireEvent.change(screen.getByLabelText('密碼'), {
        target: { value: 'secret-password' },
      })
      fireEvent.click(screen.getByRole('button', { name: '登入' }))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(message)
      expect(alert).not.toHaveTextContent('伺服器暫時忙碌')
      expect(alert).not.toHaveTextContent('無法連線到伺服器')
      expect(alert).not.toHaveTextContent('帳號或密碼錯誤')
      await waitFor(() => expect(getMaintenanceState().active).toBe(true))
    },
  )

  it.each([MAINTENANCE, UPSTREAM])(
    '變更密碼 %s',
    async (status, reason, message) => {
      stubProxy(status, reason)
      render(
        <DataMemoryRouter initialEntries={['/settings']}>
          <CurrentUserProvider
            value={{
              user: currentUserFixture({ must_change_password: false }),
              clear: vi.fn(),
            }}
          >
            <ChangePasswordPage />
          </CurrentUserProvider>
        </DataMemoryRouter>,
      )
      // 旗標載入完成前設定頁不畫表單，先等欄位出現。
      fireEvent.change(await screen.findByLabelText('目前密碼'), {
        target: { value: 'old-password' },
      })
      fireEvent.change(screen.getByLabelText('新密碼'), {
        target: { value: 'new-password-123' },
      })
      fireEvent.change(screen.getByLabelText('再輸入一次新密碼'), {
        target: { value: 'new-password-123' },
      })
      fireEvent.click(screen.getByRole('button', { name: '變更密碼' }))
      const alert = await screen.findByText(message)
      expect(alert).toBeVisible()
      expect(screen.queryByText(/變更密碼失敗/)).toBeNull()
      await waitFor(() => expect(getMaintenanceState().active).toBe(true))
    },
  )

  it.each([MAINTENANCE, UPSTREAM])(
    '登出 %s：說明沒有登出成功的原因',
    async (status, reason, message) => {
      stubProxy(status, reason)
      const clear = vi.fn()
      render(
        <CurrentUserProvider value={{ user: currentUserFixture(), clear }}>
          <LogoutButton />
        </CurrentUserProvider>,
      )
      fireEvent.click(screen.getByRole('button'))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(message)
      expect(alert).not.toHaveTextContent('登出失敗')
      expect(clear).not.toHaveBeenCalled()
      await waitFor(() => expect(getMaintenanceState().active).toBe(true))
    },
  )

  it.each([MAINTENANCE, UPSTREAM])(
    '外觀設定 %s：說明原因並回復原設定',
    async (status, reason, message) => {
      stubProxy(status, reason)
      render(
        <AppearanceProvider initialAppearance="dark">
          <AppearanceSettings />
        </AppearanceProvider>,
      )
      fireEvent.click(screen.getByLabelText('淺色'))
      const feedback = await screen.findByText(message, { exact: false })
      expect(feedback).toHaveTextContent('已回復原設定')
      expect(feedback).not.toHaveTextContent('外觀儲存失敗')
      expect(screen.getByLabelText('深色')).toBeChecked()
      await waitFor(() => expect(getMaintenanceState().active).toBe(true))
    },
  )

  it.each([MAINTENANCE, UPSTREAM])(
    '首次設定 %s：設定密碼',
    async (status, reason, message) => {
      stubProxy(status, reason, (url) =>
        url.endsWith('/setup/status')
          ? Response.json({ setup_required: true })
          : null,
      )
      render(
        <MemoryRouter initialEntries={['/setup']}>
          <Routes>
            <Route path="/setup" element={<SetupPage />} />
          </Routes>
        </MemoryRouter>,
      )
      fireEvent.change(await screen.findByLabelText('首次登入碼'), {
        target: { value: 'code-123' },
      })
      fireEvent.click(screen.getByRole('button', { name: '下一步' }))
      fireEvent.change(await screen.findByLabelText('新密碼'), {
        target: { value: 'correct horse battery' },
      })
      fireEvent.change(screen.getByLabelText('再次輸入新密碼'), {
        target: { value: 'correct horse battery' },
      })
      fireEvent.click(screen.getByRole('button', { name: '設定密碼' }))
      expect(await screen.findByText(message)).toBeVisible()
      await waitFor(() => expect(getMaintenanceState().active).toBe(true))
    },
  )
})
