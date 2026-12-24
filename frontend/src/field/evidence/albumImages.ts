import { readCaptureTime } from './captureTime'
import {
  canvasToJpeg,
  loadImageSource,
  renderBase,
  renderFieldVersion,
  sha256Hex,
} from './imageEdit'

/** 先縮成小圖再顯示；清單不持有所有原圖的解碼記憶體。 */
export async function albumThumbnail(file: File): Promise<Blob> {
  const source = await loadImageSource(file)
  try {
    return await canvasToJpeg(renderBase(source, 0, 320))
  } finally {
    source.release()
  }
}

/** 每次只處理一張現場版，沿用單張的去 metadata、壓縮與雜湊流程。 */
export async function prepareAlbumPhoto(file: File) {
  const capturedAt = await readCaptureTime(file)
  const source = await loadImageSource(file)
  try {
    const blob = await canvasToJpeg(
      renderFieldVersion(source, {
        rotation: 0,
        brightness: 0,
      }),
    )
    return { blob, sha256: await sha256Hex(blob), capturedAt }
  } finally {
    source.release()
  }
}
