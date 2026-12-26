import { fireEvent, render, screen } from '@testing-library/react'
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
  '上傳轉為 %s 只播報佇列狀態，警示和焦點由父區塊負責',
  (status) => {
    const entry: QueuedUpload = {
      localId: 'DEMO-upload',
      itemTitle: 'DEMO查核項目',
      targetText: '檢查項目1',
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
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('上傳失敗：')
    expect(screen.getByRole('status')).toHaveTextContent('請重新選取照片。')
    expect(input).toHaveFocus()
    expect(scroll).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
  },
)

it('#1254 R1 全部重送只傳可重送失敗列的原鍵', () => {
  const resend = vi.fn()
  const uploads = (['failed', 'failed', 'rejected', 'sending'] as const).map(
    (status, i) => ({
      localId: `original-${i}`,
      itemTitle: 'DEMO',
      targetText: '檢查項目 1',
      caption: '',
      previewUrl: '/demo.jpg',
      status,
      retry: 0,
      message: '失敗',
    }),
  )
  render(
    <UploadList uploads={uploads} onResend={resend} onAbandon={vi.fn()} />,
  )
  fireEvent.click(screen.getByRole('button', { name: '全部重送' }))
  expect(resend.mock.calls).toEqual([['original-0'], ['original-1']])
})
