import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../http'
import {
  fetchReportEvents,
  getReport,
  reportHistory,
  voidReportEvent,
  type ReportEvent,
} from './api'
import ReportHistoryPage from './ReportHistoryPage'
import contract from './fixtures/report-v2-contract.json'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  fetchReportEvents: vi.fn(),
  getReport: vi.fn().mockResolvedValue({
    viewer_project_role: 'manager',
    id: 'r1',
    document_number: 'DEMO-RPT-001',
    name: '示範報告',
    status: 'ISSUED',
    letter: 'A',
    revision: 1,
  }),
  voidReportEvent: vi.fn().mockResolvedValue({}),
  reportHistory: vi.fn(),
}))

const event = (id: string, audience: 'EXTERNAL' | 'INTERNAL', extra = {}) => ({
  id,
  audience,
  kind: 'OWNER_REJECTED',
  created_at: '2026-12-01T00:00:00Z',
  actor_name: '示範經理',
  note: '請補位置圖',
  file: {
    downloadable: false,
    name: null,
  },
  ...extra,
})

function mount(path = '/projects/p1/reports/r1/history') {
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/reports/:reportId/history',
        element: <ReportHistoryPage />,
      },
    ],
    { initialEntries: [path] },
  )
  return render(<RouterProvider router={router} />)
}

