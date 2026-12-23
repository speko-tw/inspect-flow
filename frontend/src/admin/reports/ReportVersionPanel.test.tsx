import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { HttpError } from '../../http'
import * as api from './api'
import { ReportVersionPanel } from './ReportVersionPanel'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  issueReport: vi.fn(),
  reviseReport: vi.fn(),
  reportHistory: vi.fn(),
}))
const detail = {
  id: 'r1',
  document_number: 'DEMO-001',
  revision_label: 'A',
  status: 'PENDING_ISSUE',
  snapshot_id: 'reviewed',
  preview_stale: false,
  can_issue: true,
  can_read_history: true,
  review_counts: { items: 1, points: 2, photos: 3, nonconforming: 1 },
} as api.ReportDetail
const update = vi.fn()
const open = vi.fn()
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
})
function show(value = detail, archived = false) {
  return render(
    <RouterProvider
      router={createMemoryRouter([
        {
          path: '/',
          element: (
            <ReportVersionPanel
              detail={value}
              projectId="p1"
              archived={archived}
              onChanged={update}
              onOpen={open}
            />
          ),
        },
      ])}
    />,
  )
}
it('確認列出編號、版次與不符合，必帶核對識別且連按只送一次', async () => {
  let finish!: () => void
  vi.mocked(api.issueReport).mockImplementation(
    () =>
      new Promise<void>((r) => {
        finish = r
      }),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  expect(screen.getByText(/這份報告有 1 個不符合/)).toBeVisible()
  expect(screen.getByText(/DEMO-001/)).toBeVisible()
  const confirm = screen.getByRole('button', { name: '確認核發' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(api.issueReport).toHaveBeenCalledExactlyOnceWith(
      'p1',
      'r1',
      'reviewed',
    ),
  )
  finish()
})
it('並行變更載入最新並要求重新核對', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'report.source_changed'),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await screen.findByText(/內容剛被更新，請重新核對/)
  expect(update).toHaveBeenCalled()
})
it('工程師看到經理姓名，封存不提供核發', () => {
  const view = show({ ...detail, can_issue: false, managers: ['示範經理'] })
  expect(screen.getByText(/示範經理/)).toBeVisible()
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
  view.unmount()
  show(detail, true)
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
})
it('正式版下載與下一步，出新版保留中文修訂說明', async () => {
  vi.mocked(api.reviseReport).mockResolvedValue({ report_id: 'r2' })
  show({
    ...detail,
    status: 'ISSUED',
    issued_downloads: { docx: '/a.docx', pdf: '/a.pdf' },
  })
  expect(screen.getByText(/系統不會幫你寄出/)).toBeVisible()
  expect(screen.getByRole('link', { name: '下載正式 PDF' })).toHaveAttribute(
    'href',
    '/a.pdf',
  )
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  fireEvent.change(screen.getByLabelText('修訂說明'), {
    target: { value: '更正管線位置' },
  })
  fireEvent.click(screen.getByRole('button', { name: '建立新版草稿' }))
  await waitFor(() =>
    expect(api.reviseReport).toHaveBeenCalledWith('p1', 'r1', '更正管線位置'),
  )
  expect(open).toHaveBeenCalledWith('r2')
})

it('核發失敗保留確認框，可原地重試', async () => {
  vi.mocked(api.issueReport)
    .mockRejectedValueOnce(new Error('conversion'))
    .mockResolvedValueOnce({})
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await screen.findByText(/核發沒有完成，尚未提供正式檔/)
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await waitFor(() => expect(api.issueReport).toHaveBeenCalledTimes(2))
  expect(api.issueReport).toHaveBeenLastCalledWith('p1', 'r1', 'reviewed')
})

it('歷史切換列出修訂說明，單版不顯示歷史', async () => {
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        revision_letter: 'B',
        status: 'ISSUED',
        issued_at: null,
        issued_by_name: '示範經理',
        revision_note: '更正位置',
        is_current: true,
      },
      {
        report_id: 'r1',
        revision: 1,
        revision_letter: 'A',
        status: 'SUPERSEDED',
        issued_at: null,
        issued_by_name: '示範經理',
        revision_note: null,
        is_current: false,
      },
    ],
    next_cursor: null,
  })
  show()
  fireEvent.click(await screen.findByText('版次歷史（2）'))
  expect(screen.getByText('更正位置')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '版次 B・現行版' }))
  expect(open).toHaveBeenCalledWith('r2')
})

it('輸入中文後修訂說明仍保有固定標籤，可持續組字', () => {
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  const field = screen.getByLabelText('修訂說明', { exact: true })
  fireEvent.compositionStart(field)
  fireEvent.change(field, { target: { value: '更正管線位置' } })
  expect(screen.getByLabelText('修訂說明', { exact: true })).toBe(field)
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
  fireEvent.compositionEnd(field)
  expect(api.reviseReport).not.toHaveBeenCalled()
  expect(field).toHaveValue('更正管線位置')
})

it('依核可原型先填修訂說明，空白不能建立新版', () => {
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  const confirm = screen.getByRole('button', { name: '建立新版草稿' })
  expect(confirm).toBeDisabled()
  const field = screen.getByLabelText('修訂說明', { exact: true })
  fireEvent.change(field, { target: { value: '   ' } })
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(api.reviseReport).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: '更正位置' } })
  expect(confirm).toBeEnabled()
})
