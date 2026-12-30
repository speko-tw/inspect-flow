import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { HttpError } from '../../http'
import ReportWorkspace from './ReportWorkspace'
import * as api from './api'

vi.mock('../../auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    user: { id: 'rptui2-demo-user' },
    clear: () => {},
  }),
}))

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  listReports: vi.fn(),
  reportHistory: vi.fn(),
  getReport: vi.fn(),
  saveReportForm: vi.fn(),
  saveDocumentNumber: vi.fn(),
  saveReportSelections: vi.fn(),
  applyDefaultNumber: vi.fn(),
  checkDocumentNumber: vi.fn(),
  keepDefaultName: vi.fn(),
  regenerateReport: vi.fn(),
  issueReport: vi.fn(),
  reviseReport: vi.fn(),
  discardReport: vi.fn(),
  getReportCoverage: vi.fn(async () => []),
}))

const roles = ['manager', 'engineer', 'inspector', 'viewer'] as const

type Role = (typeof roles)[number]

interface MatrixRow {
  name: string
  state: string
  primary: readonly (string | null)[]
  zeroReason: readonly (string | null)[]
}

const matrix: MatrixRow[] = [
  {
    name: '草稿',
    state: 'DRAFT',
    primary: ['產生報告', '產生報告', null, '403'],
    zeroReason: [
      null,
      null,
      '查核人員可查看報告，不能產製或修改預覽。',
      '後端 403：查閱人員不得讀取草稿。',
    ],
  },
  {
    name: '待核發',
    state: 'PENDING_ISSUE',
    primary: ['核發報告', '下載預覽 PDF', '下載預覽 PDF', '403'],
    zeroReason: [null, null, null, '後端 403：查閱人員不得讀取待核發報告。'],
  },
  {
    name: '核發中',
    state: 'PENDING_ISSUE_BUSY',
    primary: ['核發中…', '下載預覽 PDF', '下載預覽 PDF', '403'],
    zeroReason: [null, null, null, '後端 403：查閱人員不得讀取待核發報告。'],
  },
  {
    name: '已核發未送出',
    state: 'ISSUED_UNSENT',
    primary: ['登記送出', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '送出登記只限專案經理。',
      '查核人員只能讀取正式檔，不能登記送出。',
      null,
    ],
  },
  {
    name: '已送出待回覆',
    state: 'ISSUED_SENT',
    primary: ['登記業主回覆', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '業主回覆登記只限專案經理。',
      '查核人員只能讀取正式檔，不能登記業主回覆。',
      null,
    ],
  },
  {
    name: '業主接受',
    state: 'ISSUED_ACCEPTED',
    primary: ['通知行政列印', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '通知行政列印只限專案經理。',
      '查核人員只能讀取正式檔，不能標示可列印。',
      null,
    ],
  },
  {
    name: '業主不接受',
    state: 'ISSUED_REJECTED',
    primary: ['更正這份報告', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '建立更正版只限專案經理。',
      '查核人員只能讀取正式檔，不能建立更正版。',
      null,
    ],
  },
  {
    name: '紙本退回',
    state: 'ISSUED_PAPER_RETURNED',
    primary: ['更正這份報告', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '建立更正版只限專案經理。',
      '查核人員只能讀取正式檔，不能建立更正版。',
      null,
    ],
  },
  {
    name: '已標示列印',
    state: 'ISSUED_PRINT_READY',
    primary: ['複製通知文字', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '列印通知動作只限專案經理。',
      '查核人員只能讀取正式檔，不能收回或新增列印通知。',
      null,
    ],
  },
  {
    name: '更正中',
    state: 'ISSUED_WORKING',
    primary: [
      '看更正中的草稿',
      '看更正中的草稿',
      '看更正中的草稿',
      '下載 PDF',
    ],
    zeroReason: [null, null, null, null],
  },
  {
    name: '已被取代',
    state: 'SUPERSEDED',
    primary: ['看現行版', '看現行版', '看現行版', '403'],
    zeroReason: [null, null, null, '後端 403：查閱人員只能查看現行核發版。'],
  },
  {
    name: '版次 B 未送出',
    state: 'ISSUED_B_UNSENT',
    primary: ['登記送出', null, null, '下載 PDF'],
    zeroReason: [
      null,
      '送出登記只限專案經理。',
      '查核人員只能讀取正式檔，不能登記送出。',
      null,
    ],
  },
]

