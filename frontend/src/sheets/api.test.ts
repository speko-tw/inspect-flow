import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { API_BASE, SESSION_EXPIRED_EVENT } from '../http'
import {
  SHEETS_REQUEST_TIMEOUT_MS,
  SheetsApiError,
  SheetsShapeError,
  SheetsTimeoutError,
  batchesApi,
  checklistsApi,
  deficienciesApi,
  draftsApi,
  fieldApi,
  httpTransport,
  lifecycleApi,
  overdueApi,
  resultsApi,
  setSheetsTransport,
  sheetsApi,
  summaryApi,
  systemsApi,
  zonesApi,
} from './api'
import { assertContract, ContractError } from './contract'
import { endpoints } from './contract.generated'
import validationError from './fixtures/errors/ErrorEnvelope.validation.json'
import undoBlocked from './fixtures/errors/ErrorEnvelope.undo_blocked.json'
import { fixtureFor } from './fixtureFiles'
import type { CallArgs, EndpointId, Transport } from './types'

const ids = Object.keys(endpoints) as EndpointId[]
const SAMPLE = '6c1f0e0a-0000-4000-8000-000000000001'

interface Captured {
  url: string
  init: RequestInit
}

let captured: Captured[] = []

function reply(status: number, body: unknown, headers: HeadersInit = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers,
  })
}

function stubFetch(
  responder: (request: Captured) => Response | Promise<Response>,
) {
  captured = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const request = { url, init }
      captured.push(request)
      return responder(request)
    }),
  )
}

