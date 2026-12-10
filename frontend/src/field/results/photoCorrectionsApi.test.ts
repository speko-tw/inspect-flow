import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  PhotoCorrectionApiError,
  PhotoCorrectionResponseError,
  correctPhotoCaption,
  fetchFieldPhotoHash,
  replaceFieldPhoto,
} from './photoCorrectionsApi'

afterEach(() => {
  vi.unstubAllGlobals()
})

function replacementResponse() {
  const variant = {
    sha256: 'a'.repeat(64),
    byte_size: 4,
    width: 2,
    height: 2,
  }
  return {
    id: 'photo-1',
    task_id: 'task-1',
    item_id: 'item-1',
    is_overview: false,
    point_ids: ['point-1'],
    caption: null,
    captured_at: null,
    uploaded_at: '2026-12-10T00:00:00Z',
    variants: { field: variant, office: variant },
  }
}

describe('correctPhotoCaption', () => {
  it('送 expected_caption null 與限定註記欄位', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ id: 'photo-1', caption: '更新註記' }),
    )
    vi.stubGlobal('fetch', fetcher)
    await correctPhotoCaption('task 1', 'photo/1', {
      expected_caption: null,
      caption: '更新註記',
    })
    const [url, init] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe(
      '/api/v1/inspection-tasks/task%201/photos/photo%2F1/caption',
    )
    expect(init.method).toBe('PUT')
    expect(JSON.parse(String(init.body))).toEqual({
      expected_caption: null,
      caption: '更新註記',
    })
    expect(init.credentials).toBe('same-origin')
  })

  it('保留 optional reason 與 HTTP 錯誤資訊', async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toEqual({
        expected_caption: '舊註記',
        caption: null,
        reason: '修正錯字',
      })
      return Response.json(
        { error: { code: 'permission.denied', details: ['denied'] } },
        { status: 403 },
      )
    })
    vi.stubGlobal('fetch', fetcher)
    await expect(
      correctPhotoCaption('task-1', 'photo-1', {
        expected_caption: '舊註記',
        caption: null,
        reason: '修正錯字',
      }),
    ).rejects.toMatchObject({
      name: 'PhotoCorrectionApiError',
      status: 403,
      code: 'permission.denied',
      details: ['denied'],
    })
    expect(PhotoCorrectionApiError.prototype).toBeInstanceOf(Error)
  })

  it('422 只接受符合共用 JSON Pointer 契約的欄位錯誤', async () => {
    const fetcher = vi.fn(async () =>
      Response.json(
        {
          error: {
            code: 'inspection_result.invalid',
            details: { reason: 'invalid' },
            fields: [{ path: '/caption', code: 'field.too_long' }],
          },
        },
        { status: 422 },
      ),
    )
    vi.stubGlobal('fetch', fetcher)
    await expect(
      correctPhotoCaption('task-1', 'photo-1', {
        expected_caption: null,
        caption: 'too long',
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'inspection_result.invalid',
      details: { reason: 'invalid' },
      fields: [{ path: '/caption', code: 'field.too_long' }],
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'inspection_result.invalid',
              fields: [{ path: '/caption~2', code: 'field.invalid' }],
            },
          },
          { status: 422 },
        ),
      ),
    )
    const invalidError = await correctPhotoCaption('task-1', 'photo-1', {
      expected_caption: null,
      caption: 'invalid pointer',
    }).catch((error: unknown) => error)
    expect(invalidError).toMatchObject({
      status: 422,
      code: 'inspection_result.invalid',
    })
    expect(invalidError).not.toHaveProperty('fields')
  })
})

describe('fetchFieldPhotoHash', () => {
  it('讀完整 FIELD 圖片並計算 SHA-256', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'image/jpeg' },
        }),
    )
    vi.stubGlobal('fetch', fetcher)
    await expect(
      fetchFieldPhotoHash('task-1', 'photo-1', 'field-version'),
    ).resolves.toBe(
      '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    )
    const [url, init] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe(
      '/api/v1/inspection-tasks/task-1/photos/photo-1/image' +
        '?variant=field&v=field-version',
    )
    expect(url).not.toContain('max_edge')
    expect(init.credentials).toBe('same-origin')
  })

  it('安全環境沒有 SubtleCrypto 時仍計算完整 FIELD SHA-256', async () => {
    vi.stubGlobal('crypto', undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { 'Content-Type': 'image/jpeg' },
          }),
      ),
    )
    await expect(
      fetchFieldPhotoHash('task-1', 'photo-1', 'field-version'),
    ).resolves.toBe(
      '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    )
  })

  it('圖片讀取失敗時保留狀態碼與 401 session event', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: { code: 'auth.required' } }, { status: 401 }),
      ),
    )
    await expect(
      fetchFieldPhotoHash('task-1', 'photo-1', 'field-version'),
    ).rejects.toMatchObject({ status: 401, code: 'auth.required' })
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'inspectflow:session-expired' }),
    )
  })

  it('二進位讀取也驗證 422 欄位錯誤格式', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'evidence.invalid_image',
              fields: [
                { path: '/image', code: 'field.invalid' },
                { path: '/image~9', code: 'field.invalid' },
              ],
            },
          },
          { status: 422 },
        ),
      ),
    )
    const error = await fetchFieldPhotoHash(
      'task-1',
      'photo-1',
      'field-version',
    ).catch((value: unknown) => value)
    expect(error).toMatchObject({ status: 422 })
    expect(error).not.toHaveProperty('fields')
  })
})

