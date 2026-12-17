import { render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { FollowUp } from './api'
import { FollowUpHistory } from './ResultHistory'

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['2026-12-01T03:04:05Z', '2026/12/1 11:04:05'],
  [null, '未提供拍攝時間'],
])('改善歷程經 HTTP 讀回拍攝時間 %s', async (capturedAt, expected) => {
  const uploaded = '2026-12-02T04:05:06Z'
  const entry: FollowUp = {
    id: 'follow-up',
    outcome: 'IMPROVED',
    note: '示範改善完成',
    created_at: uploaded,
    created_by: { name_zh: '示範工程師' },
    photos: [
      {
        id: 'photo',
        caption: '改善後照片',
        captured_at: capturedAt,
        uploaded_at: uploaded,
        image_version: 'version',
      },
    ],
  }
  // 只替換 HTTP 邊界，保留真實 readHistory 與歷程元件的讀回鏈路。
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    expect(String(input)).toBe(
      '/api/v1/inspection-tasks/task/results/point/follow-ups?limit=100',
    )
    return new Response(
      JSON.stringify({
        items: [entry],
        next_cursor: null,
      }),
      { headers: { 'Content-Type': 'application/json' } },
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  render(
    <FollowUpHistory
      taskId="task"
      pointId="point"
      canReadPhotos
      version={0}
    />,
  )
  const photos = await screen.findByRole('region', { name: '改善照片' })
  expect(within(photos).getByText(`拍攝時間：${expected}`)).toBeVisible()
  expect(photos).not.toHaveTextContent('2026/12/2 12:05:06')
  expect(within(photos).getByText('註記：改善後照片')).toBeVisible()
  if (capturedAt !== null) {
    expect(photos).not.toHaveTextContent('未提供拍攝時間')
  }
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
