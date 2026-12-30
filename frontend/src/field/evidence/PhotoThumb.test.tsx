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

it('載入失敗後來源更新可恢復，過期回呼不覆蓋新來源', () => {
  const images: {
    onload: (() => void) | null
    onerror: (() => void) | null
    src: string
  }[] = []
  vi.stubGlobal(
    'Image',
    class {
      onload = null
      onerror = null
      src = ''
      naturalWidth = 640
      naturalHeight = 427
      constructor() {
        images.push(this)
      }
    },
  )
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D)
  const p = photo()
  const props = {
    alt: '現場照片',
    layer: p.layer,
    labels: p.labels,
    render: { ...p.layer_render, render_state: 'disabled' as const },
    timezone: p.label_timezone,
    width: 1200,
    height: 800,
  }
  const view = render(<PhotoThumb {...props} src="/photo?v=1" />)
  expect(images).toHaveLength(1)
  const staleError = images[0].onerror
  act(() => images[0].onerror?.())
  expect(
    screen.getByRole('button', { name: '照片讀不到，重試：現場照片' }),
  ).toHaveAccessibleDescription('請重新整理；仍不行請找系統管理員。')
  expect(screen.getByText('照片讀不到')).toBeVisible()
  view.rerender(<PhotoThumb {...props} src="/photo?v=2" />)
  expect(images).toHaveLength(2)
  expect(images[1].src).toBe('/photo?v=2')
  act(() => images[1].onload?.())
  expect(screen.queryByText('照片讀不到')).toBeNull()
  expect(screen.getByRole('img', { name: '現場照片' }).tagName).toBe('CANVAS')
  expect(drawImage).toHaveBeenCalledTimes(1)
  act(() => staleError?.())
  expect(screen.queryByText('照片讀不到')).toBeNull()
})

it('#1305：讀不到時顯示說明，重試才重新請求且成功後恢復', () => {
  const images: {
    onload: (() => void) | null
    onerror: (() => void) | null
    src: string
  }[] = []
  vi.stubGlobal(
    'Image',
    class {
      onload = null
      onerror = null
      src = ''
      naturalWidth = 640
      naturalHeight = 427
      constructor() {
        images.push(this)
      }
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const p = photo()
  const onOpen = vi.fn()
  render(
    <PhotoThumb
      alt="現場照片"
      height={800}
      labels={p.labels}
      layer={p.layer}
      onOpen={onOpen}
      render={{ ...p.layer_render, render_state: 'disabled' as const }}
      src="/photo?v=1"
      timezone={p.label_timezone}
      width={1200}
    />,
  )
  act(() => images[0].onerror?.())
  // 讀不到時框內不再是「看原比例」，避免點了開出一張壞圖。
  expect(screen.queryByRole('button', { name: /看原比例/ })).toBeNull()
  fireEvent.click(
    screen.getByRole('button', { name: '照片讀不到，重試：現場照片' }),
  )
  expect(onOpen).not.toHaveBeenCalled()
  expect(images).toHaveLength(2)
  expect(images[1].src).toBe('/photo?v=1&_retry=1')
  expect(screen.queryByText('照片讀不到')).toBeNull()
  act(() => images[1].onerror?.())
  expect(screen.getByText('照片讀不到')).toBeVisible()
  fireEvent.click(
    screen.getByRole('button', { name: '照片讀不到，重試：現場照片' }),
  )
  expect(images[2].src).toBe('/photo?v=1&_retry=2')
  act(() => images[2].onload?.())
  expect(screen.queryByText('照片讀不到')).toBeNull()
  expect(
    screen.getByRole('button', { name: '看原比例：現場照片' }),
  ).toBeVisible()
})

function stubImages() {
  const images: {
    onload: (() => void) | null
    onerror: (() => void) | null
    src: string
  }[] = []
  vi.stubGlobal(
    'Image',
    class {
      onload = null
      onerror = null
      src = ''
      naturalWidth = 640
      naturalHeight = 427
      constructor() {
        images.push(this)
      }
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  return images
}

function thumbProps(src: string) {
  const p = photo()
  return {
    alt: '現場照片',
    height: 800,
    labels: p.labels,
    layer: p.layer,
    render: { ...p.layer_render, render_state: 'disabled' as const },
    src,
    timezone: p.label_timezone,
    width: 1200,
  }
}

it.each([
  ['blob:http://localhost/abc', 'blob:http://localhost/abc'],
  ['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'],
  ['/photo/1#frag', '/photo/1?_retry=1#frag'],
  ['/photo/1?v=1#frag', '/photo/1?v=1&_retry=1#frag'],
])('#1305：%s 重試時請求的網址是 %s', (src, expected) => {
  const images = stubImages()
  render(<PhotoThumb {...thumbProps(src)} />)
  act(() => images[0].onerror?.())
  fireEvent.click(
    screen.getByRole('button', { name: '照片讀不到，重試：現場照片' }),
  )
  // blob／data 網址不變，也要重新建立一次 Image 來重讀。
  expect(images).toHaveLength(2)
  expect(images[1].src).toBe(expected)
})

it('#1305：A 失敗、換 B、換回 A：重新讀 A，不先顯示舊錯誤，次數歸零', () => {
  const images = stubImages()
  const view = render(<PhotoThumb {...thumbProps('/a')} />)
  act(() => images[0].onerror?.())
  fireEvent.click(
    screen.getByRole('button', { name: '照片讀不到，重試：現場照片' }),
  )
  act(() => images[1].onerror?.())
  view.rerender(<PhotoThumb {...thumbProps('/b')} />)
  view.rerender(<PhotoThumb {...thumbProps('/a')} />)
  expect(screen.queryByText('照片讀不到')).toBeNull()
  const last = images[images.length - 1]
  expect(last.src).toBe('/a')
  act(() => last.onload?.())
  expect(screen.getByRole('img', { name: '現場照片' }).tagName).toBe('CANVAS')
})