describe('replaceFieldPhoto', () => {
  it('multipart 欄位與同一 prepared request 重試保持一致', async () => {
    const file = new Blob(['jpeg'], { type: 'image/jpeg' })
    const prepared = {
      key: '11111111-1111-4111-8111-111111111111',
      file,
      sha256: 'a'.repeat(64),
      expectedSha256: 'b'.repeat(64),
      captureSource: 'library' as const,
      reason: '補正現場照片',
      fieldEdit: { rotation: 90 as const, brightness: 20 },
      capturedAt: '2026-12-09T03:00:00Z',
    }
    const fetcher = vi.fn(async (...args: Parameters<typeof fetch>) => {
      void args
      return Response.json(replacementResponse(), { status: 200 })
    })
    vi.stubGlobal('fetch', fetcher)
    await replaceFieldPhoto('task-1', 'photo-1', prepared)
    await replaceFieldPhoto('task-1', 'photo-1', prepared)
    const requests = fetcher.mock.calls.map(
      (call) => call as unknown as [string, RequestInit],
    )
    expect(requests[0][0]).toBe(
      '/api/v1/inspection-tasks/task-1/photos/photo-1/field-version',
    )
    for (const [, init] of requests) {
      expect(init.method).toBe('PUT')
      expect(init.credentials).toBe('same-origin')
      expect(init.body).toBeInstanceOf(FormData)
      expect(init.headers).toEqual({ 'Idempotency-Key': prepared.key })
      expect(init.headers).not.toHaveProperty('Content-Type')
      const form = init.body as FormData
      expect(form.get('file')).toMatchObject({
        name: 'photo.jpg',
        type: 'image/jpeg',
      })
      await expect((form.get('file') as Blob).text()).resolves.toBe('jpeg')
      expect(form.get('sha256')).toBe(prepared.sha256)
      expect(form.get('expected_sha256')).toBe(prepared.expectedSha256)
      expect(form.get('capture_source')).toBe('library')
      expect(form.get('reason')).toBe('補正現場照片')
      expect(JSON.parse(String(form.get('field_edit')))).toEqual({
        rotation: 90,
        brightness: 20,
      })
      expect(form.get('captured_at')).toBe(prepared.capturedAt)
      for (const forbidden of [
        'item_id',
        'is_overview',
        'point_ids',
        'caption',
        'layer',
      ]) {
        expect(form.has(forbidden)).toBe(false)
      }
    }
    const firstFile = (requests[0][1].body as FormData).get('file') as Blob
    const retryFile = (requests[1][1].body as FormData).get('file') as Blob
    await expect(retryFile.text()).resolves.toBe(await firstFile.text())
    expect(requests[0][1].headers).toEqual(requests[1][1].headers)
    expect((requests[0][1].body as FormData).get('sha256')).toBe(
      (requests[1][1].body as FormData).get('sha256'),
    )
    expect((requests[0][1].body as FormData).get('expected_sha256')).toBe(
      (requests[1][1].body as FormData).get('expected_sha256'),
    )
  })

  it('captured_at 為 null 時省略；有值時序列化時間', async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        void input
        void init
        return Response.json(replacementResponse(), { status: 200 })
      },
    )
    vi.stubGlobal('fetch', fetcher)
    await replaceFieldPhoto('task-1', 'photo-1', {
      key: 'key',
      file: new Blob(['jpeg']),
      sha256: 'a'.repeat(64),
      expectedSha256: 'b'.repeat(64),
      captureSource: 'camera',
      reason: '調整照片',
      capturedAt: null,
    })
    const init = fetcher.mock.calls[0]?.[1] as unknown as RequestInit
    const form = init.body as FormData
    expect(form.has('captured_at')).toBe(false)
    expect(form.has('field_edit')).toBe(false)

    await replaceFieldPhoto('task-1', 'photo-1', {
      key: 'key-2',
      file: new Blob(['jpeg']),
      sha256: 'a'.repeat(64),
      expectedSha256: 'b'.repeat(64),
      captureSource: 'camera',
      reason: '調整照片',
      capturedAt: '2026-12-09T03:00:00Z',
    })
    const withTime = fetcher.mock.calls[1]?.[1] as unknown as RequestInit
    expect((withTime.body as FormData).get('captured_at')).toBe(
      '2026-12-09T03:00:00Z',
    )
  })

  it('拒絕不符合替換 receipt 的回應，也保留伺服器錯誤', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ id: 'photo-1' }, { status: 200 })),
    )
    await expect(
      replaceFieldPhoto('task-1', 'photo-1', {
        key: 'key',
        file: new Blob(['jpeg']),
        sha256: 'a'.repeat(64),
        expectedSha256: 'b'.repeat(64),
        captureSource: 'camera',
        reason: '調整照片',
      }),
    ).rejects.toBeInstanceOf(PhotoCorrectionResponseError)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'evidence.photo_locked' } },
          { status: 409 },
        ),
      ),
    )
    await expect(
      replaceFieldPhoto('task-1', 'photo-1', {
        key: 'key',
        file: new Blob(['jpeg']),
        sha256: 'a'.repeat(64),
        expectedSha256: 'b'.repeat(64),
        captureSource: 'camera',
        reason: '調整照片',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'evidence.photo_locked' })
  })
})
