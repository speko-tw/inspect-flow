import { useEffect, useRef, useState } from 'react'

import { Notice } from '../../ui/Notice'

import { drawLabelLayer } from './labelLayer'
import type { LayerLabels, LayerRender, StoredLayer } from './types'

/**
 * 現場清單縮圖：載入乾淨的現場版，再依讀回的圖層設定在前端合成預覽
 * （FEV-R23）。不取內業版檔案，圖層放不下就只顯示照片，不影響保存。
 *
 * 瀏覽器不支援畫布時退回一般 `<img>`，照片仍看得到。
 *
 * UDS-R36：縮圖固定 4:3 黑底框、`contain` 不裁切；`size="preview"` 的
 * 大預覽依原比例顯示。傳入 `onOpen` 時整張縮圖是「看原比例」的入口。
 */
export function PhotoThumb({
  src,
  alt,
  layer,
  labels,
  width,
  height,
  render,
  timezone,
  size = 'thumb',
  onOpen,
  expanded,
}: {
  src: string
  alt: string
  layer: StoredLayer
  labels: LayerLabels
  width: number
  height: number
  render: LayerRender
  timezone: string
  size?: 'thumb' | 'preview'
  /** 縮圖才有：開啟原比例預覽。 */
  onOpen?: () => void
  /** 原比例預覽目前是否展開，供輔助科技讀出。 */
  expanded?: boolean
}) {
  // RG-M25：框先佔住位置，圖片載入後不會把操作結果推離視窗；
  // 縮圖固定 4:3，大預覽依來源比例。
  const frameStyle =
    size === 'preview' ? { aspectRatio: `${width} / ${height}` } : undefined
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [loaded, setLoaded] = useState<{
    src: string
    mode: 'canvas' | 'plain' | 'error'
  } | null>(null)
  // 換來源即離開舊的錯誤狀態；畫布始終掛載，下一次 effect 才有載入目標。
  const mode = loaded?.src === src ? loaded.mode : 'loading'

  useEffect(() => {
    const target = canvas.current
    if (!target) return
    let active = true
    const image = new Image()
    image.onload = () => {
      if (!active) return
      const ctx = target.getContext('2d')
      if (!ctx) {
        setLoaded({ src, mode: 'plain' })
        return
      }
      setLoaded({ src, mode: 'canvas' })
      target.width = image.naturalWidth
      target.height = image.naturalHeight
      ctx.drawImage(image, 0, 0)
      if (
        render.render_state !== 'omitted_too_small' &&
        render.render_state !== 'disabled'
      ) {
        drawLabelLayer(
          target,
          { ...layer, size: render.effective_size ?? layer.size },
          labels,
          false,
          timezone,
          { width, height },
        )
      }
    }
    image.onerror = () => {
      if (active) setLoaded({ src, mode: 'error' })
    }
    image.src = src
    return () => {
      active = false
      image.onload = null
      image.onerror = null
    }
  }, [labels, layer, src, render, timezone, width, height])

  const content = (
    <>
      <canvas
        aria-label={alt}
        aria-busy={mode === 'loading'}
        className="evidence-thumb"
        ref={canvas}
        role="img"
        style={
          mode === 'canvas' || mode === 'loading'
            ? undefined
            : { display: 'none' }
        }
      />
      {mode === 'loading' && (
        // 圖片以 aria-busy 表達載入；避免每張縮圖各自插入 live region，
        // 淹沒實際儲存結果與上傳狀態的播報。
        <div aria-hidden="true">
          <Notice
            variant="info"
            autoReveal={false}
            className="evidence-thumb-loading"
          >
            載入照片中…
          </Notice>
        </div>
      )}
      {mode === 'plain' && (
        <img
          alt={alt}
          className="evidence-thumb"
          onError={() => setLoaded({ src, mode: 'error' })}
          src={src}
        />
      )}
      {mode === 'error' && (
        <p
          className="evidence-thumb evidence-thumb-missing"
          role="img"
          aria-label={alt}
        >
          照片預覽無法載入
        </p>
      )}
    </>
  )
  const frameClass = [
    'thumb-image',
    size === 'preview' ? 'thumb-image-preview' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <figure
      className={['thumb', size === 'preview' ? 'thumb-preview' : '']
        .filter(Boolean)
        .join(' ')}
    >
      {onOpen ? (
        <button
          type="button"
          className={frameClass}
          style={frameStyle}
          onClick={onOpen}
          aria-expanded={expanded}
          aria-label={`看原比例：${alt}`}
        >
          {content}
        </button>
      ) : (
        <div className={frameClass} style={frameStyle}>
          {content}
        </div>
      )}
    </figure>
  )
}
