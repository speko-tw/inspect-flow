import { beforeEach, describe, expect, it, vi } from 'vitest'

import { request } from '../../http'
import { getReportPreviewSources } from './api'

vi.mock('../../http', () => ({ request: vi.fn() }))

describe('getReportPreviewSources', () => {
  beforeEach(() => vi.mocked(request).mockReset())

  it('turns selected calendar dates into inclusive UTC day boundaries', async () => {
    const signal = new AbortController().signal
    vi.mocked(request).mockResolvedValue({ items: [] })

    await getReportPreviewSources(
      'project-1',
      {
        completed_from: '2026-11-30',
        completed_to: '2026-11-30',
      },
      signal,
    )

    const [path, init] = vi.mocked(request).mock.calls[0]!
    const params = new URL(path, 'https://test.invalid').searchParams
    expect(params.get('completed_from')).toBe('2026-11-30T00:00:00Z')
    expect(params.get('completed_to')).toBe('2026-11-30T23:59:59.999999Z')
    expect(init).toEqual({ signal })
  })
})
