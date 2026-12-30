// 設定頁依郵件模式分流（AUT-R34、AUT-R59、AUT-R64）：
// off 與旗標載入失敗維持「現密碼＋新密碼」直接模式；dry-run／on 的
// 一般帳號改成寄信確認；臨時密碼狀態永遠是直接模式。

import { render, screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { DataMemoryRouter } from '../testing/DataMemoryRouter'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ChangePasswordPage from './ChangePasswordPage'
import { CurrentUserProvider } from './useCurrentUser'
import type { CurrentUser } from './api'
import { currentUserFixture } from '../testing/contractFixtures'
import {
  GENERIC_PROFILE_BODY,
  stubSupportBackend,
} from '../testing/supportBackend'

function renderSettings(user: CurrentUser) {
  return render(
    <DataMemoryRouter initialEntries={['/settings']}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <Routes>
          <Route path="/settings" element={<ChangePasswordPage />} />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

const enabled = {
  ...GENERIC_PROFILE_BODY,
  auth: { password_reset_enabled: true, mail_delivery_notice: null },
}

afterEach(() => vi.unstubAllGlobals())

describe('設定頁郵件模式分流', () => {
  it('一般帳號有信箱但郵件關閉：保留直接模式', async () => {
    stubSupportBackend({
      me: 'guest',
      profile: {
        ...GENERIC_PROFILE_BODY,
        auth: { password_reset_enabled: false, mail_delivery_notice: null },
      },
    })
    renderSettings(currentUserFixture({ has_field_access: true }))
    const current = await screen.findByLabelText('目前密碼')
    expect(current).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByLabelText('新密碼')).toHaveAttribute(
      'autocomplete',
      'new-password',
    )
    expect(screen.queryByText('登入信箱')).toBeNull()
    expect(screen.queryByRole('button', { name: '寄出確認連結' })).toBeNull()
    expect(screen.getByRole('button', { name: '變更密碼' })).toBeVisible()
    expect(document.querySelector('.bottom-bar')).toBeNull()
  })

  it('內建管理員在郵件開啟時仍使用直接改密碼', async () => {
    stubSupportBackend({ me: 'guest', profile: enabled })
    renderSettings(
      currentUserFixture({
        is_system: true,
        is_admin: true,
        email: null,
        has_field_access: true,
      }),
    )
    expect(await screen.findByLabelText('目前密碼')).toBeInTheDocument()
    expect(screen.getByLabelText('新密碼')).toHaveAttribute(
      'autocomplete',
      'new-password',
    )
    expect(screen.queryByText('登入信箱')).toBeNull()
    expect(screen.queryByRole('button', { name: '寄出確認連結' })).toBeNull()
    expect(document.querySelector('.bottom-bar')).toBeNull()
  })

  it('一般帳號沒有信箱但郵件開啟時仍使用直接改密碼', async () => {
    stubSupportBackend({ me: 'guest', profile: enabled })
    renderSettings(currentUserFixture({ email: null, has_field_access: true }))
    expect(await screen.findByLabelText('目前密碼')).toBeInTheDocument()
    expect(screen.getByLabelText('新密碼')).toHaveAttribute(
      'autocomplete',
      'new-password',
    )
    expect(screen.queryByText('登入信箱')).toBeNull()
    expect(screen.queryByRole('button', { name: '寄出確認連結' })).toBeNull()
    expect(document.querySelector('.bottom-bar')).toBeNull()
  })

  it('on：一般帳號看到登入信箱與寄信確認版，沒有新密碼欄', async () => {
    stubSupportBackend({ me: 'guest', profile: enabled })
    renderSettings(currentUserFixture({ has_field_access: true }))
    expect(
      await screen.findByRole('button', { name: '寄出確認連結' }),
    ).toBeInTheDocument()
    expect(screen.getByText('登入信箱')).toBeInTheDocument()
    expect(screen.queryByLabelText('新密碼')).toBeNull()
  })

  it('on 但是臨時密碼：維持直接模式', async () => {
    stubSupportBackend({ me: 'guest', profile: enabled })
    renderSettings(
      currentUserFixture({
        must_change_password: true,
        has_field_access: true,
      }),
    )
    expect(await screen.findByLabelText('臨時密碼')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '寄出確認連結' })).toBeNull()
  })
})
