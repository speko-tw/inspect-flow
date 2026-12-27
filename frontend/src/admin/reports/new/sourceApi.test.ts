import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { markSignedOut } from '../../../auth/sessionMemory'
import { HttpError } from '../../../http'
import { clearAllAttempts, forgetAttemptMemory } from './attemptStorage'
import {
  createAttemptLedger,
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

describe('createAttemptLedger：冪等鍵登記簿', () => {
  const content = (ids: string[], extra = {}) => ({
    taskIds: ids,
    groupBy: [] as ('system' | 'type')[],
    ...extra,
  })

  beforeEach(() => {
    clearAllAttempts()
    sessionStorage.clear()
  })

  it('同一件事拿同一把，單的順序不同也一樣', () => {
    let n = 0
    const ledger = createAttemptLedger('u1', 'p1', () => `k${++n}`)
    const first = ledger.begin(content(['b', 'a']))
    expect(ledger.begin(content(['a', 'b']))).toBe(first)
    expect(n).toBe(1)
  })

  it('改選又改回來，還是原本那把，不會多做一份', () => {
    let n = 0
    const ledger = createAttemptLedger('u1', 'p1', () => `k${++n}`)
    const first = ledger.begin(content(['a']))
    const other = ledger.begin(content(['a', 'b']))
    expect(other).not.toBe(first)
    expect(ledger.begin(content(['a']))).toBe(first)
  })

  it('樣板或分組方式不同就是另一件事', () => {
    let n = 0
    const ledger = createAttemptLedger('u1', 'p1', () => `k${++n}`)
    const first = ledger.begin(content(['a']))
    expect(ledger.begin(content(['a'], { templateVersionId: 'v2' }))).not.toBe(
      first,
    )
    expect(
      ledger.begin({ taskIds: ['a'], groupBy: ['system', 'type'] }),
    ).not.toBe(first)
  })

  it('有確定結果後清掉，之後再選一樣的單是新的一件事', () => {
    let n = 0
    const ledger = createAttemptLedger('u1', 'p1', () => `k${++n}`)
    const first = ledger.begin(content(['a']))
    ledger.resolve(content(['a']))
    expect(ledger.pending()).toEqual([])
    expect(ledger.begin(content(['a']))).not.toBe(first)
  })

  it('重新整理（記憶體消失）後，結果不明的鍵與內容還在', () => {
    const before = createAttemptLedger('u1', 'p1', () => 'k1')
    before.begin(content(['a', 'b'], { templateVersionId: 'v1' }))
    forgetAttemptMemory()
    const after = createAttemptLedger('u1', 'p1', () => 'k2')
    expect(after.pending()).toMatchObject([
      { key: 'k1', taskIds: ['a', 'b'], templateVersionId: 'v1' },
    ])
    expect(after.begin(content(['a', 'b'], { templateVersionId: 'v1' }))).toBe(
      'k1',
    )
  })

  it('依使用者與專案隔離', () => {
    createAttemptLedger('u1', 'p1', () => 'k1').begin(content(['a']))
    expect(createAttemptLedger('u2', 'p1').pending()).toEqual([])
    expect(createAttemptLedger('u1', 'p2').pending()).toEqual([])
  })

  it('超過一天就失效，登出就清掉', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 27, 9))
    const ledger = createAttemptLedger('u1', 'p1', () => 'k1')
    ledger.begin(content(['a']))
    vi.setSystemTime(new Date(2026, 11, 28, 9, 1))
    expect(ledger.pending()).toEqual([])
    vi.setSystemTime(new Date(2026, 11, 28, 9, 2))
    ledger.begin(content(['a']))
    markSignedOut()
    expect(ledger.pending()).toEqual([])
  })

  it('新請求不能延長舊請求的一天期限，重載仍逐筆到期', () => {
    vi.useFakeTimers()
    const start = new Date('2026-12-27T00:00:00Z').getTime()
    vi.setSystemTime(start)
    let n = 0
    const ledger = createAttemptLedger('u1', 'p1', () => `k${++n}`)
    const first = ledger.begin(content(['a']))
    vi.setSystemTime(start + 23 * 60 * 60 * 1000)
    const second = ledger.begin(content(['b']))
    vi.setSystemTime(start + 24 * 60 * 60 * 1000)
    forgetAttemptMemory()
    const restored = createAttemptLedger('u1', 'p1', () => `k${++n}`)
    expect(restored.pending().map((entry) => entry.key)).toEqual([second])
    expect(restored.begin(content(['a']))).not.toBe(first)
  })

  it('瀏覽器不讓存時退回記憶體，本次開啟期間仍用同一把', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const ledger = createAttemptLedger('u1', 'p1', () => 'k1')
    expect(ledger.begin(content(['a']))).toBe('k1')
    expect(ledger.begin(content(['a']))).toBe('k1')
    vi.restoreAllMocks()
  })
})
