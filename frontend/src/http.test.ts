import { afterEach, describe, expect, it, vi } from 'vitest'

import { ManagementApiError } from './admin/api'
import { ProjectTemplatesApiError } from './admin/projects/projectTemplatesApi'
import { FieldApiError } from './field/api'
import {
  collectPages,
  errorDetailStrings,
  FORBIDDEN_MESSAGE,
  GENERIC_FAILURE_MESSAGE,
  HttpError,
  HttpTimeoutError,
  RequestTimeoutError,
  httpErrorMessage,
  isForbidden,
  isNotFound,
  listAllPages,
  NETWORK_ERROR_MESSAGE,
  request,
  SERVER_ERROR_MESSAGE,
  SESSION_EXPIRED_MESSAGE,
} from './http'

afterEach(() => vi.unstubAllGlobals())

class CustomError extends HttpError {}

describe('request', () => {
  it('sends same-site JSON and returns the parsed body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      request('/things', { method: 'POST', body: '{}' }),
    ).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/things',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
      }),
    )
  })

  it('returns undefined for 204', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    )
    await expect(request('/things/1', { method: 'DELETE' })).resolves.toBe(
      undefined,
    )
  })

  it('throws the given class with status, code, and details', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: { code: 'x.conflict', details: ['a'] } },
            { status: 409 },
          ),
        ),
    )
    const error = await request('/things', undefined, CustomError).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(CustomError)
    expect(error).toBeInstanceOf(HttpError)
    expect(error).toMatchObject({
      status: 409,
      code: 'x.conflict',
      details: ['a'],
    })
  })

  it.each([
    ['management', ManagementApiError],
    ['field', FieldApiError],
    ['project templates', ProjectTemplatesApiError],
  ])(
    'attaches valid 422 fields to the %s error subclass',
    async (_name, ErrorClass) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json(
            {
              error: {
                code: 'request.validation_failed',
                fields: [{ path: '/items/1/name', code: 'field.required' }],
              },
            },
            { status: 422 },
          ),
        ),
      )

      const error = await request('/things', undefined, ErrorClass).catch(
        (caught: unknown) => caught,
      )
      expect(error).toBeInstanceOf(ErrorClass)
      expect(error).toMatchObject({
        code: 'request.validation_failed',
        fields: [{ path: '/items/1/name', code: 'field.required' }],
      })
    },
  )

  it.each([
    ['not an array', 'bad'],
    ['missing code', [{ path: '/name' }]],
    ['extra key', [{ path: '/name', code: 'field.required', value: 'x' }]],
    ['invalid pointer escape', [{ path: '/name~2', code: 'field.invalid' }]],
    [
      'too many entries',
      Array.from({ length: 101 }, () => ({
        path: '/name',
        code: 'field.invalid',
      })),
    ],
  ])('ignores malformed fields: %s', async (_name, fields) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: { code: 'request.validation_failed', fields } },
            { status: 422 },
          ),
        ),
    )
    const error = await request('/things').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'request.validation_failed' })
    expect(error).not.toHaveProperty('fields')
  })

  it('ignores fields outside 422 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(
          {
            error: {
              code: 'x.conflict',
              fields: [{ path: '/name', code: 'field.required' }],
            },
          },
          { status: 409 },
        ),
      ),
    )
    const error = await request('/things').catch((caught: unknown) => caught)
    expect(error).not.toHaveProperty('fields')
  })

  it('passes an integer Retry-After to the error as seconds', async () => {
    const respond = (retryAfter?: string) =>
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json(
            { error: { code: 'report.generation_busy' } },
            {
              status: 429,
              headers: retryAfter ? { 'Retry-After': retryAfter } : {},
            },
          ),
        ),
      )
    respond('15')
    await expect(request('/things')).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 15,
    })
    // 看不懂的格式與沒給的情況都不帶秒數。
    respond('Wed, 21 Oct 2026 07:28:00 GMT')
    expect(
      await request('/things').catch((caught: unknown) => caught),
    ).not.toHaveProperty('retryAfterSeconds')
    respond()
    expect(
      await request('/things').catch((caught: unknown) => caught),
    ).not.toHaveProperty('retryAfterSeconds')
  })

  it('reports a 200 response whose body is not JSON as an API error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>', { status: 200 })),
    )
    const error = await request('/things').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(HttpError)
    expect(httpErrorMessage(error)).toBe(GENERIC_FAILURE_MESSAGE)
  })

  it('keeps only the status when the error body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('boom', { status: 502 })),
    )
    const error = await request('/things').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 502, code: undefined })
  })
})

