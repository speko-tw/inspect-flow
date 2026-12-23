import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { AlbumSelection } from './AlbumSelection'
import { COVERAGE } from './testFixtures'

const { prepare, thumbnail } = vi.hoisted(() => ({
  prepare: vi.fn(),
  thumbnail: vi.fn(),
}))
vi.mock('./albumImages', () => ({
  prepareAlbumPhoto: prepare,
  albumThumbnail: thumbnail,
}))

beforeEach(() => {
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:small'),
    revokeObjectURL: vi.fn(),
  })
  thumbnail.mockResolvedValue(new Blob(['thumb']))
  prepare.mockResolvedValue({
    blob: new Blob(['field']),
    sha256: 'hash',
    capturedAt: null,
  })
})

it('#1249 多張共用歸屬、可個別改註記，處理失敗的保留且成功不重送', async () => {
  const files = ['a.jpg', 'b.jpg', 'c.jpg'].map(
    (name) => new File(['DEMO'], name, { type: 'image/jpeg' }),
  )
  prepare.mockRejectedValueOnce(new Error('broken'))
  const onReady = vi.fn()
  const done = vi.fn()
  render(
    <AlbumSelection
      files={files}
      item={COVERAGE.items[0]}
      initial={{ overview: false, pointIds: [COVERAGE.items[0].points[0].id] }}
      onReady={onReady}
      onDone={done}
      onCancel={vi.fn()}
    />,
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: '上傳 3 張照片',
      }),
    ).toBeEnabled(),
  )
  fireEvent.change(screen.getByLabelText('共用照片註記'), {
    target: { value: 'DEMO 共用註記' },
  })
  fireEvent.click(screen.getByText('第 2 張個別設定'))
  fireEvent.change(screen.getByLabelText('第 2 張照片註記'), {
    target: { value: '只有第二張' },
  })
  fireEvent.click(screen.getByRole('button', { name: '上傳 3 張照片' }))
  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(2))
  expect(onReady.mock.calls[0][0].request.caption).toBe('只有第二張')
  expect(onReady.mock.calls[1][0].request.caption).toBe('DEMO 共用註記')
  expect(done).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '上傳 1 張照片' }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(onReady).toHaveBeenCalledTimes(3)
})

it('#1249 縮圖逐張解碼，卸載後不再開始下一張', async () => {
  const pending: Array<(blob: Blob) => void> = []
  thumbnail.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        pending.push(resolve)
      }),
  )
  const files = [1, 2, 3].map((index) => new File(['DEMO'], `${index}.jpg`))
  const view = render(
    <AlbumSelection
      files={files}
      item={COVERAGE.items[0]}
      initial={{ overview: true, pointIds: [] }}
      onReady={vi.fn()}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  expect(thumbnail).toHaveBeenCalledTimes(1)
  pending[0](new Blob(['thumb']))
  await waitFor(() => expect(thumbnail).toHaveBeenCalledTimes(2))
  view.unmount()
  pending[1](new Blob(['thumb']))
  await Promise.resolve()
  expect(thumbnail).toHaveBeenCalledTimes(2)
})
