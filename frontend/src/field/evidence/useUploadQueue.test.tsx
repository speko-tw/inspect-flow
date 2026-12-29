import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'

import { uploadPhoto } from './evidenceApi'
import { uploadRequest, uploadedPhoto } from './testFixtures'
import { useUploadQueue } from './useUploadQueue'
import { UploadQueueRoot } from '../uploadQueue/UploadQueueProvider'

vi.mock('./evidenceApi', () => ({ uploadPhoto: vi.fn() }))

// 佇列第一次上傳才動態載入上傳模組；先載好，測試不必等模組轉譯。
beforeAll(async () => {
  await import('./messages')
})

beforeEach(() => {
  vi.mocked(uploadPhoto).mockReset()
  vi.stubGlobal('URL', { revokeObjectURL: vi.fn() })
})

it('#1249 最多同時上傳兩張，重送不重複啟動，依序釋放名額', async () => {
  const pending: Array<() => void> = []
  vi.mocked(uploadPhoto).mockImplementation(
    () =>
      new Promise((resolve) => {
        pending.push(() => resolve(uploadedPhoto()))
      }),
  )
  const success = vi.fn()
  const { result, unmount } = renderHook(
    () => useUploadQueue('task-1', success),
    {
      wrapper: ({ children }) => (
        <UploadQueueRoot currentUserId={async () => 'user-1'}>
          {children}
        </UploadQueueRoot>
      ),
    },
  )
  act(() => {
    for (let index = 0; index < 24; index++) {
      result.current.enqueue({
        request: uploadRequest({ key: `key-${index}` }),
        itemTitle: 'DEMO',
        targetText: '檢查項目 1',
        previewUrl: `blob:${index}`,
      })
    }
    result.current.resend('key-0')
  })
  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(2))
  expect(
    result.current.uploads.filter((row) => row.status === 'waiting'),
  ).toHaveLength(22)
  await act(async () => pending[0]())
  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledTimes(3))
  expect(success).toHaveBeenCalledTimes(1)
  unmount()
})
