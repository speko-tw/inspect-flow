import { act, fireEvent, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fieldApi, SheetsApiError } from '../sheets'
import TaskDetail from './TaskDetail'
import { detail, mockApis, mountField } from './FieldPage.testSupport'

vi.mock('./uploadQueue/UploadQueueProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./uploadQueue/UploadQueueProvider')
  >()),
  useUploadCounts: () => ({ pending: 0, uploading: 0, failed: 0 }),
}))
// 將已完成寫入與父頁的回讀隔開，確認回讀失敗不會卸載已登記結果。
vi.mock('./evidence/SheetDetailTabs', () => ({
  SheetDetailTabs: ({ onChanged }: { onChanged: () => Promise<void> }) => {
    const [saved, setSaved] = useState(false)
    const [pending, setPending] = useState(false)
    return (
      <section>
        <p>DEMO 單頁內容</p>
        {saved && <p>已登記：已改善</p>}
        {pending && <p>DEMO 更新中</p>}
        <button
          onClick={async () => {
            setSaved(true)
            setPending(true)
            try {
              await onChanged()
            } catch {
              /* 父頁提供回讀警示。 */
            } finally {
              setPending(false)
            }
          }}
        >
          DEMO 完成寫入
        </button>
      </section>
    )
  },
}))

beforeEach(() => {
  mockApis()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([403, 404, 500])(
  '#1305：已載入後回讀 %s，不卸載單頁與已登記結果，重試只重讀',
  async (status) => {
    mountField(<TaskDetail taskId={detail().id} />)
    await screen.findByRole('heading', { name: detail().name })
    vi.mocked(fieldApi.get).mockRejectedValueOnce(new SheetsApiError(status))
    fireEvent.click(screen.getByRole('button', { name: 'DEMO 完成寫入' }))
    await screen.findByRole('button', { name: '重新載入' })
    expect(screen.getByRole('heading', { name: detail().name })).toBeVisible()
    expect(screen.getByText('已登記：已改善')).toBeVisible()
    expect(
      screen.getByText('最新查驗單狀態尚未讀到，已保留目前內容。'),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await act(async () => {})
    expect(screen.getByText('已登記：已改善')).toBeVisible()
    expect(
      screen.queryByText('最新查驗單狀態尚未讀到，已保留目前內容。'),
    ).toBeNull()
    expect(fieldApi.get).toHaveBeenCalledTimes(3)
  },
)

it('#1305：回讀有期限，超時保留單頁且忽略晚到回應', async () => {
  mountField(<TaskDetail taskId={detail().id} />)
  await screen.findByRole('heading', { name: detail().name })
  let finish!: (value: ReturnType<typeof detail>) => void
  vi.mocked(fieldApi.get).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  vi.useFakeTimers()
  fireEvent.click(screen.getByRole('button', { name: 'DEMO 完成寫入' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000)
  })
  expect(screen.getByRole('button', { name: '重新載入' })).toBeVisible()
  expect(screen.getByText('已登記：已改善')).toBeVisible()
  expect(screen.queryByText('DEMO 更新中')).toBeNull()
  await act(async () => {
    finish(detail({ name: 'DEMO 過期回應' }))
  })
  expect(screen.queryByRole('heading', { name: 'DEMO 過期回應' })).toBeNull()
})

it('#1305：首次載入逾時才使用整頁錯誤，重新載入可恢復', async () => {
  vi.mocked(fieldApi.get).mockImplementationOnce(() => new Promise(() => {}))
  vi.useFakeTimers()
  mountField(<TaskDetail taskId={detail().id} />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(14999)
  })
  expect(screen.getByText('正在載入查驗單…')).toBeVisible()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(screen.queryByText('DEMO 單頁內容')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  await act(async () => {})
  expect(screen.getByRole('heading', { name: detail().name })).toBeVisible()
  expect(screen.queryByText('已登記：已改善')).toBeNull()
})
