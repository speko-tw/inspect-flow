import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EvidenceApiError, uploadPhoto } from '../field/evidence/evidenceApi'
import { uploadFailureMessage } from '../field/evidence/messages'
import { uploadedPhoto, uploadRequest } from '../field/evidence/testFixtures'
import { UploadList } from '../field/evidence/UploadList'
import {
  type QueuedUpload,
  useUploadQueue,
} from '../field/evidence/useUploadQueue'
import { UploadQueueRoot } from '../field/uploadQueue/UploadQueueProvider'
import { sendWithRetry } from '../field/evidence/uploadRetry'
import {
  checkHealth,
  enterMaintenance,
  getMaintenanceState,
  sleepUnlessMaintenance,
  waitForRecovery,
} from './maintenanceState'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const TEMP = 'server.temporarily_unavailable'
const upload = uploadRequest({ key: 'key-1' })

const maintenanceResponse = () =>
  Response.json(
    { error: { code: TEMP, details: { reason: 'maintenance' } } },
    { status: 503, headers: { 'Retry-After': '120' } },
  )
const receipt = () => Response.json(uploadedPhoto(), { status: 201 })

describe('照片上傳在維護中暫停、恢復後續傳（UDS-R40、#1007 AC2）', () => {
  it('收到維護回應：進入維護，不耗用重試次數，恢復後同一請求續傳一次', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => maintenanceResponse())
    vi.stubGlobal('fetch', fetchMock)
    const sleepFn = vi.fn(async () => {})
    const attempt = sendWithRetry(() => uploadPhoto('t1', upload), {
      sleepFn,
      waitUntilResumed: waitForRecovery,
    })
    await vi.waitFor(() => expect(getMaintenanceState().active).toBe(true))
    expect(getMaintenanceState().retryAfterSeconds).toBe(120)
    await new Promise((r) => setTimeout(r, 20))
    // 維護中沒有再送、沒有退避。
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()

    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/health')) return Response.json({})
      expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
        'key-1',
      )
      return receipt()
    })
    await checkHealth()
    const result = await attempt
    const posts = fetchMock.mock.calls.filter(
      ([url]) => !String(url).endsWith('/health'),
    )
    expect(posts).toHaveLength(2)
    expect(result.ok || result.retryable).toBeTruthy()
  })

  it('一般 500 進退避 → 維護 → 恢復：只續傳一次、同一個鍵', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const keys: string[] = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/health')) return Response.json({})
      keys.push((init?.headers as Record<string, string>)['Idempotency-Key'])
      if (keys.length === 1) {
        return Response.json({ error: { code: 'x.y' } }, { status: 500 })
      }
      return receipt()
    })
    vi.stubGlobal('fetch', fetchMock)

    const attempt = sendWithRetry(
      () =>
        uploadPhoto('t1', upload).catch((e) => {
          throw e
        }),
      {
        waitUntilResumed: waitForRecovery,
        sleepFn: sleepUnlessMaintenance,
        random: () => 0,
      },
    )
    // 第一次送出 500，進入約 1 秒的退避。
    await vi.waitFor(() => expect(keys).toHaveLength(1))
    // 退避期間另一個請求遇到維護。
    act(() => enterMaintenance('maintenance', 30))
    // 越過原本的退避時間：不得自己送出。
    await vi.advanceTimersByTimeAsync(10_000)
    expect(keys).toHaveLength(1)

    await act(() => checkHealth())
    await attempt.catch(() => {})
    await vi.waitFor(() => expect(keys).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(30_000)
    // 恢復後只續傳一次，且同一個鍵；沒有殘留的退避計時器再送一次。
    expect(keys).toEqual(['key-1', 'key-1'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('app 自己的 503（無 maintenance reason）仍走原本的自動重試', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ error: { code: TEMP } }, { status: 503 }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const sleepFn = vi.fn(async () => {})
    const result = await sendWithRetry(() => uploadPhoto('t1', upload), {
      sleepFn,
      waitUntilResumed: waitForRecovery,
    })
    expect(getMaintenanceState().active).toBe(false)
    expect(sleepFn).toHaveBeenCalledTimes(3)
    expect(result.ok).toBe(false)
  })

  it('沒有提供 waitUntilResumed 時，維護回應是不可自動重試的失敗', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => maintenanceResponse()),
    )
    const result = await sendWithRetry(() => uploadPhoto('t1', upload), {
      sleepFn: vi.fn(async () => {}),
    })
    if (result.ok) throw new Error('expected failure')
    expect(result.retryable).toBe(false)
    expect(uploadFailureMessage(result.error)).toContain('系統維護中')
  })

  it('502 upstream_unavailable 的說明不寫「維護」', () => {
    const error = new EvidenceApiError(502, TEMP, {
      reason: 'upstream_unavailable',
    })
    expect(uploadFailureMessage(error)).not.toContain('維護')
  })
})

describe('useUploadQueue：維護期間照片不遺失', () => {
  function Probe({
    onReady,
  }: {
    onReady: (api: ReturnType<typeof useUploadQueue>) => void
  }) {
    const queue = useUploadQueue('t1', vi.fn())
    onReady(queue)
    return (
      <UploadList
        onAbandon={queue.abandon}
        onResend={queue.resend}
        uploads={queue.uploads}
      />
    )
  }

  it('維護中排進來的照片顯示待上傳，恢復後自動送出並從清單移除', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).endsWith('/health') ? Response.json({}) : receipt(),
    )
    vi.stubGlobal('fetch', fetchMock)
    enterMaintenance('maintenance', 30)
    let api!: ReturnType<typeof useUploadQueue>
    render(
      <UploadQueueRoot currentUserId={async () => 'user-1'}>
        <Probe onReady={(value) => (api = value)} />
      </UploadQueueRoot>,
    )
    act(() =>
      api.enqueue({
        request: upload,
        itemTitle: '鋼筋',
        targetText: '總覽',
        previewUrl: 'blob:x',
      }),
    )
    expect(await screen.findByText(/恢復後會自動繼續上傳/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(api.uploads[0].status).toBe(
      'paused' satisfies QueuedUpload['status'],
    )

    await act(() => checkHealth())
    await vi.waitFor(() => expect(api.uploads).toHaveLength(0))
    const posts = fetchMock.mock.calls.filter(
      ([url]) => !String(url).endsWith('/health'),
    )
    expect(posts).toHaveLength(1)
  })
})
