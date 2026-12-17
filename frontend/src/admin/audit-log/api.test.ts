import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  auditLogOperatorFixture,
  auditLogOperatorPageFixture,
} from '../../testing/contractFixtures'
import { listAuditLogOperators, type AuditLogFilters } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('稽核操作者摘要 API', () => {
  it('以唯讀 GET 傳送與明細一致的篩選及 cursor', async () => {
    const responseBody = auditLogOperatorPageFixture({
      items: [
        auditLogOperatorFixture({
          actor_id: 'actor-1',
          actor_snapshot: '事件當時姓名',
          username: null,
          is_deleted: true,
          count: 2,
        }),
      ],
    })
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(input).toBeTruthy()
        expect(init?.method).toBeUndefined()
        return Response.json(responseBody)
      },
    )
    vi.stubGlobal('fetch', fetcher)
    const filters: AuditLogFilters = {
      project_id: 'project-1',
      actor_id: '',
      from: '2026-10-01T00:00:00Z',
      to: '2026-11-01T00:00:00Z',
      event_type: 'project.created',
    }

    await expect(listAuditLogOperators(filters, 'page-2')).resolves.toEqual(
      responseBody,
    )
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [input, init] = fetcher.mock.calls[0]
    const url = new URL(String(input), 'http://localhost')
    expect(url.pathname).toBe('/api/v1/audit-logs/operators')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: '50',
      project_id: 'project-1',
      from: '2026-10-01T00:00:00Z',
      to: '2026-11-01T00:00:00Z',
      event_type: 'project.created',
      cursor: 'page-2',
    })
    expect(init?.method).toBeUndefined()
  })
})
