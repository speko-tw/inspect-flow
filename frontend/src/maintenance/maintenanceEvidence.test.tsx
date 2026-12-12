import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EvidenceApiError, uploadPhoto } from '../field/evidence/evidenceApi'
import { canResend, uploadFailureMessage } from '../field/evidence/messages'
import type { UploadRequest } from '../field/evidence/types'
import { CoverageList } from '../field/evidence/CoverageList'
import { COVERAGE } from '../field/evidence/testFixtures'
import { UploadList } from '../field/evidence/UploadList'
import type { QueuedUpload } from '../field/evidence/useUploadQueue'
import { isRetryable, sendWithRetry } from '../field/evidence/uploadRetry'
import { enterMaintenance, getMaintenanceState } from './maintenanceState'

afterEach(() => vi.unstubAllGlobals())

const TEMP = 'server.temporarily_unavailable'
const upload: UploadRequest = {
  key: 'key-1',
  file: new Blob(['x'], { type: 'image/jpeg' }),
  sha256: 'a'.repeat(64),
  itemId: 'item-1',
  isOverview: true,
  pointIds: [],
  caption: '',
  capturedAt: null,
  fieldEdit: { rotation: 0, brightness: 0 },
  layer: { kind: 'none' },
  captureSource: 'camera',
} as unknown as UploadRequest

describe('照片上傳在維護中暫停（UDS-R40）', () => {
  it('代理 503 maintenance：進入維護、不自動重試、可手動重送', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: TEMP, details: { reason: 'maintenance' } } },
          { status: 503, headers: { 'Retry-After': '120' } },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    const sleepFn = vi.fn(async () => {})
    const result = await sendWithRetry(() => uploadPhoto('t1', upload), {
      sleepFn,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()
    expect(getMaintenanceState()).toMatchObject({
      active: true,
      retryAfterSeconds: 120,
    })
    if (result.ok) throw new Error('expected failure')
    expect(result.retryable).toBe(false)
    expect(canResend(result.error, result.retryable)).toBe(true)
    expect(uploadFailureMessage(result.error)).toContain('系統維護中')
    expect(uploadFailureMessage(result.error)).toContain('手動重送')
  })

  it('維護中直接拒絕上傳，不送出請求', async () => {
    enterMaintenance('maintenance', 30)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadPhoto('t1', upload)).rejects.toBeInstanceOf(
      EvidenceApiError,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('app 自己的 503 仍照原本規則自動重試、不進入維護', async () => {
    const error = new EvidenceApiError(503, TEMP)
    expect(isRetryable(error)).toBe(true)
    expect(uploadFailureMessage(error)).not.toContain('維護')
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: { code: TEMP } }, { status: 503 }),
        ),
    )
    await expect(uploadPhoto('t1', upload)).rejects.toMatchObject({
      status: 503,
    })
    expect(getMaintenanceState().active).toBe(false)
  })

  it('502 upstream_unavailable 同樣暫停並說明', () => {
    const error = new EvidenceApiError(502, TEMP, {
      reason: 'upstream_unavailable',
    })
    expect(isRetryable(error)).toBe(false)
    expect(uploadFailureMessage(error)).toContain('暫時連不上伺服器')
  })
})

describe('UploadList 維護中', () => {
  const failed: QueuedUpload = {
    localId: 'u1',
    itemTitle: '鋼筋',
    targetText: '總覽',
    caption: '',
    previewUrl: 'blob:x',
    status: 'failed',
    retry: 3,
    message: '系統維護中，上傳已暫停',
  }

  it('手動重送停用並在旁邊說明；恢復前不會自動重送', () => {
    const onResend = vi.fn()
    render(
      <UploadList
        onAbandon={vi.fn()}
        onResend={onResend}
        uploads={[failed]}
      />,
    )
    const resend = screen.getByRole('button', { name: '手動重送' })
    expect(resend).toBeEnabled()
    expect(screen.queryByText(/暫時不能重送/)).not.toBeInTheDocument()

    act(() => enterMaintenance('maintenance', 30))
    expect(resend).toBeDisabled()
    expect(screen.getByText(/暫時不能重送/)).toBeInTheDocument()
    expect(onResend).not.toHaveBeenCalled()
  })
})

describe('CoverageList 維護中', () => {
  it('拍照與選相簿按鈕停用，並在項目內說明原因', () => {
    const onCapture = vi.fn()
    render(
      <CoverageList canCapture coverage={COVERAGE} onCapture={onCapture} />,
    )
    const camera = screen.getAllByRole('button', { name: /^拍照，/ })[0]
    expect(camera).toBeEnabled()

    act(() => enterMaintenance('maintenance', 30))
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled()
    }
    expect(screen.getAllByText(/暫時不能拍照上傳/).length).toBeGreaterThan(0)
    expect(onCapture).not.toHaveBeenCalled()
  })
})