beforeEach(() => {
  captured = []
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function argsFor(id: EndpointId): Record<string, unknown> {
  const spec = endpoints[id]
  const args: Record<string, unknown> = {}
  const params = [...spec.path.matchAll(/{(\w+)}/g)].map((m) => m[1])
  if (params.length > 0) {
    args.path = Object.fromEntries(params.map((name) => [name, SAMPLE]))
  }
  if (spec.query) args.query = fixtureFor(id, 'query')!.data
  if (spec.request) args.body = fixtureFor(id, 'request')!.data
  if (spec.idempotent) args.idempotencyKey = SAMPLE
  if (spec.multipart) args.file = new Blob(['jpeg'], { type: 'image/jpeg' })
  return args
}

describe('HTTP 傳輸：54 個操作逐一對上端點表與共用範例', () => {
  it.each(ids)('%s', async (id) => {
    const spec = endpoints[id]
    const responseFixture = spec.response
      ? fixtureFor(id, 'response')!.data
      : undefined
    stubFetch(() => reply(spec.statuses[0], responseFixture))
    const args = argsFor(id)

    const result = await httpTransport(id, args as CallArgs<typeof id>)

    expect(captured).toHaveLength(1)
    const { url, init } = captured[0]
    const path = spec.path.replace(/{\w+}/g, SAMPLE)
    const query = args.query
      ? `?${new URLSearchParams(
          Object.entries(args.query as Record<string, unknown>)
            .filter(([, value]) => value !== null && value !== undefined)
            .map(([key, value]) => [key, String(value)]),
        )}`
      : ''
    expect(url).toBe(`${API_BASE}${path}${query}`)
    expect(init.method).toBe(spec.method)
    expect(init.credentials).toBe('same-origin')
    const headers = init.headers as Record<string, string>
    if (spec.idempotent) expect(headers['Idempotency-Key']).toBe(SAMPLE)
    else expect(headers['Idempotency-Key']).toBeUndefined()
    if (spec.multipart) {
      const form = init.body as FormData
      expect(form).toBeInstanceOf(FormData)
      expect(form.get('file')).toBeInstanceOf(Blob)
      expect(form.get('capture_source')).toBe('camera')
    } else if (spec.request) {
      expect(headers['Content-Type']).toBe('application/json')
      expect(JSON.parse(init.body as string)).toEqual(args.body)
    } else {
      expect(init.body).toBeUndefined()
    }
    expect(result.status).toBe(spec.statuses[0])
    expect(result.replayed).toBe(false)
    expect(result.data).toEqual(responseFixture)
  })

  it('同一把冪等鍵重送時，Idempotent-Replay 標頭轉成 replayed', async () => {
    const fixture = fixtureFor('sheets.create_batch', 'response')!.data
    stubFetch(() => reply(200, fixture, { 'Idempotent-Replay': 'true' }))
    const result = await httpTransport('sheets.create_batch', {
      path: { pid: SAMPLE },
      body: fixtureFor('sheets.create_batch', 'request')!.data,
      idempotencyKey: SAMPLE,
    } as CallArgs<'sheets.create_batch'>)
    expect(result.status).toBe(200)
    expect(result.replayed).toBe(true)
  })

  it('路徑參數會編碼，缺少時直接拋錯而不送出', async () => {
    stubFetch(() => reply(200, fixtureFor('zones.list', 'response')!.data))
    await expect(
      httpTransport('zones.list', {
        path: { pid: 'a/b c' },
      } as CallArgs<'zones.list'>),
    ).resolves.toBeDefined()
    expect(captured[0].url).toBe(`${API_BASE}/projects/a%2Fb%20c/zones`)
    await expect(
      httpTransport('zones.list', {
        path: {},
      } as unknown as CallArgs<'zones.list'>),
    ).rejects.toThrow('缺少路徑參數 pid')
  })
})

describe('錯誤與回應檢查', () => {
  it('409 版本衝突帶 code 與目前內容', async () => {
    const conflict = fixtureFor('sheets.update', 'conflict')!.data
    stubFetch(() => reply(409, conflict))
    const error = await httpTransport('sheets.update', {
      path: { id: SAMPLE },
      body: fixtureFor('sheets.update', 'request')!.data,
    } as CallArgs<'sheets.update'>).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SheetsApiError)
    const failure = error as SheetsApiError
    expect(failure.status).toBe(409)
    expect(failure.code).toBe('inspection_task.version_conflict')
    expect(failure.current).toEqual((conflict as { current: unknown }).current)
  })

  it('422 欄位錯誤只收合法的 JSON Pointer', async () => {
    stubFetch(() =>
      reply(422, {
        error: {
          code: 'request.validation_failed',
          fields: [
            { path: '/rows/2/name', code: 'field.required' },
            { path: 'rows/3', code: 'field.invalid' },
          ],
        },
      }),
    )
    const error = (await httpTransport('sheets.create_batch', {
      path: { pid: SAMPLE },
      body: fixtureFor('sheets.create_batch', 'request')!.data,
      idempotencyKey: SAMPLE,
    } as CallArgs<'sheets.create_batch'>).catch((e: unknown) => e)) as
      SheetsApiError | undefined
    expect(error?.fields).toBeUndefined()

    stubFetch(() => reply(422, validationError))
    const valid = (await httpTransport('sheets.create_batch', {
      path: { pid: SAMPLE },
      body: fixtureFor('sheets.create_batch', 'request')!.data,
      idempotencyKey: SAMPLE,
    } as CallArgs<'sheets.create_batch'>).catch((e: unknown) => e)) as
      SheetsApiError | undefined
    expect(valid?.fields).toEqual([
      { path: '/rows/2/name', code: 'field.required' },
      {
        path: '/rows/0/locations/1/zone_id',
        code: 'inspection_task.invalid_zone',
      },
    ])
  })

  it('錯誤 details 原樣帶出（整批復原被擋下）', async () => {
    const body = undoBlocked
    stubFetch(() => reply(409, body))
    const error = (await httpTransport('sheets.undo_batch', {
      path: { pid: SAMPLE },
      body: fixtureFor('sheets.undo_batch', 'request')!.data,
    } as CallArgs<'sheets.undo_batch'>).catch((e: unknown) => e)) as
      SheetsApiError | undefined
    expect(error?.code).toBe('inspection_task.undo_blocked')
    expect(error?.details).toEqual(body.error.details)
  })

  it('401 通知工作階段過期', async () => {
    const listener = vi.fn()
    window.addEventListener(SESSION_EXPIRED_EVENT, listener)
    stubFetch(() => reply(401, { error: { code: 'auth.unauthenticated' } }))
    await expect(
      httpTransport('systems.list', {
        path: { pid: SAMPLE },
      } as CallArgs<'systems.list'>),
    ).rejects.toBeInstanceOf(SheetsApiError)
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('429 的 Retry-After 秒數可讀', async () => {
    stubFetch(() =>
      reply(429, { error: { code: 'rate.limited' } }, { 'Retry-After': '7' }),
    )
    const error = (await httpTransport('systems.list', {
      path: { pid: SAMPLE },
    } as CallArgs<'systems.list'>).catch((e: unknown) => e)) as SheetsApiError
    expect(error.retryAfterSeconds).toBe(7)
  })

  it('成功狀態碼但本文不是 JSON，是伺服器異常', async () => {
    stubFetch(() => new Response('<html>', { status: 200 }))
    await expect(
      httpTransport('systems.list', {
        path: { pid: SAMPLE },
      } as CallArgs<'systems.list'>),
    ).rejects.toMatchObject({ status: 200 })
  })

  it('開發與測試時，回應與契約不符會拋出 ContractError', async () => {
    const detail = {
      ...(fixtureFor('zones.list', 'response')!.data as object),
      stray: true,
    }
    stubFetch(() => reply(200, detail))
    await expect(
      httpTransport('zones.list', {
        path: { pid: SAMPLE },
      } as CallArgs<'zones.list'>),
    ).rejects.toBeInstanceOf(ContractError)
  })
})

describe('請求逾時', () => {
  /** 永遠沒有回應的 fetch；被中止時像真的一樣拒絕。 */
  function hang() {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(
                init.signal?.reason ?? new DOMException('x', 'AbortError'),
              ),
            )
          }),
      ),
    )
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('寫入請求超過時限：丟出逾時錯誤，標明結果不確定', async () => {
    vi.useFakeTimers()
    hang()
    const pending = sheetsApi.dispatch(SAMPLE, {}).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(SHEETS_REQUEST_TIMEOUT_MS)
    const error = await pending
    expect(error).toBeInstanceOf(SheetsTimeoutError)
    expect(error).not.toBeInstanceOf(SheetsApiError)
    expect((error as SheetsTimeoutError).uncertain).toBe(true)
  })

  it('讀取請求逾時：不算「不確定有沒有成功」', async () => {
    vi.useFakeTimers()
    hang()
    const pending = sheetsApi.get(SAMPLE).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(SHEETS_REQUEST_TIMEOUT_MS)
    const error = (await pending) as SheetsTimeoutError
    expect(error).toBeInstanceOf(SheetsTimeoutError)
    expect(error.uncertain).toBe(false)
  })

  it('時限內有回應就正常結束，呼叫端自己中止仍是中止錯誤', async () => {
    vi.useFakeTimers()
    stubFetch(() => reply(200, fixtureFor('sheets.get', 'response')!.data))
    await expect(sheetsApi.get(SAMPLE)).resolves.toBeDefined()
    hang()
    const controller = new AbortController()
    const pending = httpTransport('sheets.get', {
      path: { id: SAMPLE },
      signal: controller.signal,
    } as CallArgs<'sheets.get'>).catch((e: unknown) => e)
    controller.abort()
    const error = await pending
    expect(error).not.toBeInstanceOf(SheetsTimeoutError)
  })
})

