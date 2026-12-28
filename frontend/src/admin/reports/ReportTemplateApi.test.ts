import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { HttpTimeoutError } from '../../http'
import * as api from './ReportTemplateApi'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    ),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const file = () => new File(['DEMO'], 'DEMO.docx')
it('新樣板與既有樣板的匯入請求都帶同次冪等鍵', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ template_id: 'DEMO', version_id: 'v3', version: 3 }),
    ),
  )
  await api.importTemplate(file(), '示範樣板', '', undefined, 'upload-key')
  const [, init] = vi.mocked(fetch).mock.calls[0]
  expect(init?.body).toBeInstanceOf(FormData)
  expect((init?.body as FormData).get('upload_request_id')).toBe('upload-key')
})
it.each([
  ['check', 'POST', () => api.checkTemplate(file())],
  ['import', 'POST', () => api.importTemplate(file(), '示範樣板', '')],
  ['metadata', 'PATCH', () => api.updateTemplate('DEMO', '示範樣板', '', 1)],
  ['activate', 'POST', () => api.activateTemplate('DEMO', 'v1')],
  ['remove', 'DELETE', () => api.removeTemplateVersion('DEMO', 'v1')],
] as const)(
  '%s 在30秒中止等待並保留寫入不確定語意',
  async (_name, method, call) => {
    let settled = false
    const result = call().catch((error: unknown) => {
      settled = true
      return error
    })
    await vi.advanceTimersByTimeAsync(29_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const error = await result
    expect(error).toBeInstanceOf(HttpTimeoutError)
    expect((error as HttpTimeoutError).method).toBe(method)
    expect((error as HttpTimeoutError).uncertain).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  },
)
