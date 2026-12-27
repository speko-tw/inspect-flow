import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, vi } from 'vitest'

import type * as api from './api'
import ReportForm from './ReportForm'

// 「本報告收錄」自己讀來源；這個檔案只看提示文字，不需要來源。
vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  getReportCoverage: vi.fn(async () => []),
}))

const hint = '這份報告會用承攬方的自主檢查表格式；監造用的抽查紀錄表尚未提供。'

function detail(levels: string[]) {
  return {
    id: 'r1',
    name: '示範報告',
    default_name: '示範報告',
    document_number: 'RPT-001',
    text_fields: {},
    defaults: { 'header.project.name': '示範工程' },
    form_revision: 1,
    editable_fields: [],
    coverage: levels.map((level, index) => ({
      id: `item-${index}`,
      title: '給水管試壓',
      task_name: '任務',
      zone_name: null,
      location_text: null,
      completed_at: null,
      inspection_level: level,
    })),
  } as unknown as api.ReportDetail
}

function show(levels: string[]) {
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <ReportForm
          detail={detail(levels)}
          projectId="p1"
          onBack={vi.fn()}
          onSelect={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
          onCoverageSaved={vi.fn()}
        />
      ),
    },
  ])
  render(<RouterProvider router={router} />)
}

it('二級（監造）報告常駐提示目前沿用承攬方格式，且不擋操作', () => {
  show(['spot_check'])
  expect(screen.getByText(hint)).toBeVisible()
  expect(screen.getByRole('button', { name: /產生報告/ })).toBeEnabled()
})

it('一級報告不顯示這則提示', () => {
  show(['self_inspection'])
  expect(screen.queryByText(hint)).toBeNull()
})
