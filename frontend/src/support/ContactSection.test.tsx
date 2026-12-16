// 區塊 ① 的系統管理員連結（SUP-R07、R08）：只在〈維護支援窗口資料〉
// 手冊頁存在、且目前是系統管理員時顯示。

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'

import {
  FULL_PROFILE_BODY,
  GENERIC_PROFILE_BODY,
} from '../testing/supportBackend'
import ContactSection from './ContactSection'

function renderSection(options: {
  empty: boolean
  isAdmin: boolean
  hasAdminManual: boolean
}) {
  return render(
    <MemoryRouter>
      <ContactSection
        hasAdminManual={options.hasAdminManual}
        isAdmin={options.isAdmin}
        onReport={() => {}}
        onRetry={() => {}}
        state={{
          profile: options.empty ? GENERIC_PROFILE_BODY : FULL_PROFILE_BODY,
          status: 'ready',
        }}
      />
    </MemoryRouter>,
  )
}

describe('區塊 ① 的系統管理員連結', () => {
  it.each([[true], [false]])(
    '有窗口資料（空：%s 之外）時，只有管理員且頁面存在才顯示連結',
    (empty) => {
      const { unmount } = renderSection({
        empty,
        isAdmin: true,
        hasAdminManual: true,
      })
      expect(
        screen.getByRole('link', { name: '維護支援窗口資料' }),
      ).toHaveAttribute('href', '/support/manual/admin-support-contacts')
      unmount()

      renderSection({ empty, isAdmin: true, hasAdminManual: false })
      expect(
        screen.queryByRole('link', { name: '維護支援窗口資料' }),
      ).toBeNull()
    },
  )

  it('管理員連結保留來源頁 state', () => {
    function Probe() {
      const location = useLocation()
      return <p data-testid="probe">{JSON.stringify(location.state)}</p>
    }
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/support', state: { from: '/tasks' } }]}
      >
        <ContactSection
          hasAdminManual
          isAdmin
          onReport={() => {}}
          onRetry={() => {}}
          state={{ profile: FULL_PROFILE_BODY, status: 'ready' }}
        />
        <Probe />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('link', { name: '維護支援窗口資料' }))
    expect(screen.getByTestId('probe')).toHaveTextContent('{"from":"/tasks"}')
  })

  it('一般使用者即使頁面存在也不顯示', () => {
    renderSection({ empty: false, isAdmin: false, hasAdminManual: true })
    expect(screen.queryByRole('link', { name: '維護支援窗口資料' })).toBeNull()
  })
})
