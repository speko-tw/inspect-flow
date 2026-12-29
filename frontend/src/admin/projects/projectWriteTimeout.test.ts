import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createProject,
  ProjectReadTimeoutError,
  ProjectWriteTimeoutError,
  updateProject,
  withProjectReadDeadline,
  type ProjectInput,
} from './api'
import { saveProjectCompanies } from './projectCompaniesApi'

const projectInput: ProjectInput = {
  project_code: 'DEMO-001',
  name: '示範工程',
  client_name: '示範業主',
  site_location: '示範工地',
  company_role: 'contractor',
  planned_start_date: null,
  planned_completion_date: null,
  manager_user_id: 'demo-manager',
}

const writeCases = [
  {
    label: 'POST project',
    run: () => createProject(projectInput),
  },
  {
    label: 'PATCH project',
    run: () =>
      updateProject('demo-project', {
        name: '更新後工程',
      }),
  },
  {
    label: 'PUT project companies',
    run: () => saveProjectCompanies('demo-project', 3, []),
  },
]

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe.each(writeCases)('$label', ({ run }) => {
  it('期限到達時中止同一個請求並拒絕，不等待忽略 signal 的 late response', async () => {
    vi.useFakeTimers()
    let resolveResponse!: (response: Response) => void
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      expect(url).toMatch(/\/projects/)
      expect(init?.signal).toBeDefined()
      return new Promise<Response>((resolve) => {
        resolveResponse = resolve
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const pending = run()
    const settlement = pending.then(
      (value) => ({ kind: 'fulfilled' as const, value }),
      (error: unknown) => ({ kind: 'rejected' as const, error }),
    )
    try {
      await vi.advanceTimersByTimeAsync(30_000)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)

      const result = await settlement
      expect(result.kind).toBe('rejected')
      if (result.kind === 'rejected')
        expect(result.error).toBeInstanceOf(ProjectWriteTimeoutError)
      resolveResponse(Response.json({ id: 'late-response' }))
      expect(await settlement).toBe(result)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      resolveResponse(Response.json({ id: 'late-response' }))
    }
  })
})

describe('專案確認讀取期限', () => {
  it('期限到達即回傳明確錯誤並忽略晚到讀取結果', async () => {
    vi.useFakeTimers()
    let resolveRead!: (value: string) => void
    const onTimeout = vi.fn()
    const pending = withProjectReadDeadline(
      new Promise<string>((resolve) => {
        resolveRead = resolve
      }),
      onTimeout,
    )
    const settlement = pending.then(
      (value) => ({ kind: 'fulfilled' as const, value }),
      (error: unknown) => ({ kind: 'rejected' as const, error }),
    )

    await vi.advanceTimersByTimeAsync(30_000)
    const result = await settlement
    expect(result.kind).toBe('rejected')
    if (result.kind === 'rejected')
      expect(result.error).toBeInstanceOf(ProjectReadTimeoutError)
    expect(onTimeout).toHaveBeenCalledOnce()
    resolveRead('late response')
    expect(await settlement).toBe(result)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('專案寫入期限會優先回報逾時', () => {
  it('fetch 收到 abort 並立即拒絕時仍回報 typed timeout', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(
              new DOMException('The operation was aborted.', 'AbortError'),
            )
          })
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const pending = createProject(projectInput)
    const settlement = pending.then(
      () => ({ kind: 'fulfilled' as const }),
      (error: unknown) => ({ kind: 'rejected' as const, error }),
    )
    await vi.advanceTimersByTimeAsync(30_000)
    const result = await settlement
    expect(result.kind).toBe('rejected')
    if (result.kind === 'rejected')
      expect(result.error).toBeInstanceOf(ProjectWriteTimeoutError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('專案寫入期限的錯誤保留', () => {
  it('403 等確定 HTTP 錯誤仍保留原 status 與 code 並清除期限計時器', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: { code: 'access.denied' } }, { status: 403 }),
      ),
    )

    await expect(createProject(projectInput)).rejects.toMatchObject({
      status: 403,
      code: 'access.denied',
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('一般網路錯誤保留原錯誤物件並清除期限計時器', async () => {
    vi.useFakeTimers()
    const networkError = new TypeError('連線失敗')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(networkError)),
    )

    await expect(createProject(projectInput)).rejects.toBe(networkError)
    expect(vi.getTimerCount()).toBe(0)
  })
})
