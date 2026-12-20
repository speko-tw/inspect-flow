import { afterEach, describe, expect, it, vi } from 'vitest'

import { currentUserFixture } from '../testing/contractFixtures'
import { fetchCurrentUser, login } from './api'

const rights = { people: true, all_projects: false, templates: true }
const user = currentUserFixture({ management_rights: rights })

afterEach(() => vi.unstubAllGlobals())

describe('P2 auth management rights', () => {
  it('從 /auth/me 保留本人 management_rights 摘要', async () => {
    const fetchMock = vi.fn(async () => Response.json(user))
    vi.stubGlobal('fetch', fetchMock)

    const current = await fetchCurrentUser()

    expect(current?.management_rights).toEqual(rights)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/auth/me',
      expect.objectContaining({ credentials: 'same-origin' }),
    )
  })

  it('登入保留 P2 摘要且 request body 不改', async () => {
    const fetchMock = vi.fn(async () => Response.json(user))
    vi.stubGlobal('fetch', fetchMock)

    const current = await login('alex', 'password')

    expect(current.management_rights).toEqual(rights)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/auth/login',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ login: 'alex', password: 'password' }),
      }),
    )
  })
})
