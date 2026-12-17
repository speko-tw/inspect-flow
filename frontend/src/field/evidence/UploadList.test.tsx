import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UploadList } from './UploadList'
import type { QueuedUpload } from './useUploadQueue'

const original = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'scrollIntoView',
)
const scroll = vi.fn()
beforeEach(() => {
  scroll.mockClear()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scroll,
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  if (original)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', original)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

it.each(['failed', 'rejected'] as const)(
  '上傳轉為 %s 時先揭露再聚焦錯誤，即使使用者原本在輸入',
  (status) => {
    const entry: QueuedUpload = {
      localId: 'DEMO-upload',
      itemTitle: 'DEMO查核項目',
      targetText: '項次1',
      caption: '',
      previewUrl: '/DEMO.jpg',
      status: 'sending',
      retry: 0,
      message: '請重新選取照片。',
    }
    const viewFor = (upload: QueuedUpload) => (
      <>
        <input aria-label="註記" />
        <UploadList
          uploads={[upload]}
          onResend={vi.fn()}
          onAbandon={vi.fn()}
        />
      </>
    )
    const view = render(viewFor(entry))
    const input = screen.getByRole('textbox')
    input.focus()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    expect(scroll).not.toHaveBeenCalled()
    view.rerender(viewFor({ ...entry, status }))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveAttribute('tabindex', '-1')
    expect(alert).toHaveFocus()
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(scroll.mock.invocationCallOrder[0]).toBeLessThan(
      focus.mock.invocationCallOrder[0],
    )
  },
)