describe('ReportHistoryPage', () => {
  beforeEach(() => {
    vi.mocked(fetchReportEvents).mockReset()
    vi.mocked(reportHistory).mockReset()
    vi.mocked(voidReportEvent).mockReset()
  })

  it(
    ['loads audiences independently', 'and paginates in Taipei time'].join(
      ' ',
    ),
    async () => {
      const user = userEvent.setup()
      vi.mocked(fetchReportEvents)
        .mockResolvedValueOnce({
          items: [event('e1', 'EXTERNAL', { letter: 'A', send_no: 2 })],
          next_cursor: 'x',
        })
        .mockResolvedValueOnce({
          items: [
            event('i1', 'INTERNAL', {
              kind: 'REVISION_STARTED',
              letter: 'A',
              send_no: 3,
              preview_no: 2,
            }),
          ],
          next_cursor: null,
        })
        .mockResolvedValueOnce({
          items: [
            event('e2', 'EXTERNAL', {
              kind: 'EVENT_VOIDED',
              void_of_event_id: 'e1',
              note: '誤登記',
            }),
          ],
          next_cursor: null,
        })
      mount()
      expect(await screen.findByText('業主不接受')).toBeInTheDocument()
      expect(screen.getByText('預覽 2')).toBeInTheDocument()
      expect(screen.getAllByText('版次 A')).toHaveLength(2)
      expect(screen.getByText('第 2 次送出')).toBeInTheDocument()
      expect(screen.getByText('時間皆為台北時間')).toBeInTheDocument()
      expect(screen.getAllByText('時間皆為台北時間')).toHaveLength(1)
      const eventTime = document.querySelector('.data-table time')
      expect(eventTime).toBeVisible()
      expect(eventTime).toHaveTextContent(/2026\/12\/01.*08:00/)
      expect(fetchReportEvents).toHaveBeenNthCalledWith(1, 'p1', 'r1', {
        audience: 'EXTERNAL',
      })
      expect(fetchReportEvents).toHaveBeenNthCalledWith(2, 'p1', 'r1', {
        audience: 'INTERNAL',
      })
      const external = screen.getByRole('heading', {
        name: '對外版次',
      }).parentElement!
      await user.click(
        within(external).getByRole('button', {
          name: '載入更多',
        }),
      )
      await waitFor(() => {
        expect(screen.getByText('作廢登記')).toBeInTheDocument()
        expect(screen.getByText('作廢登記原因：誤登記')).toBeInTheDocument()
      })
      expect(fetchReportEvents).toHaveBeenLastCalledWith('p1', 'r1', {
        audience: 'EXTERNAL',
        cursor: 'x',
      })
    },
  )

  it('hides old data and shows the forbidden message for a 403', async () => {
    vi.mocked(fetchReportEvents).mockRejectedValue(
      new HttpError(403, 'permission.denied'),
    )
    mount()
    expect(
      await screen.findByText('你沒有查看這一頁的權限'),
    ).toBeInTheDocument()
    expect(screen.queryByText('示範經理')).not.toBeInTheDocument()
    expect(reportHistory).not.toHaveBeenCalled()
  })

  it('does not show empty history until failed audiences retry successfully', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchReportEvents)
      .mockRejectedValueOnce(new HttpError(503))
      .mockRejectedValueOnce(new HttpError(503))
      .mockResolvedValue({ items: [], next_cursor: null })
    mount()
    expect(
      await screen.findAllByText('紀錄讀不到，請重新載入。'),
    ).toHaveLength(2)
    expect(screen.queryByText('還沒有對外紀錄。')).toBeNull()
    expect(screen.queryByText('還沒有紀錄。')).toBeNull()
    await user.click(screen.getByRole('button', { name: '重新載入' }))
    expect(await screen.findByText('還沒有對外紀錄。')).toBeInTheDocument()
    expect(screen.getByText('還沒有紀錄。')).toBeInTheDocument()
  })

  it('shows revision, send count, time, and working summary', async () => {
    vi.mocked(fetchReportEvents).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    vi.mocked(getReport).mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'r1',
      document_number: 'DEMO-RPT-001',
      name: '示範報告',
      status: 'ISSUED',
      letter: 'A',
      revision: 2,
      sent_on: '2026-12-22T01:30:00Z',
      owner_response: {
        kind: 'OWNER_REJECTED',
        occurred_on: '2026-12-23',
      },
      numbering: { letter: 'A', send_no: 2, provisional: false },
      has_working_revision: true,
      working: {
        report_id: 'r2',
        status: 'PENDING_ISSUE',
        letter: 'B',
        send_no: 3,
      },
    } as Awaited<ReturnType<typeof getReport>>)
    mount()
    expect(
      await screen.findByRole('region', { name: '報告概要' }),
    ).toBeInTheDocument()
    expect(screen.getByText('現行版次')).toBeInTheDocument()
    expect(screen.getByText('業主不接受，待補件')).toHaveClass('badge-warning')
    expect(screen.getByText('第 2 次送出')).toBeInTheDocument()
    const summaryTime = screen
      .getByRole('region', { name: '報告概要' })
      .querySelector('time')
    expect(summaryTime).toBeVisible()
    expect(summaryTime).toHaveTextContent('12/22 09:30')
    expect(summaryTime).toHaveAttribute('dateTime', '2026-12-22T01:30:00Z')
    expect(summaryTime?.getAttribute('title')).toContain('2026/12/22')
    expect(summaryTime?.getAttribute('title')).toContain('09:30')
    expect(screen.getByText('新版編輯中：版次 B，待核發')).toBeInTheDocument()
  })

  it(
    ['renders contract events', 'and keeps void reason with its event'].join(
      ' ',
    ),
    async () => {
      vi.mocked(fetchReportEvents)
        .mockResolvedValueOnce({
          items: [
            { ...contract.events.items[0], voided: true },
            {
              ...contract.events.items[1],
              kind: 'EVENT_VOIDED',
              audience: 'EXTERNAL',
              void_of_event_id: contract.events.items[0].id,
              note: '誤登記，尚未送出',
              file: { downloadable: false, name: null },
            },
          ] as ReportEvent[],
          next_cursor: null,
        })
        .mockResolvedValueOnce({
          items: contract.events.items.slice(1),
          next_cursor: null,
        } as { items: ReportEvent[]; next_cursor: string | null })
      mount()
      const voidLabel = await screen.findByText('作廢登記')
      expect(
        within(voidLabel.closest('tr')!).getByText(
          '作廢登記原因：誤登記，尚未送出',
        ),
      ).toBeInTheDocument()
      expect(screen.getByText('業主不接受')).toBeInTheDocument()
      expect(screen.getByText('開始更正')).toBeInTheDocument()
    },
  )

  it('作廢原因必填並保留伺服器依附守門錯誤', async () => {
    const user = userEvent.setup()
    vi.mocked(getReport).mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'r1',
      document_number: 'DEMO-RPT-001',
      name: 'DEMO 報告',
      status: 'ISSUED',
      letter: 'A',
      revision: 1,
      can_issue: true,
    } as Awaited<ReturnType<typeof getReport>>)
    vi.mocked(fetchReportEvents)
      .mockResolvedValueOnce({
        items: [event('s1', 'EXTERNAL', { kind: 'SENT', report_id: 'r1' })],
        next_cursor: null,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
    vi.mocked(voidReportEvent).mockRejectedValue(
      new HttpError(409, 'report.void_blocked_by_dependents', 'DEMO'),
    )
    mount()
    expect(
      await screen.findByRole('button', { name: '作廢這筆登記' }),
    ).toHaveClass('btn-danger-outline')
    await user.click(
      await screen.findByRole('button', { name: '作廢這筆登記' }),
    )
    const dialog = screen.getByRole('dialog', { name: '作廢這筆登記？' })
    const reason = within(dialog).getByLabelText('原因（必填）')
    const confirm = within(dialog).getByRole('button', { name: '確認作廢' })
    expect(reason).toBeRequired()
    expect(reason).toHaveAttribute('maxlength', '2000')
    expect(confirm).toBeDisabled()
    await user.type(reason, '   ')
    expect(confirm).toBeDisabled()
    expect(voidReportEvent).not.toHaveBeenCalled()
    await user.clear(reason)
    await user.type(reason, '  DEMO 誤登記  ')
    await user.click(confirm)
    expect(await screen.findByText('請先作廢依附的回覆或退回。')).toBeVisible()
    expect(voidReportEvent).toHaveBeenCalledExactlyOnceWith(
      'p1',
      'r1',
      's1',
      'DEMO 誤登記',
    )
    expect(reason).toHaveValue('  DEMO 誤登記  ')
    expect(dialog).toBeVisible()
  })

  it('requires a reason before voiding and refreshing history', async () => {
    const user = userEvent.setup()
    vi.mocked(getReport).mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'r1',
      document_number: 'DEMO-RPT-001',
      name: '示範報告',
      status: 'ISSUED',
      letter: 'A',
      revision: 1,
      can_issue: true,
    } as Awaited<ReturnType<typeof getReport>>)
    vi.mocked(fetchReportEvents)
      .mockResolvedValueOnce({
        items: [
          event('s1', 'EXTERNAL', {
            kind: 'SENT',
            report_id: 'r1',
          }),
        ],
        next_cursor: null,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
    mount()
    await user.click(
      await screen.findByRole('button', {
        name: '作廢這筆登記',
      }),
    )
    expect(screen.getByRole('button', { name: '確認作廢' })).toBeDisabled()
    await user.type(screen.getByLabelText('原因（必填）'), '誤按，尚未送出')
    await user.click(screen.getByRole('button', { name: '確認作廢' }))
    await waitFor(() =>
      expect(voidReportEvent).toHaveBeenCalledWith(
        'p1',
        'r1',
        's1',
        '誤按，尚未送出',
      ),
    )
  })

  it('keeps legacy versions, notes, and issued-file links', async () => {
    vi.mocked(fetchReportEvents)
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockRejectedValueOnce(new HttpError(404))
    vi.mocked(reportHistory).mockResolvedValue({
      items: [
        {
          report_id: 'new2',
          revision: 2,
          letter: 'B',
          lifecycle: 'CURRENT',
          status: 'ISSUED',
          issued_by_name: '示範經理',
          issued_at: '2026-12-22T01:30:00Z',
          revision_note: '補上位置圖',
          file_names: { docx: 'DEMO-B.docx', pdf: 'DEMO-B.pdf' },
        },
        {
          report_id: 'old1',
          revision: 1,
          letter: 'A',
          lifecycle: 'SUPERSEDED_SENT',
          status: 'SUPERSEDED',
          issued_by_name: '示範經理',
          issued_at: '2026-12-21T01:30:00Z',
          revision_note: '初版說明',
          file_names: { docx: 'DEMO-A.docx', pdf: 'DEMO-A.pdf' },
        },
      ],
      next_cursor: null,
    })
    mount()
    expect(await screen.findByText(/目前顯示既有版次紀錄/)).toBeInTheDocument()
    expect(screen.getByText(/版次 B/)).toBeInTheDocument()
    expect(screen.getByText(/版次 A/)).toBeInTheDocument()
    expect(screen.getByText('初版說明')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /DEMO-A.pdf/ })).toHaveAttribute(
      'href',
      '/api/v1/projects/p1/reports/old1/issued.pdf',
    )
    expect(reportHistory).toHaveBeenCalledWith('p1', 'r1')
  })
})

