import { useState, type ImgHTMLAttributes } from 'react'

import { Button } from './Button'
import './patterns.css'

/** 照片讀不到時的統一用語；404、403、斷線在 `<img>` 分不出來，共用一句。 */
export const PHOTO_UNAVAILABLE_TITLE = '照片讀不到'
export const PHOTO_UNAVAILABLE_HINT = '請重新整理；仍不行請找系統管理員。'
export const PHOTO_LOADING_TEXT = '載入照片中…'

/**
 * 重試時加一個不影響後端判斷的參數，避免瀏覽器直接沿用剛失敗的結果。
 * 後端忽略未知的查詢參數；不改 API。
 */
export function withRetry(src: string, attempt: number): string {
  if (attempt === 0) return src
  return `${src}${src.includes('?') ? '&' : '?'}_retry=${attempt}`
}

/**
 * 追蹤一張 `<img>` 的讀取狀態：讀取中、已載入、讀不到，並提供重試。
 * 換 `src` 就回到讀取中，過期的事件不會覆蓋新來源的狀態。
 */
export function usePhotoLoad(src: string) {
  const [retry, setRetry] = useState({ src, attempt: 0 })
  const attempt = retry.src === src ? retry.attempt : 0
  const key = `${attempt}|${src}`
  const [result, setResult] = useState<{
    key: string
    state: 'loaded' | 'error'
  } | null>(null)
  const state = result?.key === key ? result.state : 'loading'
  return {
    state,
    src: withRetry(src, attempt),
    onLoad: () => setResult({ key, state: 'loaded' }),
    onError: () => setResult({ key, state: 'error' }),
    retry: () => setRetry({ src, attempt: attempt + 1 }),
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
 * 外層已是按鈕（不能再放按鈕）時傳 `interactive={false}`，只顯示說明。
 */
export function PhotoUnavailable({
  alt,
  interactive = true,
  onRetry,
}: {
  alt: string
  interactive?: boolean
  onRetry: () => void
}) {
  return (
    <div
      aria-label={`${PHOTO_UNAVAILABLE_TITLE}：${alt}`}
      className="photo-unavailable photo-unavailable-block"
      role="group"
    >
      <PhotoMissingIcon />
      <strong>{PHOTO_UNAVAILABLE_TITLE}</strong>
      <span>{PHOTO_UNAVAILABLE_HINT}</span>
      {interactive && (
        <Button onClick={onRetry} type="button" variant="secondary">
          重試
        </Button>
      )}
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
  src,
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError' | 'onLoad'> & {
  src: string
  alt: string
  /** 外層已是按鈕時設為 false，讀不到時不放重試鈕。 */
  interactive?: boolean
}) {
  const load = usePhotoLoad(src)
  if (load.state === 'error') {
    return (
      <PhotoUnavailable
        alt={alt}
        interactive={interactive}
        onRetry={load.retry}
      />
    )
  }
  return (
    // 外框只在讀取中蓋一層提示，不推動版面；圖片的版面樣式照舊。
    <span className="photo-image" data-state={load.state}>
      {load.state === 'loading' && (
        <span aria-hidden="true" className="photo-loading-label">
          {PHOTO_LOADING_TEXT}
        </span>
      )}
      <img
        {...rest}
        alt={alt}
        onError={load.onError}
        onLoad={load.onLoad}
        src={load.src}
      />
    </span>
  )
}
