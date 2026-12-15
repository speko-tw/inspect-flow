import { afterEach, expect, it, vi } from 'vitest'

import { ManagementApiError } from '../admin/api'
import { listMyProjects } from './myProjects'

afterEach(() => vi.unstubAllGlobals())

it('保留 GET /me/projects 的管理 API 403 錯誤契約', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    Response.json(
      {
        error: {
          code: 'permission.denied',
          details: { reason: 'project membership required' },
        },
      },
      { status: 403 },
    ),
  )
  vi.stubGlobal('fetch', fetchMock)

  const error = await listMyProjects().catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(ManagementApiError)
  expect(error).toMatchObject({
    status: 403,
    code: 'permission.denied',
    details: { reason: 'project membership required' },
  })
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/v1/me/projects',
    expect.objectContaining({ credentials: 'same-origin' }),
  )
})
