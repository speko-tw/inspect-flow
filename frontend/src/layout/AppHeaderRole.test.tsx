// SHT-R90：頁首角色在專案內是「這個專案」的角色，專案外才是最高角色。

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../auth/useCurrentUser'
import { currentUserFixture } from '../testing/contractFixtures'
import AppHeader from './AppHeader'

const mocks = vi.hoisted(() => ({ listMyProjects: vi.fn() }))
vi.mock('../projects/myProjects', () => ({
  listMyProjects: mocks.listMyProjects,
}))

const PROJECTS = [
  { id: 'project-m', role_id: 'manager' },
  { id: 'project-v', role_id: 'viewer' },
]
// 同一個人：一個專案是專案經理，另一個只是查閱人員。
const USER = currentUserFixture({
  has_project_access: true,
  project_roles: ['manager', 'viewer'],
})

function renderAt(path: string, user = USER) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CurrentUserProvider value={{ user, clear: vi.fn() }}>
        <AppHeader navItems={[]} navLabel="全站導覽" user={user} />
      </CurrentUserProvider>
    </MemoryRouter>,
  )
}

const role = () => document.querySelector('.app-header-role')

describe('頁首角色名稱依所在位置而定', () => {
  it('個人選單頂端也有角色名稱（手機與平板頁首放不下）', async () => {
    mocks.listMyProjects.mockResolvedValue(PROJECTS)
    renderAt('/projects/project-v')
    await waitFor(() => expect(role()).toHaveTextContent('專案查閱人員'))
    fireEvent.click(document.querySelector('.app-header-personal-trigger')!)
    const menu = screen.getByRole('group', { name: '個人選單' })
    expect(menu.firstElementChild).toHaveTextContent('專案查閱人員')
    expect(menu.firstElementChild?.tagName).toBe('P')
  })

  beforeEach(() => {
    mocks.listMyProjects.mockReset()
    mocks.listMyProjects.mockResolvedValue(PROJECTS)
  })

  it('專案外顯示最高角色，不讀專案清單', () => {
    renderAt('/projects')
    expect(role()).toHaveTextContent('專案經理（工地經理）')
    expect(mocks.listMyProjects).not.toHaveBeenCalled()
  })

  it('在只當查閱人員的專案裡顯示專案查閱人員', async () => {
    renderAt('/projects/project-v/sheets')
    await waitFor(() => expect(role()).toHaveTextContent('專案查閱人員'))
    expect(screen.queryByText('專案經理（工地經理）')).toBeNull()
  })

  it('在擔任專案經理的專案裡顯示專案經理', async () => {
    renderAt('/projects/project-m')
    await waitFor(() =>
      expect(role()).toHaveTextContent('專案經理（工地經理）'),
    )
  })

  it('專案角色還沒讀到時不先顯示最高角色', () => {
    mocks.listMyProjects.mockReturnValue(new Promise(() => {}))
    renderAt('/projects/project-v')
    expect(role()).toBeNull()
  })

  it('不是成員或讀取失敗時不顯示角色', async () => {
    renderAt('/projects/other-project')
    await waitFor(() => expect(mocks.listMyProjects).toHaveBeenCalled())
    expect(role()).toBeNull()
    mocks.listMyProjects.mockRejectedValue(new Error('offline'))
    renderAt('/projects/project-v')
    await waitFor(() => expect(mocks.listMyProjects).toHaveBeenCalledTimes(2))
  })

  it('新增專案、專案管理頁不是專案內，顯示最高角色', () => {
    renderAt('/projects/new')
    expect(role()).toHaveTextContent('專案經理（工地經理）')
    expect(mocks.listMyProjects).not.toHaveBeenCalled()
  })
})
