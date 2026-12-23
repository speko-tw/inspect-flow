import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import ReportWorkspace from './ReportWorkspace'
import * as api from './api'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  listReports: vi.fn(),
  getReport: vi.fn(),
  saveReportForm: vi.fn(),
  saveDocumentNumber: vi.fn(),
  regenerateReport: vi.fn(),
  discardReport: vi.fn(),
}))

const detail: api.ReportDetail = {
  id: 'r1',
  name: '地下室 自主檢查報告 2026-12-18',
  status: 'DRAFT',
  document_number: 'DEMO-FCV-001',
  revision: 1,
  revision_label: 'A',
  preview_stale: false,
  last_attempt: null,
  form_revision: 2,
  text_fields: {},
  defaults: { 'header.project.name': '示範工程' },
  selections: [],
  downloads: { docx: null, pdf: null },
  coverage: [],
  preview_form: null,
  editable_fields: [
    {
      key: 'header.project.name',
      label: '工程名稱',
      help: '印在每頁頁首及自主檢查表內。',
    },
  ],
}

function page(url = '/projects/p1/reports') {
  return (
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/reports',
            element: <ReportWorkspace canGenerate />,
          },
        ],
        { initialEntries: [url] },
      )}
    />
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.listReports).mockResolvedValue({
    items: [detail],
    next_cursor: null,
  })
  vi.mocked(api.getReport).mockResolvedValue(detail)
  vi.mocked(api.saveReportForm).mockResolvedValue({ form_revision: 3 })
  vi.mocked(api.saveDocumentNumber).mockResolvedValue({
    document_number: detail.document_number,
    form_revision: 2,
  })
})

it('從列表繼續草稿，修改只影響報告並以期望版次儲存', async () => {
  render(page())
  fireEvent.click(await screen.findByRole('button', { name: '繼續填寫' }))
  const field = await screen.findByRole('textbox', { name: '工程名稱' })
  fireEvent.change(field, { target: { value: '契約上的工程名稱' } })
  expect(screen.getByText(/每份報告都要這樣印/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
  await waitFor(() =>
    expect(api.saveReportForm).toHaveBeenCalledWith(
      'p1',
      'r1',
      2,
      detail.name,
      { 'header.project.name': '契約上的工程名稱' },
    ),
  )
  expect(await screen.findByText(/草稿已儲存/)).toBeInTheDocument()
})

it('重整詳情可讀舊快照，資料已變動時明示過期下載', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    status: 'EXPIRED',
    preview_stale: true,
    text_fields: { 'header.project.name': '新工程名' },
    preview_form: {
      name: '上次產製的名稱',
      text_fields: {
        'header.project.name': '上次工程名',
      },
    },
    downloads: { docx: '/api/old.docx', pdf: '/api/old.pdf' },
  })
  render(page('/projects/p1/reports?report=r1'))
  expect(await screen.findByText('上次產製的名稱')).toBeInTheDocument()
  expect(screen.getByText('上次工程名')).toBeInTheDocument()
  expect(
    screen.getByRole('link', { name: '前往查核項目修正來源' }),
  ).toHaveAttribute('href', '/projects/p1/inspection-items')
  expect(
    screen.getByRole('link', { name: /過期・僅供核對.*DOCX/ }),
  ).toHaveAttribute('href', '/api/old.docx')
})

it('捨棄需確認並說明編號不回收', async () => {
  vi.mocked(api.discardReport).mockResolvedValue({ status: 'CANCELLED' })
  render(page())
  fireEvent.click(await screen.findByRole('button', { name: '捨棄草稿' }))
  expect(screen.getByText(/編號不回收/)).toBeInTheDocument()
  expect(api.discardReport).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '確定捨棄' }))
  await waitFor(() =>
    expect(api.discardReport).toHaveBeenCalledWith('p1', 'r1'),
  )
})
