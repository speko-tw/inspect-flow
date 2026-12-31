import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { sheetsApi, type SheetDetail } from '../../../sheets'
import fixture from '../../../sheets/fixtures/sheets.get.response.json'
import SheetPanel from './SheetPanel'

afterEach(() => vi.restoreAllMocks())
it('紀錄分頁顯示可讀摘要，不串出識別碼或英文狀態', async () => {
  const id = '01a2cae3-1234-7000-8000-123456789abc'
  vi.spyOn(sheetsApi, 'events').mockResolvedValue({
    items: [
      {
        id,
        event_type: 'inspection_result.follow_up_registered',
        occurred_at: '2026-12-31T00:00:00Z',
        actor: { id, name_zh: 'DEMO 操作者' },
        summary: {
          point_id: id,
          deficiency_id: id,
          point_title: '閥件方向',
          state: 'IMPROVING',
          method: 'REPAIR',
        },
      },
    ],
    next_cursor: null,
  })
  const { container } = render(
    <SheetPanel sheet={fixture as SheetDetail} tab="log" />,
  )
  expect(
    await screen.findByText('處理缺失：閥件方向，改善中（修復）'),
  ).toBeVisible()
  expect(container).not.toHaveTextContent(id)
  expect(container).not.toHaveTextContent('IMPROVING')
  expect(container).not.toHaveTextContent('REPAIR')
})
