import { afterEach, expect, it, vi } from 'vitest'
import { ReportFailure, sendReport, shrinkScreenshot } from './reportApi'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('公開回報不帶登入 cookie，multipart 由瀏覽器設定', async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          status: 'queued',
          number: 'R-DEMO',
          retry: 'DEMO',
        }),
        { status: 202 },
      ),
  )
  vi.stubGlobal('fetch', fetcher)
  const body = new FormData()
  await expect(sendReport(body)).resolves.toMatchObject({ number: 'R-DEMO' })
  expect(fetcher).toHaveBeenCalledWith('/api/v1/support/reports', {
    method: 'POST',
    body,
    credentials: 'omit',
    signal: expect.any(AbortSignal),
  })
})

it('限速只保留剩餘秒數，不攜帶不可信回應正文', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('DEMO private', {
          status: 429,
          headers: { 'Retry-After': '123' },
        }),
    ),
  )
  await expect(sendReport(new FormData())).rejects.toEqual(
    new ReportFailure(429, 123),
  )
})

it('20 秒逾時中止請求，錯誤由表單處理備援', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () =>
            reject(new Error('timeout')),
          )
        }),
    ),
  )
  const pending = expect(sendReport(new FormData())).rejects.toThrow('timeout')
  await vi.advanceTimersByTimeAsync(20000)
  await pending
})

it('圖片解碼失敗回傳固定中文，不暴露原始錯誤或檔名', async () => {
  vi.stubGlobal(
    'createImageBitmap',
    vi
      .fn()
      .mockRejectedValue(new DOMException('DEMO internal decode failure')),
  )
  await expect(
    shrinkScreenshot(
      new File(['DEMO'], 'demo.png', {
        type: 'image/png',
      }),
    ),
  ).rejects.toThrow('這張圖片無法讀取，請換一張 PNG 或 JPEG 圖片。')
})

it('附圖依大小延長上傳期限，結束後清除計時器', async () => {
  vi.useFakeTimers()
  let signal: AbortSignal | undefined
  vi.stubGlobal(
    'fetch',
    vi.fn((_url, options) => {
      signal = options.signal
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('timeout')))
      })
    }),
  )
  const body = new FormData()
  body.append('images', new Blob([new Uint8Array(1024 * 1024)]))
  const pending = expect(sendReport(body)).rejects.toThrow('timeout')
  await vi.advanceTimersByTimeAsync(20000)
  expect(signal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(16000)
  await pending
  expect(vi.getTimerCount()).toBe(0)
})