it('送出只有日曆日期時，不補上未提供的時刻', async () => {
  vi.mocked(fetchReportEvents).mockReset().mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.mocked(getReport)
    .mockReset()
    .mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'r1',
      document_number: 'DEMO-RPT-001',
      name: '示範報告',
      status: 'ISSUED',
      letter: 'A',
      revision: 2,
      sent_on: '2026-12-22',
    } as Awaited<ReturnType<typeof getReport>>)
  mount()
  const summary = await screen.findByRole('region', { name: '報告概要' })
  const date = summary.querySelector('time')
  expect(date).toHaveTextContent(/^2026\/12\/22$/)
  expect(date).toHaveAttribute('dateTime', '2026-12-22')
  expect(date).toHaveAttribute('title', '2026/12/22')
  expect(summary).toHaveTextContent('送出日期')
})

afterEach(() => vi.unstubAllEnvs())
it('PRINT_READY使用收回通知、預設原因及紙本提醒，顯示occurred_on', async () => {
  vi.stubEnv('TZ', 'UTC')
  vi.mocked(getReport).mockResolvedValue({
    ...contract.detail,
    preview_form: null,
    owner_response: null,
    lifecycle: 'CURRENT',
    can_issue: true,
    can_revise: false,
    viewer_project_role: 'manager',
  })
  vi.mocked(fetchReportEvents).mockImplementation(async (_p, _r, options) => ({
    items:
      options?.audience === 'INTERNAL'
        ? [
            event('print1', 'INTERNAL', {
              kind: 'PRINT_READY',
              occurred_on: '2026-12-20',
              created_at: '2026-12-25T16:30:00Z',
              expires_on: '2027-01-03',
            }),
          ]
        : [],
    next_cursor: null,
  }))
  vi.mocked(voidReportEvent).mockResolvedValue({})
  mount()
  await userEvent.click(
    await screen.findByRole('button', { name: '收回通知' }),
  )
  const dialog = screen.getByRole('dialog', { name: '收回通知？' })
  expect(dialog).toHaveTextContent(
    '清單不再標示可列印。已經印出的紙本請另外收回。',
  )
  expect(dialog).toHaveTextContent('2026/12/20')
  expect(dialog).not.toHaveTextContent('2026/12/26')
  expect(screen.getByRole('textbox', { name: '原因（必填）' })).toHaveValue(
    '按錯了',
  )
  await userEvent.click(screen.getByRole('button', { name: '確認收回' }))
  await waitFor(() =>
    expect(voidReportEvent).toHaveBeenCalledWith(
      'p1',
      'r1',
      'print1',
      '按錯了',
    ),
  )
})
