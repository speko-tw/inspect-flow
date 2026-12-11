import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  FollowUpPhotoError,
  readHistory,
  registerFollowUp,
  uploadFollowUpPhoto,
} from './api'

let dimensions = [600, 400]
let decoded = true
const encodedSizes: number[][] = []
const revoke = vi.fn()

beforeEach(() => {
  encodedSizes.length = 0
  decoded = true
  vi.stubGlobal('URL', {
    createObjectURL: () => 'blob:photo',
    revokeObjectURL: revoke,
  })
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      naturalWidth = dimensions[0]
      naturalHeight = dimensions[1]
      set src(value: string) {
        if (value)
          queueMicrotask(() => (decoded ? this.onload?.() : this.onerror?.()))
      }
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    type,
  ) {
    expect(type).toBe('image/jpeg')
    encodedSizes.push([this.width, this.height])
    // 模擬 Safari 畫布帶 metadata 與尾端資料，仍須經共用清理才上傳。
    callback(
      new Blob(
        [new Uint8Array([255, 216, 255, 225, 0, 4, 1, 2, 255, 217, 9])],
        { type: 'image/jpeg' },
      ),
    )
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  revoke.mockClear()
})

it.each([
  ['image/png', [600, 400], [600, 400]],
  ['image/webp', [600, 400], [600, 400]],
  ['image/jpeg', [600, 400], [600, 400]],
  ['image/jpeg', [4000, 3000], [2560, 1920]],
] as const)('改善照片 %s %j 共用乾淨 JPEG 流程', async (mime, size, out) => {
  dimensions = [...size]
  const fetcher = vi.fn(async () => Response.json({ id: 'photo-1' }))
  vi.stubGlobal('fetch', fetcher)
  const file = new File(
    [new Uint8Array([255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0])],
    'selected',
    { type: mime },
  )
  await expect(
    uploadFollowUpPhoto('task', 'point', file, 'key'),
  ).resolves.toEqual({ id: 'photo-1' })
  const [, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
  const form = options.body as FormData
  const output = form.get('file') as File
  expect(output.type).toBe('image/jpeg')
  expect(output.name).toBe('photo.jpg')
  expect(encodedSizes).toEqual([[...out]])
  expect(form.get('sha256')).toBe(
    createHash('sha256')
      .update(new Uint8Array([255, 216, 255, 217]))
      .digest('hex'),
  )
  expect(form.get('capture_source')).toBe('library')
  expect(options.headers).toEqual({ 'Idempotency-Key': 'key' })
  expect(revoke).toHaveBeenCalledWith('blob:photo')
})

it('無法解碼的照片指出內容問題，不送出原檔', async () => {
  decoded = false
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  await expect(
    uploadFollowUpPhoto(
      'task',
      'point',
      new File(['broken'], 'broken.png', { type: 'image/png' }),
      'key',
    ),
  ).rejects.toBeInstanceOf(FollowUpPhotoError)
  expect(fetcher).not.toHaveBeenCalled()
  expect(revoke).toHaveBeenCalledWith('blob:photo')
})

it('沿 cursor 取完更正歷史，保留專用查詢', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ items: [{ id: 1 }], next_cursor: 'next page' }),
    )
    .mockResolvedValueOnce(
      Response.json({ items: [{ id: 2 }], next_cursor: null }),
    )
  vi.stubGlobal('fetch', fetcher)
  expect(await readHistory('/inspection-tasks/task/corrections')).toEqual([
    { id: 1 },
    { id: 2 },
  ])
  expect(fetcher.mock.calls[1][0]).toContain('cursor=next+page')
})

it('改善照片送 multipart、SHA256 與冪等鍵，不手設 Content-Type', async () => {
  dimensions = [600, 400]
  const fetcher = vi.fn(async () => Response.json({ id: 'photo' }))
  vi.stubGlobal('fetch', fetcher)
  await uploadFollowUpPhoto(
    'task',
    'point',
    new File(['sample'], 'repair.jpg', { type: 'image/jpeg' }),
    'key',
  )
  const [, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
  expect(options.headers).toEqual({ 'Idempotency-Key': 'key' })
  const form = options.body as FormData
  expect(form.get('capture_source')).toBe('library')
  expect(form.get('sha256')).toBe(
    createHash('sha256')
      .update(new Uint8Array([255, 216, 255, 217]))
      .digest('hex'),
  )
  expect(form.get('file')).toBeInstanceOf(File)
  expect((form.get('file') as File).type).toBe('image/jpeg')
})

it('登記只帶 outcome、note、photo_ids', async () => {
  const fetcher = vi.fn(async () => Response.json({}))
  vi.stubGlobal('fetch', fetcher)
  await registerFollowUp('task', 'point', {
    outcome: 'IMPROVED',
    note: '已補強',
    photo_ids: ['photo'],
  })
  const [, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
  expect(options.body).toBe(
    JSON.stringify({
      outcome: 'IMPROVED',
      note: '已補強',
      photo_ids: ['photo'],
    }),
  )
})
