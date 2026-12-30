import { useRef } from 'react'
import { Button, Thumb } from '../components'
import type { CaptureSource } from '../sheets'
import { RequiredMark } from '../ui/Form'
import { newIdempotencyKey } from '../field/uploadQueue/idempotencyKey'
import type { DeficiencyPhoto, DeficiencyPhotoQueue } from './types'

/** 改善照片只送進現場層級佇列，不從分頁自行上傳（SHT-R72、R73）。 */
export function PhotoPicker({
  sheetId,
  deficiencyId,
  pointId,
  itemTitle,
  queue,
  photos,
  locked,
  required,
}: {
  sheetId: string
  deficiencyId: string
  pointId: string
  itemTitle: string
  queue?: DeficiencyPhotoQueue
  photos: readonly DeficiencyPhoto[]
  locked: boolean
  required: boolean
}) {
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  function select(files: FileList | null, source: CaptureSource) {
    if (!queue || locked) return
    for (const file of Array.from(files ?? [])) {
      queue.enqueue({
        key: newIdempotencyKey(),
        sheetId,
        deficiencyId,
        pointId,
        itemTitle,
        file,
        captureSource: source,
      })
    }
  }
  const uploaded = photos.filter(
    (photo) => photo.status === 'uploaded' && photo.photoId,
  )
  const missingRequired = required && uploaded.length === 0
  return (
    <fieldset className="deficiency-photo-picker" disabled={locked}>
      <legend>
        改善後照片
        {required ? <RequiredMark announce /> : '（選填）'}
      </legend>
      <div className="deficiency-photo-actions">
        <Button
          type="button"
          disabled={!queue}
          aria-describedby={
            !queue ? 'deficiency-upload-unavailable' : undefined
          }
          onClick={() => camera.current?.click()}
        >
          拍照 +
        </Button>
        <Button
          type="button"
          disabled={!queue}
          aria-describedby={
            !queue ? 'deficiency-upload-unavailable' : undefined
          }
          onClick={() => library.current?.click()}
        >
          從相簿選
        </Button>
      </div>
      <p
        className={missingRequired ? 'deficiency-photo-hint' : undefined}
        role={missingRequired ? 'alert' : undefined}
      >
        <span>
          {missingRequired
            ? '請至少附一張改善後照片'
            : '已改善至少要附 1 張改善後照片'}
        </span>
        <span>；還沒好可先登記「改善中」。</span>
      </p>
      {!queue && (
        <p id="deficiency-upload-unavailable">
          目前無法上傳改善後照片，請稍後再試。已填的內容會保留。
        </p>
      )}
      <input
        hidden
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="拍照上傳改善後照片"
        onChange={(event) => {
          select(event.target.files, 'camera')
          event.target.value = ''
        }}
      />
      <input
        hidden
        ref={library}
        type="file"
        accept="image/*"
        multiple
        aria-label="從相簿選改善後照片"
        onChange={(event) => {
          select(event.target.files, 'library')
          event.target.value = ''
        }}
      />
      <div className="deficiency-photos">
        {photos.map((photo, index) => (
          <div key={photo.key}>
            <Thumb
              src={photo.previewUrl}
              alt="改善後照片"
              caption={
                photo.status === 'uploaded'
                  ? '已上傳'
                  : photo.status === 'failed'
                    ? '傳送失敗'
                    : '上傳中'
              }
            />
            {photo.status === 'failed' && (
              <>
                <p role="alert">{photo.message || '照片尚未傳成功。'}</p>
                {photo.retryable !== false && (
                  <Button
                    type="button"
                    aria-label={`手動重送第 ${index + 1} 張改善後照片`}
                    onClick={() => queue?.retry(photo.key)}
                  >
                    手動重送
                  </Button>
                )}
                <Button
                  type="button"
                  aria-label={`放棄第 ${index + 1} 張改善後照片`}
                  onClick={() => queue?.discard(photo.key)}
                >
                  放棄這張照片
                </Button>
              </>
            )}
          </div>
        ))}
      </div>
    </fieldset>
  )
}
