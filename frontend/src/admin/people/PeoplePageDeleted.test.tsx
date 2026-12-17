import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import PeoplePage, { AccountCreationProvider } from './PeoplePage'

describe('PeoplePage deleted person route', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps return navigation and hides deleted identity and operations', async () => {
    const calls: string[] = []
    const deletedUser = {
      id: 'deleted-user',
      username: 'private.username',
      email: 'private@example.test',
      name_zh: '已刪除的私密姓名',
      name_en: null,
      company_id: 'company-secret',
      company_name: '私密公司',
      department: '私密部門',
      location: null,
      employee_no: null,
      extension_1: null,
      extension_2: null,
      mobile: null,
      line_id: null,
      wechat_id: null,
      responsibilities: null,
      auth_source: 'local',
      is_active: false,
      is_admin: false,
      is_system: false,
      deleted_at: '2026-12-01T00:00:00Z',
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://testserver')
        calls.push(path.pathname)
        if (path.pathname === '/api/v1/users') {
          return Response.json({
            items: [deletedUser],
            next_cursor: null,
            counts: { all: 1, active: 0, inactive: 0, deleted: 1 },
          })
        }
        if (path.pathname === '/api/v1/users/deleted-user') {
          return Response.json(deletedUser)
        }
        return Response.json({ items: [] })
      }),
    )

    render(
      <DataMemoryRouter initialEntries={['/accounts/deleted-user']}>
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ is_admin: true }),
            clear: vi.fn(),
          }}
        >
          <AccountCreationProvider>
            <PeoplePage onTemporaryPassword={vi.fn()} />
          </AccountCreationProvider>
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )

    expect(
      await screen.findByRole('heading', { name: '已刪除人員' }),
    ).toBeVisible()
    expect(
      screen.getByText('個人資料不再顯示；既有工程紀錄仍會保留。'),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: '返回人員清單' })).toHaveAttribute(
      'href',
      '/accounts',
    )
    expect(screen.queryByText('private.username')).toBeNull()
    expect(screen.queryByText('private@example.test')).toBeNull()
    expect(screen.queryByText('已刪除的私密姓名')).toBeNull()
    expect(screen.queryByText('私密公司')).toBeNull()
    expect(screen.queryByText('私密部門')).toBeNull()
    expect(screen.queryByRole('button', { name: '修改基本資料' })).toBeNull()
    expect(screen.queryByRole('button', { name: '修改公司連結' })).toBeNull()
    expect(screen.queryByRole('button', { name: '啟用帳號' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
    expect(screen.queryByRole('button', { name: /刪除/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: '管理權' })).toBeNull()
    expect(
      screen.queryByRole('heading', { name: '參與專案與角色' }),
    ).toBeNull()
    expect(calls).not.toContain('/api/v1/users/deleted-user/management-rights')
    expect(calls).not.toContain(
      '/api/v1/users/deleted-user/participating-projects',
    )
    expect(calls).not.toContain(
      '/api/v1/users/deleted-user/temporary-password',
    )
  })
})
