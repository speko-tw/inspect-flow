import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import type { CurrentUser } from '../auth/api'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import {
  PeopleCompanyTabs,
  type PeopleCompanySection,
} from './PeopleCompanyTabs'

const baseUser = {
  id: 'u1',
  username: 'tester',
  is_admin: false,
  management_rights: { people: false, all_projects: false, templates: false },
} as CurrentUser

function renderTabs(
  user: Partial<CurrentUser>,
  active: PeopleCompanySection = 'people',
  peopleTo?: string,
) {
  return render(
    <MemoryRouter>
      <CurrentUserProvider
        value={{ user: { ...baseUser, ...user }, clear: vi.fn() }}
      >
        <PeopleCompanyTabs active={active} peopleTo={peopleTo} />
      </CurrentUserProvider>
    </MemoryRouter>,
  )
}

describe('PeopleCompanyTabs', () => {
  it('Admin 看到人員、公司、專案角色三個頁籤', () => {
    renderTabs({ is_admin: true })
    const nav = screen.getByRole('navigation', { name: '人員與公司管理' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/accounts', '/companies', '/roles'])
  })

  it.each([
    ['people', '人員'],
    ['companies', '公司'],
    ['roles', '專案角色'],
  ] as const)('目前區段 %s 只有「%s」標 aria-current', (active, label) => {
    renderTabs({ is_admin: true }, active)
    const current = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual([label])
  })

  it('P2 people manager 看到人員與公司，但沒有專案角色', () => {
    renderTabs({
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    })
    const nav = screen.getByRole('navigation', { name: '人員與公司管理' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/accounts', '/companies'])
  })

  it('人員頁籤可帶入搜尋條件，其他頁籤不變', () => {
    renderTabs({ is_admin: true }, 'people', '/accounts?q=anna')
    expect(screen.getByRole('link', { name: '人員' })).toHaveAttribute(
      'href',
      '/accounts?q=anna',
    )
    expect(screen.getByRole('link', { name: '公司' })).toHaveAttribute(
      'href',
      '/companies',
    )
  })

  // P2 權限不由舊委派碼推導；
  // 只有一個頁籤時整條不顯示。
  it('舊委派人員碼不顯示 P2 管理頁籤', () => {
    renderTabs({ delegated_modules: ['template.manage'] })
    expect(
      screen.queryByRole('navigation', { name: '人員與公司管理' }),
    ).toBeNull()
  })

  it('沒有任何管理權的帳號不渲染', () => {
    renderTabs({})
    expect(screen.queryByRole('link')).toBeNull()
  })
})
