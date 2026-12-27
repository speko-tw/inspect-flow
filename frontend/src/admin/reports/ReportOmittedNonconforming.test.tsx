import { fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from './api'
import ReportWorkspace from './ReportWorkspace'

// 建立流程用目前使用者隔離「結果不明」的暫存；測試不經過 RequireAuth。
vi.mock('../../auth/useCurrentUser', () => {
  const value = { user: { id: 'user-1' }, clear: () => undefined }
  return { useCurrentUser: () => value }
})

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  listReports: vi.fn(),
  reportHistory: vi.fn(),
  getReport: vi.fn(),
  saveReportSelections: vi.fn(),
  getReportCoverage: vi.fn(async () => []),
}))

/** 前後端共用的報告資料；只放這個檔案需要的欄位。 */
let stored: api.ReportSelectionEntry[]
let review: api.SelectionReview | undefined
let issues: api.SelectionIssue[]
let status: string
let extra: Partial<api.ReportDetail>

function detail(): api.ReportDetail {
  return {
    viewer_project_role: 'manager',
    id: 'r1',
    name: 'DEMO 報告',
    status,
    document_number: 'DEMO-RPT-001',
    revision: 1,
    revision_label: 'A',
    preview_stale: false,
    last_attempt: null,
    form_revision: 2,
    text_fields: {},
    defaults: {},
    selections: stored,
    selection_review: review,
    selection_issues: issues,
    downloads: { docx: null, pdf: null },
    coverage: [],
    preview_form: null,
    editable_fields: [],
    ...extra,
  }
}

function open(query: string) {
  return render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/reports',
            element: <ReportWorkspace canGenerate />,
          },
        ],
        { initialEntries: [`/projects/p1/reports?${query}`] },
      )}
    />,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  stored = []
  review = undefined
  issues = []
  status = 'DRAFT'
  extra = {}
  const none = { items: [], next_cursor: null }
  vi.mocked(api.listReports).mockResolvedValue(none)
  vi.mocked(api.reportHistory).mockResolvedValue(none)
  vi.mocked(api.getReport).mockImplementation(async () => detail())
})

describe('沒有收錄的不符合一直看得到（填表單、詳情與核發確認框）', () => {
  it('填表單、詳情與核發確認框都顯示另有幾個沒有收錄', async () => {
    issues = [
      {
        kind: 'nonconforming_omitted',
        item_id: 'pump',
        item_title: '泵浦試壓',
        count: 1,
        blocking: false,
        message: '「泵浦試壓」有 1 個不符合沒有收錄：項次 1。',
      },
    ]
    const form = open('report=r1&mode=form')
    const cover = await screen.findByLabelText('本報告收錄')
    expect(cover).toHaveTextContent(/另有 1\s*個不符合沒有收錄/)
    expect(cover).toHaveTextContent('項次 1')
    form.unmount()

    status = 'PENDING_ISSUE'
    extra = {
      downloads: { docx: '/d.docx', pdf: '/d.pdf' },
      snapshot_id: 'snap',
      can_issue: true,
      review_counts: { items: 1, points: 2, photos: 3, nonconforming: 0 },
    }
    open('report=r1')
    fireEvent.click(await screen.findByRole('button', { name: '核發報告' }))
    const dialog = screen
      .getByText('核發這份報告？')
      .closest<HTMLElement>('[role], section, div')!
    expect(dialog).toHaveTextContent(/另有 1\s*個不符合沒有收錄/)
    expect(dialog).toHaveTextContent('項次 1')
    // 只提醒、不阻擋。
    expect(screen.getByRole('button', { name: '確認核發' })).toBeEnabled()
    expect(
      screen.getByRole('region', { name: '核發與版次' }),
    ).toHaveTextContent('「泵浦試壓」有 1 個不符合沒有收錄：項次 1。')
  })
})
