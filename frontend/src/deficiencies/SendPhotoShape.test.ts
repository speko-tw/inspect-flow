import { afterEach, expect, it, vi } from 'vitest'
import { setSheetsTransport } from '../sheets'
import { UnreadableResponseError } from '../sheets/writeGuard'
import { followUpPhotoSender } from './sendPhoto'

vi.mock('../field/evidence/albumImages', () => ({
  prepareAlbumPhoto: async () => ({
    blob: new Blob(['x']),
    sha256: 'a'.repeat(64),
    capturedAt: '2026-12-27T00:00:00Z',
  }),
}))

let restore: (() => void) | undefined
afterEach(() => restore?.())

const input = {
  taskId: 'sheet-1',
  deficiencyId: 'def-1',
  key: 'k1',
  file: new File(['x'], 'a.jpg'),
  captureSource: 'library' as const,
  capturedAt: '2026-12-27T00:00:00Z',
}

it('改善照片收據缺欄位：不當成功，不自動重傳，改成可手動重送（同鍵不會重複）', async () => {
  restore = setSheetsTransport(async () => ({
    status: 201,
    replayed: false,
    data: {} as never,
  }))
  const send = followUpPhotoSender(input)
  await expect(
    send(new AbortController().signal, async () => {}),
  ).rejects.toBeInstanceOf(UnreadableResponseError)
})

it('改善照片收據完整：照常回傳', async () => {
  restore = setSheetsTransport(async () => ({
    status: 201,
    replayed: false,
    data: { id: 'photo-1' } as never,
  }))
  const receipt = await followUpPhotoSender(input)(
    new AbortController().signal,
    async () => {},
  )
  expect(receipt.id).toBe('photo-1')
})
