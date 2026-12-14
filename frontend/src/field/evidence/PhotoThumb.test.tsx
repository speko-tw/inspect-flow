import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { PhotoThumb } from './PhotoThumb'
import { photo } from './testFixtures'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('縮圖載入前預留來源比例，載入縮圖後仍維持版面比例', () => {
  const images: { onload: (() => void) | null }[] = []
  vi.stubGlobal(
    'Image',
    class {
      onload = null
      onerror = null
      naturalWidth = 640
      naturalHeight = 427
      constructor() {
        images.push(this)
      }
      set src(_value: string) {}
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const p = photo()
  render(
    <PhotoThumb
      src="/photo"
      alt="現場照片"
      layer={{ ...p.layer, enabled: false }}
      labels={p.labels}
      render={p.layer_render}
      timezone={p.label_timezone}
      width={1200}
      height={800}
    />,
  )
  const canvas = screen.getByRole('img', {
    name: '現場照片',
  }) as HTMLCanvasElement
  // UDS-R36：縮圖固定在 4:3 的黑底框內（比例由框決定），畫布本身不帶比例。
  const frame = canvas.closest('.thumb-image')
  expect(frame).not.toBeNull()
  expect((frame as HTMLElement).style.aspectRatio).toBe('')
  expect(canvas.style.aspectRatio).toBe('')
  act(() => images[0].onload?.())
  expect(canvas.width).toBe(640)
  expect(canvas.height).toBe(427)
})

it('大預覽依原比例顯示，縮圖可作為看原比例的入口', () => {
  const p = photo()
  const onOpen = vi.fn()
  const view = render(
    <>
      <PhotoThumb
        src="/photo"
        alt="現場照片"
        layer={{ ...p.layer, enabled: false }}
        labels={p.labels}
        render={p.layer_render}
        timezone={p.label_timezone}
        width={1200}
        height={800}
        onOpen={onOpen}
      />
      <PhotoThumb
        src="/photo"
        alt="現場照片（原比例）"
        layer={{ ...p.layer, enabled: false }}
        labels={p.labels}
        render={p.layer_render}
        timezone={p.label_timezone}
        width={1200}
        height={800}
        size="preview"
      />
    </>,
  )
  const open = screen.getByRole('button', { name: '看原比例：現場照片' })
  fireEvent.click(open)
  expect(onOpen).toHaveBeenCalledTimes(1)
  const preview = view.container.querySelector('.thumb-image-preview')
  expect((preview as HTMLElement).style.aspectRatio).toBe('1200 / 800')
})

it.each(['omitted_too_small', 'applied'] as const)(
  '縮圖遵照伺服器 %s 狀態',
  async (state) => {
    const layerModule = await import('./labelLayer')
    const draw = vi.spyOn(layerModule, 'drawLabelLayer').mockReturnValue(null)
    const images: { onload: (() => void) | null }[] = []
    vi.stubGlobal(
      'Image',
      class {
        onload = null
        onerror = null
        naturalWidth = 640
        naturalHeight = 427
        constructor() {
          images.push(this)
        }
        set src(_value: string) {}
      },
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    const p = photo()
    render(
      <PhotoThumb
        src="/photo"
        alt="現場照片"
        layer={p.layer}
        labels={p.labels}
        width={1200}
        height={800}
        timezone="UTC"
        render={{ render_state: state, effective_size: 'small' }}
      />,
    )
    act(() => images[0].onload?.())
    expect(draw).toHaveBeenCalledTimes(state === 'applied' ? 1 : 0)
    if (state === 'applied') {
      expect(draw).toHaveBeenCalledWith(
        expect.any(HTMLCanvasElement),
        { ...p.layer, size: 'small' },
        p.labels,
        false,
        'UTC',
        { width: 1200, height: 800 },
      )
    }
  },
)