function makeReport(state: string, role: Role): api.ReportDetail {
  const status: api.ReportDetail['status'] =
    state === 'SUPERSEDED'
      ? 'SUPERSEDED'
      : state.startsWith('ISSUED')
        ? 'ISSUED'
        : state === 'PENDING_ISSUE_BUSY'
          ? 'PENDING_ISSUE'
          : state
  const accepted =
    state === 'ISSUED_ACCEPTED' || state === 'ISSUED_PRINT_READY'
  const rejected = state === 'ISSUED_REJECTED'
  const sent =
    state === 'ISSUED_SENT' ||
    accepted ||
    rejected ||
    state === 'ISSUED_PAPER_RETURNED'
  const formal = status === 'ISSUED' || status === 'SUPERSEDED'
  return {
    viewer_project_role: role,
    id: 'rptui2-current',
    name: 'DEMO 給水管試壓查驗報告',
    status,
    document_number: 'DEMO-RPTUI2-001',
    revision: state === 'ISSUED_B_UNSENT' ? 2 : 1,
    revision_label: state === 'ISSUED_B_UNSENT' ? 'B' : 'A',
    lifecycle:
      state === 'SUPERSEDED'
        ? 'SUPERSEDED_UNSENT'
        : status === 'ISSUED'
          ? 'CURRENT'
          : 'WORKING',
    current_revision_label: state === 'ISSUED_B_UNSENT' ? 'B' : 'A',
    has_working_revision: state === 'ISSUED_WORKING',
    numbering:
      state === 'ISSUED_B_UNSENT'
        ? { letter: 'B', send_no: 1, provisional: false }
        : undefined,
    preview_stale: false,
    last_attempt: null,
    form_revision: 1,
    text_fields: {},
    defaults: {},
    selections: [],
    downloads: formal
      ? { docx: null, pdf: null }
      : state === 'DRAFT'
        ? { docx: null, pdf: null }
        : { docx: '/preview.docx', pdf: '/preview.pdf' },
    issued_downloads: formal
      ? { docx: '/issued.docx', pdf: '/issued.pdf' }
      : undefined,
    coverage: [],
    preview_form: null,
    editable_fields: [],
    generated_at: '2026-12-30T00:00:00Z',
    preview_counts: { items: 2, photos: 1 },
    snapshot_id: 'rptui2-snapshot',
    can_issue: role === 'manager',
    can_revise: role === 'manager',
    can_read_history: role !== 'viewer',
    issued_at: formal ? '2026-12-30T01:00:00Z' : null,
    sent_on: sent ? '2026-12-30' : null,
    send_no: 1,
    owner_response: accepted
      ? { kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-30' }
      : rejected
        ? {
            kind: 'OWNER_REJECTED',
            occurred_on: '2026-12-30',
            note: 'DEMO 修正原因',
          }
        : null,
    paper_returned_on: state === 'ISSUED_PAPER_RETURNED' ? '2026-12-30' : null,
    print_ready: state === 'ISSUED_PRINT_READY',
    print_ready_on: state === 'ISSUED_PRINT_READY' ? '2026-12-30' : null,
    print_action: {
      can_mark: accepted,
      reason: null,
      accepted_on: accepted ? '2026-12-30' : null,
      accepted_by_name: accepted ? 'DEMO 經理' : null,
      event_id: state === 'ISSUED_PRINT_READY' ? 'rptui2-print' : null,
      expires_on: state === 'ISSUED_PRINT_READY' ? '2027-01-13' : null,
    },
    working:
      state === 'ISSUED_WORKING'
        ? {
            report_id: 'rptui2-working',
            status: 'DRAFT',
            letter: 'B',
            send_no: 2,
          }
        : undefined,
  } satisfies api.ReportDetail
}

function renderWorkspace(canGenerate: boolean) {
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/reports/:reportId',
        element: <ReportWorkspace canGenerate={canGenerate} />,
      },
    ],
    { initialEntries: ['/projects/demo/reports/rptui2-current'] },
  )
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
})

