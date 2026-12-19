import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import type { MemberCandidate } from './api'
import { ProjectCreationForm } from './ProjectCreationForm'

const api = vi.hoisted(() => ({
  createProject: vi.fn(),
  listCompanyRoles: vi.fn(),
  searchManagerCandidates: vi.fn(),
}))

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  createProject: api.createProject,
  listCompanyRoles: api.listCompanyRoles,
  searchManagerCandidates: api.searchManagerCandidates,
}))

function person(username: string, name: string): MemberCandidate {
  return {
    id: `id-${username}`,
    username,
    name_zh: name,
    company_name: null,
  }
}

function renderForm() {
  return render(
    <DataMemoryRouter initialEntries={['/projects/new']}>
      <CurrentUserProvider
        value={{
          user: currentUserFixture({ can_create_project: true }),
          clear: vi.fn(),
        }}
      >
        <Routes>
          <Route
            element={
              <ProjectCreationForm
                isAdmin
                onCancel={vi.fn()}
                onCreated={vi.fn()}
              />
            }
            path="/projects/new"
          />
        </Routes>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

async function search(keyword: string) {
  fireEvent.change(await screen.findByLabelText('搜尋人員'), {
    target: { value: keyword },
  })
}

describe('新增專案表單的專案經理搜尋', () => {
  afterEach(() => vi.clearAllMocks())

  it('輸入至少 2 個字才查，結果列進選單', async () => {
    api.listCompanyRoles.mockResolvedValue([])
    api.searchManagerCandidates.mockResolvedValue({
      items: [person('anna', '鄧安娜'), person('annie', '林安妮')],
      hasMore: false,
    })
    renderForm()

    await search('a')
    expect(
      await screen.findByText('輸入至少 2 個字後顯示符合的人員。'),
    ).toBeVisible()
    expect(api.searchManagerCandidates).not.toHaveBeenCalled()

    await search('an')
    await waitFor(() =>
      expect(api.searchManagerCandidates).toHaveBeenCalledWith('an'),
    )
    const select = screen.getByRole('combobox', { name: /專案經理/ })
    await waitFor(() =>
      expect(
        [...(select as HTMLSelectElement).options].map((o) => o.value),
      ).toContain('id-anna'),
    )
    expect(
      screen.queryByText(/只列出前 20 位，請輸入更多字縮小範圍/),
    ).toBeNull()
  })

  it('還有更多人時提示輸入更多字縮小範圍', async () => {
    api.listCompanyRoles.mockResolvedValue([])
    api.searchManagerCandidates.mockResolvedValue({
      items: [person('anna', '鄧安娜')],
      hasMore: true,
    })
    renderForm()

    await search('an')
    expect(
      await screen.findByText('只列出前 20 位，請輸入更多字縮小範圍。'),
    ).toBeVisible()
  })

  it('在搜尋框按 Enter 不會送出整張新增專案表單', async () => {
    api.listCompanyRoles.mockResolvedValue([])
    api.searchManagerCandidates.mockResolvedValue({
      items: [person('anna', '鄧安娜')],
      hasMore: false,
    })
    renderForm()
    const input = await screen.findByLabelText('搜尋人員')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '新增專案' })).toBeEnabled(),
    )
    // fireEvent 回傳 false 代表預設動作（隱含送出）被取消。
    const notPrevented = fireEvent.keyDown(input, {
      key: 'Enter',
      code: 'Enter',
    })
    expect(notPrevented).toBe(false)
    expect(api.createProject).not.toHaveBeenCalled()
  })
})
