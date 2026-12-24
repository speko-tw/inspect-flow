import { beforeEach, expect, it, vi } from 'vitest'

import { albumThumbnail, prepareAlbumPhoto } from './albumImages'
import { canvasToJpeg, loadImageSource, sha256Hex } from './imageEdit'

vi.mock('./captureTime', () => ({ readCaptureTime: vi.fn(async () => null) }))
vi.mock('./imageEdit', () => ({
  loadImageSource: vi.fn(),
  renderBase: vi.fn(),
  renderFieldVersion: vi.fn(),
  canvasToJpeg: vi.fn(),
  sha256Hex: vi.fn(),
}))
const release = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(loadImageSource).mockResolvedValue({
    image: {} as CanvasImageSource,
    width: 1000,
    height: 800,
    release,
  })
  vi.mocked(canvasToJpeg).mockResolvedValue(new Blob(['DEMO']))
  vi.mocked(sha256Hex).mockResolvedValue('digest')
})

it('#1249 現場版使用既有壓縮與雜湊，完成後釋放原圖', async () => {
  expect(
    await prepareAlbumPhoto(new File(['DEMO'], 'demo.jpg')),
  ).toMatchObject({ sha256: 'digest', capturedAt: null })
  expect(release).toHaveBeenCalledOnce()
})

it('#1249 縮圖壓縮失敗也會釋放解碼來源', async () => {
  vi.mocked(canvasToJpeg).mockRejectedValueOnce(new Error('canvas failed'))
  await expect(albumThumbnail(new File(['DEMO'], 'demo.jpg'))).rejects.toThrow(
    'canvas failed',
  )
  expect(release).toHaveBeenCalledOnce()
})
