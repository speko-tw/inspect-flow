import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ADMIN_REQUEST_DEADLINE_MS,
  withReadDeadline,
  withRequestDeadline,
} from './requestDeadline'

class WriteTimeoutError extends Error {}
class ReadTimeoutError extends Error {}

afterEach(() => vi.useRealTimers())

describe('admin request deadline', () => {
  it('uses the shared 30-second write deadline', () => {
    expect(ADMIN_REQUEST_DEADLINE_MS).toBe(30_000)
  })

  it('rejects at the deadline, aborts, and ignores a late response', async () => {
    vi.useFakeTimers()
    let resolveLate: (value: string) => void = () => undefined
    let requestCount = 0
    let signal: AbortSignal | undefined
    const pending = new Promise<string>((resolve) => {
      resolveLate = resolve
    })
    const result = withRequestDeadline(
      (currentSignal) => {
        requestCount += 1
        signal = currentSignal
        return pending
      },
      () => new WriteTimeoutError(),
    )
    const rejected = expect(result).rejects.toBeInstanceOf(WriteTimeoutError)

    await vi.advanceTimersByTimeAsync(ADMIN_REQUEST_DEADLINE_MS)
    await rejected
    expect(signal?.aborted).toBe(true)
    resolveLate('late')
    await Promise.resolve()
    expect(requestCount).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the deadline error when fetch rejects on abort', async () => {
    vi.useFakeTimers()
    const result = withRequestDeadline(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
      () => new WriteTimeoutError(),
    )
    const rejected = expect(result).rejects.toBeInstanceOf(WriteTimeoutError)

    await vi.advanceTimersByTimeAsync(ADMIN_REQUEST_DEADLINE_MS)
    await rejected
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves an ordinary request error and clears its timer', async () => {
    vi.useFakeTimers()
    const failure = new Error('known HTTP failure')
    const result = withRequestDeadline(
      async () => Promise.reject(failure),
      () => new WriteTimeoutError(),
    )

    await expect(result).rejects.toBe(failure)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves a synchronous request factory error and clears its timer', async () => {
    vi.useFakeTimers()
    const failure = new Error('request factory failed')
    await expect(
      withRequestDeadline(
        () => {
          throw failure
        },
        () => new WriteTimeoutError(),
      ),
    ).rejects.toBe(failure)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the write timer when a request succeeds', async () => {
    vi.useFakeTimers()
    await expect(
      withRequestDeadline(
        async () => 'saved',
        () => new WriteTimeoutError(),
      ),
    ).resolves.toBe('saved')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('bounds a read and ignores its late result without claiming a write failed', async () => {
    vi.useFakeTimers()
    let resolveLate: (value: string) => void = () => undefined
    const pending = new Promise<string>((resolve) => {
      resolveLate = resolve
    })
    const onTimeout = vi.fn()
    const result = withReadDeadline(
      pending,
      () => new ReadTimeoutError(),
      onTimeout,
    )
    const rejected = expect(result).rejects.toBeInstanceOf(ReadTimeoutError)

    await vi.advanceTimersByTimeAsync(ADMIN_REQUEST_DEADLINE_MS)
    await rejected
    expect(onTimeout).toHaveBeenCalledTimes(1)
    resolveLate('late read')
    await Promise.resolve()
    expect(vi.getTimerCount()).toBe(0)
  })
})
