import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PhotoThumb } from './PhotoThumb'
import { photo } from './testFixtures'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('#1305：圖片尚未下載時明確顯示載入中，成功後移除', () => {
  const images: { onload: (() => void) | null }[] = []
  vi.stubGlobal(
    'Image',
    class {
      onload = null
      onerror = null
      naturalWidth = 1200
      naturalHeight = 800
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
      src="/demo.jpg"
      onOpen={vi.fn()}
      alt="DEMO 照片"
      layer={{ ...p.layer, enabled: false }}
      labels={p.labels}
      width={1200}
      height={800}
      render={p.layer_render}
      timezone={p.label_timezone}
    />,
  )
  expect(
    screen.getByRole('img', { name: 'DEMO 照片' }),
  ).toHaveAccessibleDescription('載入照片中…')
  expect(document.querySelector('.evidence-thumb-loading svg')).not.toBeNull()
  expect(
    screen.getByRole('button', { name: '看原比例：DEMO 照片' }),
  ).toHaveAccessibleDescription('載入照片中…')
  expect(screen.getByRole('img', { name: 'DEMO 照片' })).toHaveAttribute(
    'aria-busy',
    'true',
  )
  act(() => images[0].onload?.())
  expect(screen.queryByText('載入照片中…')).toBeNull()
  expect(screen.getByRole('img', { name: 'DEMO 照片' })).toHaveAttribute(
    'aria-busy',
    'false',
  )
  expect(screen.getByRole('img', { name: 'DEMO 照片' })).toBeVisible()
})
