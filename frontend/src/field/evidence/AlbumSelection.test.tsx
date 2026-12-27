import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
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

it('#1249 多張共用歸屬、可個別改註記，壞檔移除且成功不重送', async () => {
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
  expect(screen.getByRole('button', { name: '上傳 1 張照片' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '移除這張照片' }))
  fireEvent.click(screen.getByRole('button', { name: '移除照片' }))
  expect(done).toHaveBeenCalledWith(true)
  expect(onReady).toHaveBeenCalledTimes(2)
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

it('#1254 R1 單張只改註記仍繼承共用檢查項目，收合也能核對', async () => {
  const onReady = vi.fn()
  const item = {
    ...COVERAGE.items[0],
    points: [
      ...COVERAGE.items[0].points,
      {
        ...COVERAGE.items[0].points[0],
        id: 'second-point',
        sequence: 2,
        title: '第二項',
      },
    ],
  }
  render(
    <AlbumSelection
      files={['a', 'b'].map((x) => new File(['DEMO'], x))}
      item={item}
      initial={{ overview: false, pointIds: [item.points[0].id] }}
      onReady={onReady}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '上傳 2 張照片' }),
    ).toBeEnabled(),
  )
  fireEvent.click(screen.getByText('第 2 張個別設定'))
  fireEvent.change(screen.getByLabelText('第 2 張照片註記'), {
    target: { value: '裂縫' },
  })
  const common = screen.getByRole('group', { name: /共用設定/ })
  const boxes = within(common).getAllByRole('checkbox')
  fireEvent.click(boxes[1])
  fireEvent.click(boxes.at(-1)!)
  expect(screen.getAllByText(/對應：.*第二項/)).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: '上傳 2 張照片' }))
  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(2))
  expect(onReady.mock.calls[1][0].request).toMatchObject({
    caption: '裂縫',
    pointIds: ['second-point'],
  })
})
it('#1254 R1 移除確認在同張列內，完成後焦點到下一張', async () => {
  render(
    <AlbumSelection
      files={['a', 'b', 'c'].map((x) => new File(['DEMO'], x))}
      item={COVERAGE.items[0]}
      initial={{ overview: true, pointIds: [] }}
      onReady={vi.fn()}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '上傳 3 張照片' }),
    ).toBeEnabled(),
  )
  fireEvent.click(screen.getAllByRole('button', { name: '移除這張照片' })[1])
  const confirm = screen.getByRole('group', { name: '移除第 2 張相簿照片？' })
  expect(confirm.closest('li')).toHaveTextContent('第 2 張：b')
  fireEvent.click(within(confirm).getByRole('button', { name: '移除照片' }))
  expect(
    screen.getAllByRole('button', { name: '移除這張照片' })[1],
  ).toHaveFocus()
})
it('#1254 R1 成功加入後移除最後壞檔直接完成且不再殘留錯誤', async () => {
  thumbnail.mockRejectedValueOnce(new Error('broken'))
  const done = vi.fn(),
    ready = vi.fn()
  render(
    <AlbumSelection
      files={['bad', 'good'].map((x) => new File(['DEMO'], x))}
      item={COVERAGE.items[0]}
      initial={{ overview: true, pointIds: [] }}
      onReady={ready}
      onDone={done}
      onCancel={vi.fn()}
    />,
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '上傳 2 張照片' }),
    ).toBeEnabled(),
  )
  fireEvent.click(screen.getByRole('button', { name: '上傳 2 張照片' }))
  await waitFor(() => expect(ready).toHaveBeenCalledOnce())
  expect(screen.queryByText(/可再試/)).not.toBeInTheDocument()
  expect(screen.getAllByText(/移除後改選/).length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: '移除這張照片' }))
  fireEvent.click(screen.getByRole('button', { name: '移除照片' }))
  expect(done).toHaveBeenCalledWith(true)
  expect(screen.queryByText(/移除後改選/)).not.toBeInTheDocument()
})
