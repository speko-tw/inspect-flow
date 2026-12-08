import { beforeEach, describe, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { readHistory, registerFollowUp, uploadFollowUpPhoto } from './api'

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('CMV 內業 API 傳輸', () => {
  it('沿 cursor 取完更正歷史，保留專用查詢', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [{ id: 1 }],
            next_cursor: 'next page',
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [{ id: 2 }],
            next_cursor: null,
          }),
        ),
      )
    expect(await readHistory('/inspection-tasks/task/corrections')).toEqual([
      { id: 1 },
      { id: 2 },
    ])
    expect(fetch.mock.calls[1][0]).toContain('cursor=next+page')
  })

  it('改善照片送 multipart、SHA256 與冪等鍵，不手設 Content-Type', async () => {
    vi.spyOn(crypto, 'subtle', 'get').mockReturnValue(
      webcrypto.subtle as SubtleCrypto,
    )
    const file = new File(['sample'], 'repair.jpg', { type: 'image/jpeg' })
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('sample').buffer,
    })
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ id: 'photo' }), { status: 201 }),
      )
    await uploadFollowUpPhoto('task', 'point', file, 'key')
    const init = fetch.mock.calls[0][1]!
    expect(init.headers).toEqual({ 'Idempotency-Key': 'key' })
    const form = init.body as FormData
    expect(form.get('capture_source')).toBe('library')
    expect(form.get('sha256')).toBe(
      'af2bdbe1aa9b6ec1e2ade1d694f41fc71a831d0268e9891562113d8a62add1bf',
    )
    expect(form.get('file')).toBeInstanceOf(File)
  })

  it('登記只帶 outcome、note、photo_ids', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 201 }))
    await registerFollowUp('task', 'point', {
      outcome: 'IMPROVED',
      note: '已補強',
      photo_ids: ['photo'],
    })
    expect(fetch.mock.calls[0][1]?.body).toBe(
      JSON.stringify({
        outcome: 'IMPROVED',
        note: '已補強',
        photo_ids: ['photo'],
      }),
    )
  })
})