describe('具名函式涵蓋全部端點', () => {
  it('每個端點至少有一個具名函式呼叫它', async () => {
    const called = new Set<string>()
    const transport = vi.fn(async (id: string) => {
      called.add(id)
      return { status: 200, replayed: false, data: undefined }
    }) as unknown as Transport
    const restore = setSheetsTransport(transport)
    const file = new Blob(['x'])
    const key = SAMPLE
    const calls: Array<Promise<unknown>> = [
      zonesApi.list(SAMPLE),
      zonesApi.create(SAMPLE, { name: 'x' }),
      zonesApi.batchCreate(SAMPLE, { rows: [{ name: 'x' }] }),
      zonesApi.update(SAMPLE, SAMPLE, {}),
      zonesApi.remove(SAMPLE, SAMPLE),
      batchesApi.list(SAMPLE),
      batchesApi.create(SAMPLE, { name: 'x' }),
      batchesApi.rename(SAMPLE, SAMPLE, { name: 'x' }),
      batchesApi.remove(SAMPLE, SAMPLE),
      systemsApi.list(SAMPLE),
      sheetsApi.createBatch(SAMPLE, { mode: 'DRAFT', rows: [] }, key),
      sheetsApi.checkDuplicates(SAMPLE, { items: [] }),
      sheetsApi.dispatchBatch(SAMPLE, { task_ids: [], assignee_id: SAMPLE }),
      sheetsApi.undoBatch(SAMPLE, { creation_group_id: SAMPLE }),
      sheetsApi.list(SAMPLE),
      sheetsApi.stats(SAMPLE),
      sheetsApi.get(SAMPLE),
      sheetsApi.update(SAMPLE, { expected_row_version: 1 }),
      sheetsApi.dispatch(SAMPLE),
      sheetsApi.assign(SAMPLE, { assignee_id: null }),
      sheetsApi.start(SAMPLE),
      sheetsApi.complete(SAMPLE),
      sheetsApi.cancel(SAMPLE, { reason: 'x' }),
      sheetsApi.restore(SAMPLE),
      sheetsApi.remove(SAMPLE),
      sheetsApi.correctBasics(SAMPLE, {
        expected_row_version: 1,
        reason: 'x',
        changes: {},
      }),
      sheetsApi.events(SAMPLE),
      resultsApi.list(SAMPLE),
      resultsApi.put(SAMPLE, SAMPLE, { outcome: 'PASS' }),
      resultsApi.bulkNa(SAMPLE, { point_ids: [SAMPLE] }),
      resultsApi.completionCheck(SAMPLE),
      draftsApi.list(SAMPLE),
      draftsApi.put(SAMPLE, SAMPLE, { expected_version: null }),
      draftsApi.remove(SAMPLE, SAMPLE, { expected_version: null }),
      deficienciesApi.list(SAMPLE),
      deficienciesApi.create(
        SAMPLE,
        SAMPLE,
        {
          description: 'x',
          severity: 'MODERATE',
        },
        key,
      ),
      deficienciesApi.registerFollowUp(
        SAMPLE,
        SAMPLE,
        { state: 'IMPROVING', note: 'x' },
        key,
      ),
      deficienciesApi.uploadPhoto(
        SAMPLE,
        SAMPLE,
        { sha256: 'a'.repeat(64), capture_source: 'camera' },
        file,
        key,
      ),
      checklistsApi.list(SAMPLE),
      checklistsApi.create(SAMPLE, {
        title: 'x',
        instruction: '',
        inspection_points: [],
      }),
      checklistsApi.update(SAMPLE, SAMPLE, { content_version: 'version' }),
      checklistsApi.previewChange(SAMPLE, SAMPLE, {
        content_version: 'version',
      }),
      checklistsApi.deactivate(SAMPLE, SAMPLE),
      checklistsApi.activate(SAMPLE, SAMPLE),
      checklistsApi.remove(SAMPLE, SAMPLE),
      checklistsApi.sheets(SAMPLE, SAMPLE),
      checklistsApi.applyTemplate(SAMPLE, { template_id: SAMPLE }),
      checklistsApi.templates(SAMPLE),
      lifecycleApi.get(SAMPLE),
      summaryApi.get(SAMPLE),
      summaryApi.intakeQuantities(SAMPLE),
      fieldApi.list(),
      fieldApi.get(SAMPLE),
      overdueApi.list(),
    ]
    await Promise.all(calls)
    restore()
    expect([...called].sort()).toEqual([...ids].sort())
  })

  it('具名函式把建立／取代與回放換成易讀的旗標', async () => {
    const transport = vi.fn(async (id: string) => ({
      status: id === 'results.put' ? 201 : 200,
      replayed: id === 'sheets.create_batch',
      data: { marker: id },
    })) as unknown as Transport
    const restore = setSheetsTransport(transport)
    const put = await resultsApi.put(SAMPLE, SAMPLE, { outcome: 'PASS' })
    const open = await sheetsApi.createBatch(
      SAMPLE,
      { mode: 'DRAFT', rows: [] },
      SAMPLE,
    )
    restore()
    expect(put.created).toBe(true)
    expect(open.replayed).toBe(true)
  })

  describe('正式版（不開嚴格比對）', () => {
    beforeEach(() => {
      vi.stubEnv('DEV', false)
    })
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('讀取回應缺欄位：拋出可辨識的 SheetsShapeError，不讓畫面讀到 undefined', async () => {
      const list = fixtureFor('zones.list', 'response')!.data as {
        items: Array<Record<string, unknown>>
      }
      const broken = {
        items: list.items.map((item) => {
          const rest = { ...item }
          delete rest.name
          return rest
        }),
      }
      stubFetch(() => reply(200, broken))
      await expect(
        httpTransport('zones.list', {
          path: { pid: SAMPLE },
        } as CallArgs<'zones.list'>),
      ).rejects.toBeInstanceOf(SheetsShapeError)
    })

    it('讀取回應是舊形狀（整個換掉）也一樣', async () => {
      stubFetch(() =>
        reply(200, { items: [{ legacy: true }], next_cursor: null }),
      )
      await expect(
        httpTransport('sheets.list', {
          path: { pid: SAMPLE },
        } as CallArgs<'sheets.list'>),
      ).rejects.toBeInstanceOf(SheetsShapeError)
    })

    it('後端多出來的鍵不算錯（只有開發時才嚴格）', async () => {
      const detail = {
        ...(fixtureFor('zones.list', 'response')!.data as object),
        stray: true,
      }
      stubFetch(() => reply(200, detail))
      await expect(
        httpTransport('zones.list', {
          path: { pid: SAMPLE },
        } as CallArgs<'zones.list'>),
      ).resolves.toMatchObject({ status: 200 })
    })

    it('寫入的回應形狀不對不拋錯：動作已經成功，不能說成失敗', async () => {
      stubFetch(() => reply(201, { id: 'x' }))
      await expect(
        httpTransport('zones.create', {
          path: { pid: SAMPLE },
          body: { name: 'DEMO' },
        } as CallArgs<'zones.create'>),
      ).resolves.toMatchObject({ status: 201 })
    })
  })
})

it.each(['drafts.put', 'drafts.delete'] as const)(
  '%s 的 current=null 表示伺服器已無草稿，保留本機輸入',
  async (id) => {
    const conflict = {
      error: { code: 'result_draft.version_conflict' },
      current: null,
    }
    assertContract('DraftConflict', conflict)
    stubFetch(() => reply(409, conflict))
    const input = { expected_version: 7, comment: 'DEMO local input' }
    const body =
      id === 'drafts.put'
        ? input
        : { expected_version: input.expected_version }
    const error = await httpTransport(id, {
      path: { id: SAMPLE, point_id: SAMPLE },
      body,
    } as CallArgs<typeof id>).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SheetsApiError)
    expect((error as SheetsApiError).current).toBeNull()
    expect(input).toEqual({
      expected_version: 7,
      comment: 'DEMO local input',
    })
    expect(JSON.parse(captured[0].init.body as string)).toEqual(body)
  },
)
