import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { PeopleCreatedCompletion } from './PeopleCreatedCompletion'

const created = {
  id: 'new-person',
  username: 'new.person',
  name_zh: '新進人員',
}

const project = {
  id: 'project-1',
  project_code: 'DEMO-A',
  name: '示範專案',
}

const roles = [
  {
    id: 'role-1',
    name: '專案查閱人員',
    permission_codes: ['project.read'],
    is_external_allowed: true,
  },
]

function renderCompletion({
  isAdmin = true,
  canManageProject = false,
  onJoined = vi.fn(),
}: {
  isAdmin?: boolean
  canManageProject?: boolean
  onJoined?: () => void
} = {}) {
  return {
    onJoined,
    ...render(
      <CurrentUserProvider
        value={{
          user: currentUserFixture({
            is_admin: isAdmin,
            can_manage_project_planning_or_members: canManageProject,
            management_rights: {
              people: true,
              all_projects: false,
              templates: false,
            },
          }),
          clear: vi.fn(),
        }}
      >
        <PeopleCreatedCompletion created={created} onJoined={onJoined} />
      </CurrentUserProvider>,
    ),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('PeopleCreatedCompletion', () => {
  it('受限併發載入專案角色，不同時發出超過四個請求', async () => {
    const projects = Array.from({ length: 9 }, (_, index) => ({
      id: `project-${index}`,
      project_code: `DEMO-${index}`,
      name: `示範專案${index}`,
    }))
    const releases: Array<() => void> = []
    let active = 0
    let peak = 0
    let issued = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const pathname = new URL(String(input), 'http://testserver').pathname
        if (pathname === '/api/v1/me/projects') return Response.json(projects)
        if (pathname.endsWith('/assignable-roles')) {
          issued += 1
          active += 1
          peak = Math.max(peak, active)
          return new Promise<Response>((resolve) => {
            releases.push(() => {
              active -= 1
              resolve(Response.json({ items: roles, next_cursor: null }))
            })
          })
        }
        return Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      }),
    )
    renderCompletion({ isAdmin: false, canManageProject: true })

    await waitFor(() => expect(issued).toBe(4))
    expect(active).toBe(4)
    for (let completed = 1; completed <= projects.length; completed += 1) {
      releases.shift()?.()
      await waitFor(() =>
        expect(issued).toBe(Math.min(completed + 3, projects.length)),
      )
    }
    expect(peak).toBe(4)
    expect(
      await screen.findByRole('option', { name: /DEMO-8/ }),
    ).toBeInTheDocument()
  })

  it('Admin 選正式專案角色並以新建人員 ID 呼叫成員 API', async () => {
    const calls: Array<{ path: string; method: string; body?: unknown }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://testserver')
        calls.push({
          path: url.pathname,
          method: init?.method ?? 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        })
        if (url.pathname === '/api/v1/projects')
          return Response.json({ items: [project], next_cursor: null })
        if (url.pathname === '/api/v1/projects/project-1/assignable-roles')
          return Response.json({ items: roles, next_cursor: null })
        if (
          url.pathname === '/api/v1/projects/project-1/members' &&
          init?.method === 'POST'
        )
          return Response.json({
            id: 'member-1',
            user_id: created.id,
            username: created.username,
            role_ids: ['role-1'],
          })
        return Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      }),
    )
    const { onJoined } = renderCompletion()

    fireEvent.change(await screen.findByLabelText('專案'), {
      target: { value: project.id },
    })
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '專案查閱人員' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '加入專案' }))

    expect(await screen.findByText('已加入「示範專案」。')).toBeVisible()
    expect(onJoined).toHaveBeenCalledOnce()
    expect(calls).toContainEqual({
      path: '/api/v1/projects/project-1/members',
      method: 'POST',
      body: { user_id: created.id, role_ids: ['role-1'] },
    })
    expect(calls.some((call) => call.path === '/api/v1/me/projects')).toBe(
      false,
    )
  })

  it('people-only 只探查本人可見專案，並由角色端點剔除沒有成員權限的項目', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://testserver')
        calls.push(url.pathname)
        if (url.pathname === '/api/v1/me/projects')
          return Response.json([
            project,
            {
              id: 'project-read-only',
              project_code: 'DEMO-R',
              name: '只讀專案',
            },
          ])
        if (url.pathname === '/api/v1/projects/project-1/assignable-roles')
          return Response.json({ items: roles, next_cursor: null })
        if (
          url.pathname ===
          '/api/v1/projects/project-read-only/assignable-roles'
        )
          return Response.json(
            { error: { code: 'permission.denied' } },
            { status: 403 },
          )
        return Response.json(
          { error: { code: 'resource.not_found' } },
          { status: 404 },
        )
      }),
    )
    renderCompletion({ isAdmin: false, canManageProject: true })

    const select = await screen.findByLabelText('專案')
    expect(
      screen.getByRole('option', { name: /示範專案/ }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /只讀專案/ })).toBeNull()
    expect(calls).not.toContain('/api/v1/projects')
    expect(calls).toContain('/api/v1/me/projects')
    expect(calls).toContain(
      '/api/v1/projects/project-read-only/assignable-roles',
    )
    expect(select).toBeEnabled()
  })

  it('people-only 沒有專案管理權時不讀取專案名錄並顯示聯絡專案經理提示', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    renderCompletion({ isAdmin: false, canManageProject: false })

    expect(
      await screen.findByText(
        '目前沒有你可管理成員的專案，請專案經理將新人加入專案。',
      ),
    ).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
