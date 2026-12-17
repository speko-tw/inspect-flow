import { beforeEach, describe, expect, it, vi } from 'vitest'

const requestMock = vi.hoisted(() => vi.fn())

vi.mock('../http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../http')>()
  return { ...actual, request: requestMock }
})

import {
  getUserManagementRights,
  listUsersPage,
  setUserManagementRights,
} from './api'

describe('listUsersPage filters', () => {
  beforeEach(() => requestMock.mockReset().mockResolvedValue({ items: [] }))

  it('serializes status, company, no-project and cursor filters', async () => {
    await listUsersPage({
      q: 'ana',
      company_id: 'company-1',
      is_active: false,
      without_projects: true,
      cursor: 'cursor-2',
    })
    const path = requestMock.mock.calls[0][0] as string
    const params = new URLSearchParams(path.slice(path.indexOf('?') + 1))
    expect(params.get('q')).toBe('ana')
    expect(params.get('company_id')).toBe('company-1')
    expect(params.get('is_active')).toBe('false')
    expect(params.get('without_projects')).toBe('true')
    expect(params.get('cursor')).toBe('cursor-2')
  })

  it('uses the management-rights resource and flat PUT body', async () => {
    requestMock.mockResolvedValue({
      user_id: 'person-1',
      management_rights: {
        people: true,
        all_projects: false,
        templates: false,
      },
    })
    await getUserManagementRights('person-1')
    expect(requestMock.mock.calls.at(-1)?.[0]).toBe(
      '/users/person-1/management-rights',
    )

    const rights = { people: false, all_projects: true, templates: false }
    await setUserManagementRights('person-1', rights)
    expect(requestMock.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      '/users/person-1/management-rights',
      { method: 'PUT', body: JSON.stringify(rights) },
    ])
  })
})
