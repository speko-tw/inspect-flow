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
  type ReportDetail,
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
    vi.mocked(reportHistory).mockReset().mockResolvedValue({
      items: [],
      next_cursor: null,
    })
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
          items: [
            event('e1', 'EXTERNAL', {
              letter: 'A',
              send_no: 2,
              occurred_on: '2026-12-01',
            }),
          ],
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
      const eventSummary = screen
        .getByText('業主不接受')
        .closest('.report-history-event-summary')
      expect(eventSummary).toHaveTextContent('版次 A')
      expect(eventSummary).toHaveTextContent('第 2 次送出')
      expect(screen.getByText('時間皆為台北時間')).toBeInTheDocument()
      expect(screen.getAllByText('時間皆為台北時間')).toHaveLength(1)
      expect(document.body.textContent ?? '').not.toMatch(
        /[，。；：！？、] [\p{Script=Han}]/u,
      )
      const eventTime = document.querySelector('.data-table time')
      expect(eventTime).toBeVisible()
      expect(eventTime).toHaveClass('report-history-event-time')
      expect(eventTime?.querySelector('small')).toBeVisible()
      expect(eventTime).toHaveTextContent(/登記時間：2026\/12\/01.*08:00/)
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

  it('把已取代版與現行版的送出資料分開摘要', async () => {
    vi.mocked(fetchReportEvents).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    vi.mocked(getReport).mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'old-a',
      document_number: 'DEMO-RPT-003',
      name: 'DEMO 版次紀錄',
      status: 'SUPERSEDED',
      letter: 'A',
      sent_on: '2026-12-30',
      current_revision_label: 'B',
      numbering: { letter: 'A', send_no: 1, provisional: false },
    } as Awaited<ReturnType<typeof getReport>>)
    mount('/projects/p1/reports/old-a/history')
    const summary = await screen.findByRole('region', { name: '報告概要' })
    expect(summary).toHaveTextContent('現行版次 B')
    expect(summary).toHaveTextContent('本份版次 A')
    expect(summary).toHaveTextContent('第 1 次送出')
    expect(summary).toHaveTextContent('送出日期')
  })

  it('現行版次有預定送出次數但尚未送出時不顯示成已送出', async () => {
    vi.mocked(fetchReportEvents).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    vi.mocked(getReport).mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'current-b',
      document_number: 'DEMO-RPT-003',
      name: 'DEMO 版次紀錄',
      status: 'ISSUED',
      letter: 'B',
      current_revision_label: 'B',
      numbering: { letter: 'B', send_no: 1, provisional: true },
    } as Awaited<ReturnType<typeof getReport>>)
    mount('/projects/p1/reports/current-b/history')
    const summary = await screen.findByRole('region', { name: '報告概要' })
    expect(summary).toHaveTextContent('現行版次 B')
    expect(summary).toHaveTextContent('本份版次 B')
    expect(summary).toHaveTextContent('預定第 1 次送出')
    expect(summary).toHaveTextContent('尚未送出')
    expect(summary).not.toHaveTextContent('送出日期')
  })

  it('紙本退回列指出下一版，已作廢退回不再指示換版', async () => {
    vi.mocked(fetchReportEvents)
      .mockResolvedValueOnce({
        items: [
          event('paper-return', 'EXTERNAL', {
            kind: 'PAPER_RETURNED',
            letter: 'A',
            send_no: 2,
            occurred_on: '2026-12-22',
          }),
          event('paper-return-voided', 'EXTERNAL', {
            kind: 'PAPER_RETURNED',
            letter: 'A',
            send_no: 2,
            occurred_on: '2026-12-21',
            voided: true,
          }),
          event('void-paper', 'EXTERNAL', {
            kind: 'EVENT_VOIDED',
            void_of_event_id: 'paper-return-voided',
            note: 'DEMO 作廢測試',
          }),
        ],
        next_cursor: null,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
    vi.mocked(reportHistory).mockResolvedValue({
      items: [
        {
          report_id: 'paper-return',
          revision: 1,
          letter: 'A',
          lifecycle: 'CURRENT',
          status: 'ISSUED',
          issued_by_name: '示範經理',
          issued_at: '2026-12-22T00:00:00Z',
          sent_on: '2026-12-22',
          revision_note: null,
        },
      ],
      next_cursor: null,
    })
    mount()
    const papers = await screen.findAllByText('紙本退回')
    expect(
      papers[0]?.closest('.report-history-event-summary'),
    ).toHaveTextContent('下一版改為版次 B')
    expect(
      papers[1]?.closest('.report-history-event-summary'),
    ).toHaveTextContent('已作廢')
    expect(
      papers[1]?.closest('.report-history-event-summary'),
    ).not.toHaveTextContent('下一版改為版次 B')
  })

  it('只有已送出事件寫實際送出次數', async () => {
    vi.mocked(reportHistory).mockResolvedValue({
      items: [
        {
          report_id: 'issued-unsent',
          revision: 1,
          letter: 'A',
          lifecycle: 'CURRENT',
          status: 'ISSUED',
          issued_by_name: 'DEMO 經理',
          issued_at: '2026-12-22T00:00:00Z',
          sent_on: null,
          revision_note: null,
        },
        {
          report_id: 'superseded-unsent',
          revision: 2,
          letter: 'B',
          lifecycle: 'SUPERSEDED_UNSENT',
          status: 'SUPERSEDED',
          issued_by_name: '示範經理',
          issued_at: '2026-12-22T00:00:00Z',
          sent_on: null,
          revision_note: null,
        },
      ],
      next_cursor: null,
    })
    vi.mocked(fetchReportEvents)
      .mockResolvedValueOnce({
        items: [
          event('issued', 'EXTERNAL', {
            kind: 'ISSUED',
            letter: 'A',
            send_no: 3,
            report_id: 'issued-unsent',
          }),
          event('sent', 'EXTERNAL', {
            kind: 'SENT',
            letter: 'A',
            send_no: 3,
            report_id: 'sent',
          }),
          event('superseded-unsent', 'EXTERNAL', {
            kind: 'SUPERSEDED',
            letter: 'B',
            send_no: 1,
            report_id: 'superseded-unsent',
          }),
        ],
        next_cursor: null,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
    mount()
    const issued = await screen.findByText('核發報告')
    expect(issued.closest('.report-history-event-summary')).toHaveTextContent(
      '預定第 3 次送出',
    )
    const sent = screen.getByText('已送出')
    expect(sent.closest('.report-history-event-summary')).toHaveTextContent(
      '第 3 次送出',
    )
    const superseded = screen.getByText('已被新的那一份取代')
    const supersededSummary = superseded.closest(
      '.report-history-event-summary',
    )
    expect(supersededSummary).toHaveTextContent('未送出，已換掉')
    expect(supersededSummary).not.toHaveTextContent('預定第 1 次送出')
  })

  it('未送出且已被取代的摘要不推定預定送出次數', async () => {
    vi.mocked(fetchReportEvents).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    vi.mocked(reportHistory).mockResolvedValue({
      items: [
        {
          report_id: 'old-unsent',
          revision: 1,
          letter: 'A',
          lifecycle: 'SUPERSEDED_UNSENT',
          status: 'SUPERSEDED',
          issued_by_name: 'DEMO 經理',
          issued_at: '2026-12-22T00:00:00Z',
          sent_on: null,
          revision_note: null,
        },
      ],
      next_cursor: null,
    })
    vi.mocked(getReport).mockResolvedValue({
      viewer_project_role: 'manager',
      id: 'old-unsent',
      document_number: 'DEMO-RPT-001',
      name: 'DEMO 報告',
      status: 'SUPERSEDED',
      lifecycle: 'SUPERSEDED_UNSENT',
      letter: 'A',
      sent_on: null,
      numbering: { letter: 'A', send_no: 1, provisional: true },
    } as Awaited<ReturnType<typeof getReport>>)
    mount('/projects/p1/reports/old-unsent/history')
    const summary = await screen.findByRole('region', { name: '報告概要' })
    expect(summary).toHaveTextContent('未送出，已換掉')
    expect(summary).not.toHaveTextContent('預定第 1 次送出')
  })

  it.each(['loading', 'failure'] as const)(
    '已送出報告在歷程%s時不把核發事件寫成預定送出',
    async (historyState) => {
      vi.mocked(getReport).mockResolvedValue({
        viewer_project_role: 'manager',
        id: 'r1',
        document_number: 'DEMO-RPT-001',
        name: 'DEMO 報告',
        status: 'ISSUED',
        lifecycle: 'CURRENT',
        letter: 'A',
        sent_on: '2026-12-22',
        numbering: { letter: 'A', send_no: 3, provisional: false },
      } as Awaited<ReturnType<typeof getReport>>)
      let resolveHistory:
        | ((value: Awaited<ReturnType<typeof reportHistory>>) => void)
        | undefined
      if (historyState === 'loading') {
        vi.mocked(reportHistory).mockReturnValue(
          new Promise((resolve) => {
            resolveHistory = resolve
          }),
        )
      } else {
        vi.mocked(reportHistory).mockRejectedValue(new Error('DEMO history'))
      }
      vi.mocked(fetchReportEvents)
        .mockResolvedValueOnce({
          items: [
            event('issued-current', 'EXTERNAL', {
              kind: 'ISSUED',
              report_id: 'r1',
              letter: 'A',
              send_no: 3,
            }),
          ],
          next_cursor: null,
        })
        .mockResolvedValueOnce({ items: [], next_cursor: null })
      mount()
      const issued = await screen.findByText('核發報告')
      const eventSummary = issued.closest('.report-history-event-summary')
      expect(eventSummary).not.toHaveTextContent('預定第 3 次送出')
      const summary = await screen.findByRole('region', { name: '報告概要' })
      expect(summary).toHaveTextContent('第 3 次送出')
      if (historyState === 'loading') {
        resolveHistory?.({
          items: [
            {
              report_id: 'r1',
              revision: 1,
              letter: 'A',
              lifecycle: 'CURRENT',
              status: 'ISSUED',
              issued_by_name: 'DEMO 經理',
              issued_at: '2026-12-22T00:00:00Z',
              sent_on: '2026-12-22',
              revision_note: null,
            },
          ],
          next_cursor: null,
        })
        await waitFor(() =>
          expect(eventSummary).toHaveTextContent('第 3 次送出'),
        )
      }
    },
  )

  it('同字母版次可先標列印，不推定已送出', async () => {
    vi.mocked(reportHistory).mockResolvedValue({
      items: [
        {
          report_id: 'current-b',
          revision: 2,
          letter: 'B',
          lifecycle: 'CURRENT',
          status: 'ISSUED',
          issued_by_name: '示範經理',
          issued_at: '2026-12-22T00:00:00Z',
          sent_on: null,
          revision_note: null,
        },
      ],
      next_cursor: null,
    })
    vi.mocked(fetchReportEvents)
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce({
        items: [
          event('print-before-send', 'INTERNAL', {
            kind: 'PRINT_READY',
            report_id: 'current-b',
            letter: 'B',
            send_no: 1,
          }),
        ],
        next_cursor: null,
      })
    mount('/projects/p1/reports/current-b/history')
    const row = await screen.findByText('標示可列印')
    const summary = row.closest('.report-history-event-summary')
    expect(summary).toHaveTextContent('預定第 1 次送出')
    expect(summary?.textContent).not.toMatch(/版次 B第 1 次送出/)
  })

  it('歷程摘要依工作版狀態標示草稿', async () => {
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
      revision: 1,
      has_working_revision: true,
      working: {
        report_id: 'r2',
        status: 'DRAFT',
        letter: 'B',
        send_no: 2,
      },
    } as Awaited<ReturnType<typeof getReport>>)
    mount()
    expect(
      await screen.findByText('新版編輯中：版次 B，草稿'),
    ).toBeInTheDocument()
    expect(screen.queryByText('新版編輯中：版次 B，待核發')).toBeNull()
  })

  it('工作版狀態缺漏時只顯示已知版次', async () => {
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
      revision: 1,
      has_working_revision: true,
      working: {
        report_id: 'r2',
        letter: 'B',
        send_no: 2,
      },
    } as Awaited<ReturnType<typeof getReport>>)
    mount()
    expect(
      await screen.findByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent?.trim() === '新版編輯中：版次 B',
      ),
    ).toBeVisible()
    expect(screen.queryByText('待核發')).toBeNull()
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
    const voidButton = await screen.findByRole('button', {
      name: '作廢這筆登記',
    })
    expect(voidButton).toHaveClass('btn-danger-outline')
    expect(voidButton).toHaveClass('btn-sm')
    expect(voidButton).toHaveClass('report-history-void')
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

it('事件日期維持日曆日，並另外顯示登記時間', async () => {
  vi.mocked(fetchReportEvents)
    .mockResolvedValueOnce({
      items: [
        event('return-1', 'EXTERNAL', {
          kind: 'PAPER_RETURNED',
          occurred_on: '2026-12-23',
          created_at: '2026-12-23T01:05:00Z',
        }),
      ],
      next_cursor: null,
    })
    .mockResolvedValueOnce({ items: [], next_cursor: null })
  mount()
  const row = await screen.findByText('紙本退回')
  const time = row.closest('tr')?.querySelector('time')
  expect(time?.querySelector('span')).toHaveTextContent('2026/12/23')
  expect(time?.querySelector('small')).toHaveTextContent(
    '登記時間：2026/12/23 09:05',
  )
  expect(screen.getByText('登記時間：2026/12/23 09:05')).toBeInTheDocument()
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

it('被取代版的列印通知仍可收回', async () => {
  vi.mocked(getReport).mockResolvedValue({
    ...contract.detail,
    status: 'SUPERSEDED',
    lifecycle: 'SUPERSEDED_SENT',
    viewer_project_role: 'manager',
    preview_form: null,
    print_action: {
      can_mark: false,
      reason: 'NOT_CURRENT',
      accepted_on: null,
      accepted_by_name: null,
      event_id: 'old-print',
      expires_on: '2026-12-20',
    },
  } as ReportDetail)
  vi.mocked(fetchReportEvents).mockImplementation(async (_p, _r, options) => ({
    items:
      options?.audience === 'INTERNAL'
        ? [
            event('old-print', 'INTERNAL', {
              report_id: 'r1',
              kind: 'PRINT_READY',
              occurred_on: '2026-12-06',
              expires_on: '2026-12-20',
            }),
          ]
        : [],
    next_cursor: null,
  }))
  mount()
  expect(
    await screen.findByRole('button', { name: '收回通知' }),
  ).toBeInTheDocument()
})