describe('request 的逾時（寫入結果不明）', () => {
  /** 永不回應、但會在 abort 時拒絕的 fetch，和瀏覽器的行為一致。 */
  function hangingFetch() {
    return vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
    )
  }

  it('寫入沒有在期限內回應：丟 HttpTimeoutError，標示結果不明', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', hangingFetch())
      const pending = request(
        '/x',
        { method: 'POST', body: '{}' },
        HttpError,
        { timeoutMs: 30_000 },
      ).catch((caught: unknown) => caught)
      await vi.advanceTimersByTimeAsync(30_000)
      const caught = await pending
      expect(caught).toBeInstanceOf(HttpTimeoutError)
      expect(caught).toBeInstanceOf(RequestTimeoutError)
      expect((caught as HttpTimeoutError).uncertain).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('讀取逾時不算結果不明', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', hangingFetch())
      const pending = request('/x', undefined, HttpError, {
        timeoutMs: 1000,
      }).catch((caught: unknown) => caught)
      await vi.advanceTimersByTimeAsync(1000)
      const caught = await pending
      expect(caught).toBeInstanceOf(HttpTimeoutError)
      expect(caught).toBeInstanceOf(RequestTimeoutError)
      expect((caught as HttpTimeoutError).uncertain).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  /** 標頭先到、本文只傳一半就停；abort 時本文串流報錯，和瀏覽器一致。 */
  function stalledBodyFetch(status: number) {
    return vi.fn<typeof fetch>(
      async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"ok"'))
              init?.signal?.addEventListener('abort', () =>
                controller.error(new DOMException('aborted', 'AbortError')),
              )
            },
          }),
          { status },
        ),
    )
  }

  it.each([
    ['成功回應', 200],
    ['錯誤回應', 500],
  ])(
    '標頭到了但%s本文停住：期限照樣生效，標示結果不明',
    async (_name, status) => {
      vi.useFakeTimers()
      try {
        vi.stubGlobal('fetch', stalledBodyFetch(status))
        const pending = request(
          '/x',
          { method: 'POST', body: '{}' },
          HttpError,
          {
            timeoutMs: 30_000,
          },
        ).catch((caught: unknown) => caught)
        await vi.advanceTimersByTimeAsync(30_000)
        const caught = await pending
        expect(caught).toBeInstanceOf(HttpTimeoutError)
        expect(caught).toBeInstanceOf(RequestTimeoutError)
        expect((caught as HttpTimeoutError).uncertain).toBe(true)
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('本文在期限內讀完：不受影響，計時器已清掉', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ ok: true })),
      )
      await expect(
        request('/x', { method: 'POST' }, HttpError, { timeoutMs: 30_000 }),
      ).resolves.toEqual({ ok: true })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('期限內回應就不受影響；沒給期限維持原行為', async () => {
    // 每次回新的 Response：本文只能讀一次。
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ ok: true }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      request('/x', { method: 'POST' }, HttpError, { timeoutMs: 30_000 }),
    ).resolves.toEqual({ ok: true })
    await expect(request('/x')).resolves.toEqual({ ok: true })
    expect(fetchMock.mock.calls[1]?.[1]?.signal).toBeUndefined()
  })

  it('一般網路錯誤照舊往外丟，不當成逾時', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(
      request('/x', { method: 'POST' }, HttpError, { timeoutMs: 30_000 }),
    ).rejects.toThrow('offline')
  })
})

