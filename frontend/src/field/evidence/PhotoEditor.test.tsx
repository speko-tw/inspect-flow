import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { INITIAL_EDITOR_STATE, PhotoEditor } from './PhotoEditor'
import { photo } from './testFixtures'

vi.mock('./imageEdit', async (original) => ({
  ...(await original<typeof import('./imageEdit')>()),
  renderBase: vi.fn(() => ({ width: 227, height: 227 })),
  withBrightness: vi.fn((canvas) => canvas),
}))
vi.mock('./labelLayer', async (original) => ({
  ...(await original<typeof import('./labelLayer')>()),
  drawLabelLayer: vi.fn(),
}))

afterEach(() => vi.restoreAllMocks())

it.each([227, 1200])('照片短邊 %i 的提示不阻擋確認上傳', (edge) => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  render(
    <PhotoEditor
      source={{
        width: edge,
        height: edge,
        image: {} as CanvasImageSource,
        release: vi.fn(),
      }}
      labels={photo().labels}
      state={INITIAL_EDITOR_STATE}
      busy={false}
      error=""
      onChange={vi.fn()}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />,
  )
  expect(Boolean(screen.queryByText('照片太小，標示不會合成'))).toBe(
    edge === 227,
  )
  expect(
    screen.getByRole('button', { name: '下一步：歸屬與註記' }),
  ).toBeEnabled()
})

it('驗證錯誤出現時捲動並聚焦錯誤訊息', () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  )
  const scrollIntoView = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  try {
    render(
      <PhotoEditor
        source={{
          width: 1200,
          height: 800,
          image: {} as CanvasImageSource,
          release: vi.fn(),
        }}
        labels={photo().labels}
        state={INITIAL_EDITOR_STATE}
        busy={false}
        error="照片資料無效。"
        onChange={vi.fn()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveFocus()
    expect(scrollIntoView).toHaveBeenCalled()
  } finally {
    if (descriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        descriptor,
      )
    } else {
      delete (HTMLElement.prototype as { scrollIntoView?: () => void })
        .scrollIntoView
    }
  }
})
