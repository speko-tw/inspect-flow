import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { HttpError } from '../http'
import { uploadPhoto } from '../field/evidence/evidenceApi'
import { uploadedPhoto, uploadRequest } from '../field/evidence/testFixtures'
import { useUploadQueue } from '../field/evidence/useUploadQueue'
import {
  UploadQueueRoot,
  useFailedUploads,
  useUploadQueueApi,
} from '../field/uploadQueue/UploadQueueProvider'
import { createUploadQueueStore } from '../field/uploadQueue/uploadQueueStore'
import type { FollowUpUploadItem } from '../field/uploadQueue/types'

vi.mock('../field/evidence/evidenceApi', async (original) => ({
  ...(await original<typeof import('../field/evidence/evidenceApi')>()),
  uploadPhoto: vi.fn(),
}))

beforeAll(() => {
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.clearAllMocks())

function followUp(send: FollowUpUploadItem['send']): FollowUpUploadItem {
  return {
    taskId: 'demo-sheet',
    deficiencyId: 'demo-deficiency',
    pointId: 'demo-point',
    key: 'demo-follow-up',
    file: new File(['DEMO'], 'demo.jpg'),
    captureSource: 'library',
    capturedAt: '2026-01-01T00:00:00Z',
    itemTitle: 'DEMO',
    previewUrl: 'blob:demo',
    send,
    onUploaded: vi.fn(),
  }
}

it('改善照片拒絕後不能改選一般項目、換鍵或重送', async () => {
  const store = createUploadQueueStore()
  const send = vi
    .fn()
    .mockRejectedValue(new HttpError(409, 'evidence.requirement_changed'))
  try {
    store.enqueueFollowUp(followUp(send))
    await waitFor(() =>
      expect(store.getSnapshot()[0]?.status).toBe('rejected'),
    )
    expect(
      store.retarget('demo-follow-up', {
        itemId: 'demo-item',
        pointIds: ['other-point'],
        isOverview: false,
        itemTitle: 'DEMO other',
        targetText: '項次 2',
      }),
    ).toBe(false)
    store.resend('demo-follow-up')
    expect(store.getSnapshot()[0]).toMatchObject({
      localId: 'demo-follow-up',
      deficiencyId: 'demo-deficiency',
      target: { itemId: '', pointIds: ['demo-point'] },
      status: 'rejected',
    })
    expect(send).toHaveBeenCalledTimes(1)
  } finally {
    store.close()
  }
})

function Root({ children }: { children: ReactNode }) {
  return (
    <UploadQueueRoot currentUserId={async () => 'demo'}>
      {children}
    </UploadQueueRoot>
  )
}

it('一般照片檢視與成功通知排除同單改善照片，保留一般照片', async () => {
  const success = vi.fn()
  let finish!: (photo: { id: string }) => void
  const send = vi.fn(
    () =>
      new Promise<{ id: string }>((resolve) => {
        finish = resolve
      }),
  )
  vi.mocked(uploadPhoto).mockResolvedValue(uploadedPhoto())
  const { result } = renderHook(
    () => ({
      ordinary: useUploadQueue('demo-sheet', success),
      shared: useUploadQueueApi(),
    }),
    { wrapper: Root },
  )
  act(() => result.current.shared.enqueueFollowUp(followUp(send)))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(result.current.shared.entries).toHaveLength(1)
  expect(result.current.ordinary.uploads).toHaveLength(0)
  expect(result.current.ordinary.counts).toEqual({
    pending: 0,
    uploading: 0,
    failed: 0,
  })
  await act(async () => finish({ id: 'demo-photo' }))
  expect(result.current.shared.entries).toHaveLength(0)
  expect(success).not.toHaveBeenCalled()
  act(() =>
    result.current.ordinary.enqueue({
      request: uploadRequest({ key: 'demo-ordinary' }),
      itemTitle: 'DEMO',
      targetText: '項次 1',
      previewUrl: 'blob:ordinary',
    }),
  )
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
  expect(success.mock.calls[0][0]).toBe('demo-ordinary')
  expect(uploadPhoto).toHaveBeenCalledTimes(1)
})

it('清單失敗群組保留改善照片歸屬，不能把空 itemId 當成一般項目', async () => {
  const send = vi.fn().mockRejectedValue(new HttpError(403))
  const { result } = renderHook(
    () => ({
      shared: useUploadQueueApi(),
      failed: useFailedUploads(),
    }),
    { wrapper: Root },
  )
  act(() => result.current.shared.enqueueFollowUp(followUp(send)))
  await waitFor(() => expect(result.current.failed.total).toBe(1))
  expect(result.current.failed.groups).toHaveLength(1)
  expect(result.current.failed.groups[0]).toMatchObject({
    taskId: 'demo-sheet',
    entries: [
      {
        deficiencyId: 'demo-deficiency',
        targetText: '改善後照片',
        target: { itemId: '', pointIds: ['demo-point'] },
        status: 'rejected',
      },
    ],
  })
  expect(
    result.current.shared.retarget('demo-follow-up', {
      itemId: 'demo-item',
      pointIds: ['demo-point'],
      isOverview: false,
      itemTitle: 'DEMO',
      targetText: '項次 1',
    }),
  ).toBe(false)
  expect(send).toHaveBeenCalledTimes(1)
})
