import { useId } from 'react'

import {
  PHOTO_LOADING_TEXT,
  PhotoRetryFace,
  PhotoUnavailableHint,
  usePhotoLoad,
} from './PhotoImage'
import './patterns.css'

/**
 * UDS-R36：縮圖維持4:3框且不裁切，說明在圖下；可選擇交給原比例預覽。
 * 讀取中框內顯示載入提示，不是一塊全黑；讀不到時框內改成重試鈕，
 * 框下給簡短做法（#1305）。
 */
export function Thumb({
  src,
  alt,
  caption,
  onOpen,
}: {
  src: string
  alt: string
  caption?: string
  onOpen?: () => void
}) {
  const load = usePhotoLoad(src)
  const hintId = useId()
  const loadingId = useId()
  const failed = load.state === 'error'
  const image = (
    <>
      {load.state === 'loading' && (
        <span className="photo-loading-face" id={loadingId}>
          {PHOTO_LOADING_TEXT}
        </span>
      )}
      <img
        alt={alt}
        key={load.imgKey}
        loading="lazy"
        onError={load.onError}
        onLoad={load.onLoad}
        src={load.src}
      />
    </>
  )
  return (
    <figure className="thumb">
      {failed ? (
        <div className="thumb-image">
          <PhotoRetryFace
            alt={alt}
            describedBy={hintId}
            onRetry={load.retry}
          />
        </div>
      ) : onOpen ? (
        <button
          type="button"
          className="thumb-image"
          onClick={onOpen}
          aria-label={`看原比例：${alt}`}
          aria-describedby={load.state === 'loading' ? loadingId : undefined}
        >
          {image}
        </button>
      ) : (
        <div aria-busy={load.state === 'loading'} className="thumb-image">
          {image}
        </div>
      )}
      {failed && <PhotoUnavailableHint id={hintId} />}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}