const matrixCases = matrix.flatMap((row) =>
  roles.map((role, index) => ({
    name: row.name,
    state: row.state,
    role,
    expected: row.primary[index],
    zeroReason: row.zeroReason[index],
  })),
)

it.each(matrixCases)('$name / $role → $expected', async (row) => {
  const role = row.role
  const expected = row.expected
  const report = makeReport(row.state, role)
  const denied = expected === '403'
  vi.mocked(api.getReport).mockImplementation(async () => {
    if (denied) throw new HttpError(403, 'report.forbidden')
    return report
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      ...(report.sent_on
        ? [
            {
              report_id: report.id,
              revision: report.revision,
              letter: api.reportLetter(report),
              lifecycle: report.lifecycle ?? 'CURRENT',
              status: report.status,
              issued_by_name: 'DEMO 經理',
              issued_at: '2026-12-30T01:00:00Z',
              sent_on: report.sent_on,
              revision_note: null,
            },
          ]
        : []),
      ...(row.state === 'SUPERSEDED'
        ? [
            {
              report_id: 'rptui2-current-version',
              revision: 2,
              letter: 'B',
              lifecycle: 'CURRENT' as const,
              status: 'ISSUED',
              issued_by_name: 'DEMO 經理',
              issued_at: '2026-12-30T01:00:00Z',
              revision_note: null,
            },
          ]
        : []),
    ],
    next_cursor: null,
  })

  if (row.state === 'PENDING_ISSUE_BUSY' && role === 'manager') {
    vi.mocked(api.issueReport).mockReturnValue(new Promise(() => undefined))
  }
  const view = renderWorkspace(role === 'manager' || role === 'engineer')
  if (denied) {
    await screen.findByText('你只能看現行版。')
  } else {
    if (!report.name) throw new Error('矩陣報告必須有名稱')
    await screen.findByRole('heading', { name: report.name })
  }
  if (row.state === 'PENDING_ISSUE_BUSY' && role === 'manager') {
    await screen.findByRole('button', { name: '核發報告' })
    fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
    const idleConfirm = screen
      .getByRole('heading', { name: '核發這份報告？' })
      .closest('.confirm-box')
    if (!(idleConfirm instanceof HTMLElement)) {
      throw new Error('核發確認框必須存在')
    }
    expect(
      [...view.container.querySelectorAll('.btn-primary')].map((element) =>
        element.textContent?.trim(),
      ),
    ).toEqual(['確認核發'])
    expect(idleConfirm.querySelectorAll('.btn-primary')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
    await waitFor(() => expect(api.issueReport).toHaveBeenCalled())
    const confirmBox = screen
      .getByRole('heading', { name: '核發這份報告？' })
      .closest('.confirm-box')
    if (!(confirmBox instanceof HTMLElement)) {
      throw new Error('核發確認框必須存在')
    }
    const busyAction = within(confirmBox).getByRole('button', {
      name: expected!,
    })
    expect(busyAction).toBeDisabled()
    expect(confirmBox.querySelectorAll('.btn-primary')).toHaveLength(1)
    const wholeViewPrimary = [
      ...view.container.querySelectorAll('.btn-primary'),
    ]
    expect(
      wholeViewPrimary.map((element) => element.textContent?.trim()),
    ).toEqual([expected])
  } else {
    if (expected === null) expect(row.zeroReason).toBeTruthy()
    await waitFor(() => {
      const primary = [...view.container.querySelectorAll('.btn-primary')]
      const labels = primary.map((element) => element.textContent?.trim())
      expect(labels).toEqual(
        typeof expected === 'string' && expected !== '403' ? [expected] : [],
      )
    })
  }
  view.unmount()
})