describe('pagination', () => {
  it('collectPages follows next_cursor until it is null', async () => {
    const pages: Record<
      string,
      { items: number[]; next_cursor: string | null }
    > = {
      start: { items: [1, 2], next_cursor: 'b' },
      b: { items: [3], next_cursor: null },
    }
    const seen: Array<string | null> = []
    const items = await collectPages<number>(async (cursor) => {
      seen.push(cursor)
      return pages[cursor ?? 'start']
    })
    expect(items).toEqual([1, 2, 3])
    expect(seen).toEqual([null, 'b'])
  })

  it('listAllPages asks for 100 per page and passes extra params', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ items: ['a'], next_cursor: 'next' }),
      )
      .mockResolvedValueOnce(
        Response.json({ items: ['b'], next_cursor: null }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(listAllPages('/things', { q: 'x' })).resolves.toEqual([
      'a',
      'b',
    ])
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/things?limit=100&q=x')
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/v1/things?limit=100&q=x&cursor=next',
    )
  })
})

describe('isForbidden', () => {
  it('accepts 403 and permission.denied from any HttpError', () => {
    expect(isForbidden(new HttpError(403))).toBe(true)
    expect(isForbidden(new CustomError(422, 'permission.denied'))).toBe(true)
    expect(isForbidden(new HttpError(401))).toBe(false)
    expect(isForbidden(new Error('network'))).toBe(false)
    expect(isForbidden({ status: 403 })).toBe(false)
  })
})

describe('httpErrorMessage', () => {
  it.each([
    [
      'network failure',
      new TypeError('Failed to fetch'),
      NETWORK_ERROR_MESSAGE,
    ],
    ['401', new HttpError(401), SESSION_EXPIRED_MESSAGE],
    ['403', new HttpError(403), FORBIDDEN_MESSAGE],
    [
      'permission.denied',
      new HttpError(422, 'permission.denied'),
      FORBIDDEN_MESSAGE,
    ],
    ['500', new HttpError(500), SERVER_ERROR_MESSAGE],
    ['503', new HttpError(503), SERVER_ERROR_MESSAGE],
    ['422', new HttpError(422), GENERIC_FAILURE_MESSAGE],
    ['409', new HttpError(409), GENERIC_FAILURE_MESSAGE],
  ])('maps %s to a shared message', (_name, error, message) => {
    expect(httpErrorMessage(error)).toBe(message)
  })

  it('lets a page override codes and the fallback only', () => {
    const options = {
      codes: { 'x.special': '特例' },
      fallback: '頁面自己的說明',
    }
    expect(httpErrorMessage(new HttpError(409, 'x.special'), options)).toBe(
      '特例',
    )
    expect(httpErrorMessage(new HttpError(409), options)).toBe(
      '頁面自己的說明',
    )
    expect(httpErrorMessage(new HttpError(503), options)).toBe(
      SERVER_ERROR_MESSAGE,
    )
    expect(httpErrorMessage(new HttpError(401), options)).toBe(
      SESSION_EXPIRED_MESSAGE,
    )
  })
})

describe('isNotFound', () => {
  it.each([404, 422])('treats status %i as not found', (status) => {
    expect(isNotFound(new HttpError(status))).toBe(true)
    expect(isNotFound(new CustomError(status))).toBe(true)
  })

  it.each([400, 401, 403, 409, 500])('ignores status %i', (status) => {
    expect(isNotFound(new HttpError(status))).toBe(false)
  })

  it('ignores errors that are not HTTP errors', () => {
    expect(isNotFound(new Error('network'))).toBe(false)
    expect(isNotFound(undefined)).toBe(false)
  })
})

it('preserves structured problems and reads both reason contracts', async () => {
  const details = { problems: [{ kind: 'result_missing' }] }
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: 'inspection_task.items_incomplete', details } },
          { status: 422 },
        ),
      ),
  )
  const error = await request('/complete').catch((caught: unknown) => caught)
  expect(error).toMatchObject({ details })
  expect(errorDetailStrings(details)).toEqual([])
  expect(errorDetailStrings({ reason: 'deleted' })).toEqual(['deleted'])
  expect(errorDetailStrings(['deleted'])).toEqual(['deleted'])
  expect(errorDetailStrings({ reason: 7 })).toEqual([])
  expect(errorDetailStrings(null)).toEqual([])
})
