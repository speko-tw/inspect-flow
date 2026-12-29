import { useState, type ImgHTMLAttributes } from 'react'

import { Button } from './Button'
import './patterns.css'

/** 照片讀不到時的統一用語；404、403、斷線在 `<img>` 分不出來，共用一句。 */
export const PHOTO_UNAVAILABLE_TITLE = '照片讀不到'
export const PHOTO_UNAVAILABLE_HINT = '請重新整理；仍不行請找系統管理員。'
export const PHOTO_LOADING_TEXT = '載入照片中…'

/**
 * 重試的請求網址。http(s)／相對網址加一個後端會忽略的 `_retry` 參數
 * （放在 # 片段之前），避免瀏覽器直接沿用剛失敗的結果；`blob:`、`data:`
 * 不能改網址，網址原樣不動，改由呼叫端重新掛載 `<img>` 或重新建立
 * `Image` 來重試。不改 API。
 */
export function withRetry(src: string, attempt: number): string {
  if (attempt === 0 || /^(blob|data):/i.test(src)) return src
  const hashAt = src.indexOf('#')
  const base = hashAt === -1 ? src : src.slice(0, hashAt)
  const fragment = hashAt === -1 ? '' : src.slice(hashAt)
  return `${base}${base.includes('?') ? '&' : '?'}_retry=${attempt}${fragment}`
}

/**
 * 一張照片的讀取生命週期：每換一次來源就是新的一輪（含 A→B→A 換回
 * 原來源），重試次數歸零，舊一輪的結果與事件都不再套用。
 * `token` 每輪每次重試都不同，可當作 `<img>` 的 key 與結果的比對。
 */
export function usePhotoAttempt(src: string) {
  const [life, setLife] = useState({ src, epoch: 0, attempt: 0 })
  let current = life
  if (life.src !== src) {
    current = { src, epoch: life.epoch + 1, attempt: 0 }
    setLife(current)
  }
  return {
    attempt: current.attempt,
    requestSrc: withRetry(src, current.attempt),
    token: `${current.epoch}:${current.attempt}`,
    retry: () =>
      setLife((prev) =>
        prev.src === src ? { ...prev, attempt: prev.attempt + 1 } : prev,
      ),
  }
}

/** 追蹤一張 `<img>` 的讀取狀態：讀取中、已載入、讀不到，並提供重試。 */
export function usePhotoLoad(src: string) {
  const life = usePhotoAttempt(src)
  const { token } = life
  const [result, setResult] = useState<{
    token: string
    state: 'loaded' | 'error'
  } | null>(null)
  return {
    state: result?.token === token ? result.state : ('loading' as const),
    src: life.requestSrc,
    /** 當作 `<img key>`：重試時重新掛載，blob／data 網址也會重新讀。 */
    imgKey: token,
    onLoad: () => setResult({ token, state: 'loaded' }),
    onError: () => setResult({ token, state: 'error' }),
    retry: life.retry,
  }
}

/** 讀不到的圖示：斜線劃過的相片框。 */
export function PhotoMissingIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="m4 16 5-5 4 4 3-3 4 4M3 3l18 18" />
    </svg>
  )
}

/**
 * 縮圖框內的「讀不到」：整個框是重試按鈕；完整做法放在框下的
 * `PhotoUnavailableHint`（小縮圖框內放不下整句）。
 */
export function PhotoRetryFace({
  alt,
  describedBy,
  onRetry,
}: {
  alt: string
  describedBy?: string
  onRetry: () => void
}) {
  return (
    <button
      aria-describedby={describedBy}
      aria-label={`${PHOTO_UNAVAILABLE_TITLE}，重試：${alt}`}
      className="photo-unavailable photo-unavailable-face"
      onClick={onRetry}
      type="button"
    >
      <PhotoMissingIcon />
      <strong>{PHOTO_UNAVAILABLE_TITLE}</strong>
      <span>點一下重試</span>
    </button>
  )
}

/** 縮圖框下方的簡短做法。 */
export function PhotoUnavailableHint({ id }: { id: string }) {
  return (
    <p className="photo-unavailable-hint" id={id}>
      {PHOTO_UNAVAILABLE_HINT}
    </p>
  )
}

/**
 * 一般大小照片讀不到時取代破圖：說明、簡短做法與重試鈕。
 * 外層已是按鈕（不能再放按鈕或 div）時傳 `interactive={false}`：只輸出
 * 行內元素、沒有重試鈕與 group；外層用 `aria-describedby` 指向
 * `messageId` 讀出原因。
 */
export function PhotoUnavailable({
  alt,
  interactive = true,
  messageId,
  onRetry,
}: {
  alt: string
  interactive?: boolean
  messageId?: string
  onRetry: () => void
}) {
  if (!interactive) {
    return (
      <span
        className="photo-unavailable photo-unavailable-block"
        id={messageId}
      >
        <PhotoMissingIcon />
        <strong>{PHOTO_UNAVAILABLE_TITLE}</strong>
        <span>{PHOTO_UNAVAILABLE_HINT}</span>
      </span>
    )
  }
  return (
    <div
      aria-label={`${PHOTO_UNAVAILABLE_TITLE}：${alt}`}
      className="photo-unavailable photo-unavailable-block"
      id={messageId}
      role="group"
    >
      <PhotoMissingIcon />
      <strong>{PHOTO_UNAVAILABLE_TITLE}</strong>
      <span>{PHOTO_UNAVAILABLE_HINT}</span>
      <Button onClick={onRetry} type="button" variant="secondary">
        重試
      </Button>
    </div>
  )
}

/**
 * 會處理讀取失敗的 `<img>`：讀取中顯示提示、讀不到時換成說明與重試，
 * 不留瀏覽器的破圖。替代文字照常交給 `<img>`。
 */
export function PhotoImage({
  alt,
  interactive = true,
  messageId,
  src,
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError' | 'onLoad'> & {
  src: string
  alt: string
  /** 外層已是按鈕時設為 false，讀不到時不放重試鈕。 */
  interactive?: boolean
  /** 讀不到說明的 id，外層按鈕可用 `aria-describedby` 指向它。 */
  messageId?: string
}) {
  const load = usePhotoLoad(src)
  if (load.state === 'error') {
    return (
      <PhotoUnavailable
        alt={alt}
        interactive={interactive}
        messageId={messageId}
        onRetry={load.retry}
      />
    )
  }
  return (
    // 外框只在讀取中蓋一層提示，不推動版面；圖片的版面樣式照舊。
    // 讀取中用可讀文字加 aria-busy，不用 aria-live，清單多張時不逐張朗讀。
    <span
      aria-busy={load.state === 'loading'}
      className="photo-image"
      data-state={load.state}
    >
      {load.state === 'loading' && (
        <span className="photo-loading-label">{PHOTO_LOADING_TEXT}</span>
      )}
      <img
        {...rest}
        alt={alt}
        key={load.imgKey}
        onError={load.onError}
        onLoad={load.onLoad}
        src={load.src}
      />
    </span>
  )
}
