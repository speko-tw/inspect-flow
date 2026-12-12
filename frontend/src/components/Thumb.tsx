import './patterns.css'

/** UDS-R36：縮圖維持4:3框且不裁切，說明在圖下；可選擇交給原比例預覽。 */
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
  const image = <img src={src} alt={alt} loading="lazy" />
  return (
    <figure className="thumb">
      {onOpen ? (
        <button
          type="button"
          className="thumb-image"
          onClick={onOpen}
          aria-label={`看原比例：${alt}`}
        >
          {image}
        </button>
      ) : (
        <div className="thumb-image">{image}</div>
      )}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}
