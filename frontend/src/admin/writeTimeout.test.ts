import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequestTimeoutError, UNSURE_SAVE_MESSAGE, request } from '../http'
import {
  WRITE_TIMEOUT_MS,
  createUser,
  getUser,
  listUsersPage,
  managementErrorMessage,
  renameCompany,
  resetUserTemporaryPassword,
  sendInvitation,
} from './api'

/** 永遠不回應、只在被中止時結束的 fetch，用來模擬回應遺失。 */
function hangingFetch() {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      }),
  )
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function expectTimeout(promise: Promise<unknown>) {
  const caught = promise.catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS + 1)
  expect(await caught).toBeInstanceOf(RequestTimeoutError)
}

describe('人員與公司頁的寫入期限', () => {
  it('request 有 timeoutMs 才設期限；逾時丟 RequestTimeoutError，不自動重送', async () => {
    const fetcher = hangingFetch()
    vi.stubGlobal('fetch', fetcher)
    await expectTimeout(
      request('/x', { method: 'POST' }, undefined, {
        timeoutMs: WRITE_TIMEOUT_MS,
      }),
    )
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('沒設 timeoutMs 的讀取不受影響', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ok: true })),
    )
    await expect(request('/x')).resolves.toEqual({ ok: true })
  })

  it('一般寫入逾時：只送一次，文案說還不確定有沒有存到', async () => {
    const fetcher = hangingFetch()
    vi.stubGlobal('fetch', fetcher)
    const pending = renameCompany('c-1', 'DEMO 公司')
    const caught = pending.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS + 1)
    const error = await caught
    expect(error).toBeInstanceOf(RequestTimeoutError)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(managementErrorMessage(error)).toBe(UNSURE_SAVE_MESSAGE)
    expect(UNSURE_SAVE_MESSAGE).toContain('還不確定有沒有存到')
  })

  it.each([
    [
      '新增人員',
      () =>
        createUser({
          username: 'demo.new',
          email: 'demo@example.test',
          name_zh: 'DEMO',
        }),
      () => listUsersPage(),
    ],
    ['寄邀請', () => sendInvitation('u-1'), () => getUser('u-1')],
    [
      '重設臨時密碼',
      () => resetUserTemporaryPassword('u-1'),
      () => getUser('u-1'),
    ],
  ])('%s逾時後，重新讀取確認前不能再送', async (_name, write, reread) => {
    const hang = hangingFetch()
    vi.stubGlobal('fetch', hang)
    await expectTimeout(write())
    expect(hang).toHaveBeenCalledTimes(1)
    // 重按：直接擋下，不再發出請求。
    await expect(write()).rejects.toBeInstanceOf(RequestTimeoutError)
    expect(hang).toHaveBeenCalledTimes(1)
    // 重新讀取到結果後才解鎖。
    const ok = vi.fn(async () =>
      Response.json(
        _name === '新增人員'
          ? {
              items: [],
              next_cursor: null,
              counts: { all: 0, active: 0, inactive: 0, deleted: 0 },
            }
          : { id: 'u-1' },
      ),
    )
    vi.stubGlobal('fetch', ok)
    await reread()
    vi.stubGlobal('fetch', hang)
    const again = write().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS + 1)
    expect(await again).toBeInstanceOf(RequestTimeoutError)
    expect(hang).toHaveBeenCalledTimes(2)
  })
})
