import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../../http'
import {
  createKeyKeeper,
  createReportBatch,
  CreateUncertainError,
  getReportSheets,
  previewBatch,
} from './sourceApi'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function stubFetch(handler: typeof fetch) {
  const fetchMock = vi.fn(handler)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('getReportSheets', () => {
  it('只送有值的篩選，空字串不帶', async () => {
    const fetchMock = stubFetch(async () => Response.json({ items: [] }))
    await getReportSheets('p1', {
      inspection_type: 'TEST',
      system_name: '',
      in_report: 'NONE',
      inspection_date_from: '2026-12-01',
    })
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toContain('/projects/p1/report-preview/sources?')
    expect(url).toContain('inspection_type=TEST')
    expect(url).toContain('in_report=NONE')
    expect(url).toContain('inspection_date_from=2026-12-01')
    expect(url).not.toContain('system_name')
  })

  it('沒有篩選時不加問號', async () => {
    const fetchMock = stubFetch(async () => Response.json({ items: [] }))
    await getReportSheets('p1', {})
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/sources$/)
  })
})

describe('previewBatch', () => {
  it('以 dry_run 送出，不帶冪等鍵', async () => {
    const fetchMock = stubFetch(async () => Response.json({ groups: [] }))
    await previewBatch('p1', ['a', 'b'], ['system', 'type'])
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(JSON.parse(String(init.body))).toEqual({
      task_ids: ['a', 'b'],
      group_by: ['system', 'type'],
      dry_run: true,
    })
    expect(
      (init.headers as Record<string, string>)['Idempotency-Key'],
    ).toBeUndefined()
  })
})

describe('createReportBatch', () => {
  const body = { taskIds: ['a'], groupBy: [] as ('system' | 'type')[] }

  it('帶冪等鍵與選取，回傳分組', async () => {
    const fetchMock = stubFetch(async () =>
      Response.json({
        groups: [{ report_id: 'r1', task_ids: ['a'] }],
        warnings: [],
      }),
    )
    const result = await createReportBatch('p1', body, 'key-1')
    expect(result.groups[0].report_id).toBe('r1')
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
      'key-1',
    )
  })

  it('選定的樣板版本送進同一支建立 API', async () => {
    const fetchMock = stubFetch(async () =>
      Response.json({ groups: [], warnings: [] }),
    )
    await createReportBatch(
      'p1',
      { ...body, templateVersionId: 'version-1' },
      'k',
    )
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(JSON.parse(String(init.body)).template_version_id).toBe('version-1')
  })

  it('伺服器的錯誤原樣丟出，不當成還不確定', async () => {
    stubFetch(async () =>
      Response.json(
        { error: { code: 'report.batch_too_large' } },
        { status: 422 },
      ),
    )
    await expect(createReportBatch('p1', body, 'k')).rejects.toBeInstanceOf(
      HttpError,
    )
  })

  it('斷線算還不確定：請求可能已送到', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(createReportBatch('p1', body, 'k')).rejects.toMatchObject({
      name: 'CreateUncertainError',
      reason: 'network',
    })
  })

  it('逾時算還不確定', async () => {
    vi.useFakeTimers()
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
    )
    const pending = createReportBatch('p1', body, 'k', 1000)
    const caught = pending.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1001)
    const error = await caught
    expect(error).toBeInstanceOf(CreateUncertainError)
    expect((error as CreateUncertainError).reason).toBe('timeout')
  })
})

describe('createKeyKeeper', () => {
  it('同一組選取拿同一把，順序不同也一樣', () => {
    let n = 0
    const keeper = createKeyKeeper(() => `k${++n}`)
    const first = keeper.keyFor(['b', 'a'], ['system', 'type'])
    expect(keeper.keyFor(['a', 'b'], ['system', 'type'])).toBe(first)
    expect(n).toBe(1)
  })

  it('選取或分組方式一變就換新的', () => {
    let n = 0
    const keeper = createKeyKeeper(() => `k${++n}`)
    const first = keeper.keyFor(['a'], [])
    expect(keeper.keyFor(['a', 'b'], [])).not.toBe(first)
    expect(keeper.keyFor(['a', 'b'], ['system', 'type'])).toBe('k3')
  })

  it('成功後再選一樣的單，是新的一件事', () => {
    let n = 0
    const keeper = createKeyKeeper(() => `k${++n}`)
    const first = keeper.keyFor(['a'], [])
    keeper.done()
    expect(keeper.keyFor(['a'], [])).not.toBe(first)
  })
})
