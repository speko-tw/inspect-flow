import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import * as api from './api'
import { HttpError } from '../../http'
import { buildSelections } from './selectionModel'
import ReportForm from './ReportForm'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  saveReportForm: vi.fn(),
  saveReportSelections: vi.fn(),
  regenerateReport: vi.fn(),
  getReport: vi.fn(),
  getReportCoverage: vi.fn(async () => []),
}))
vi.mock('../projects/projectCompaniesApi', () => ({
  getCompanyCandidates: vi.fn(async () => [
    { id: 'c1', name: 'DEMO 營造', is_active: true },
    { id: 'c2', name: 'DEMO 監造', is_active: true },
  ]),
}))

function detail(extra: Partial<api.ReportDetail> = {}): api.ReportDetail {
  return {
    id: 'r1',
    name: '示範報告',
    default_name: '示範報告',
    document_number: 'RPT-001',
    revision: 1,
    revision_label: 'A',
    text_fields: {},
    defaults: { 'header.project.name': '示範工程' },
    form_revision: 2,
    editable_fields: [],
    coverage: [
      {
        id: 'i1',
        title: '給水管試壓',
        task_name: '任務',
        zone_name: null,
        location_text: null,
        completed_at: null,
      },
      {
        id: 'i2',
        title: '排水檢查',
        task_name: '任務',
        zone_name: null,
        location_text: null,
        completed_at: null,
      },
    ],
    template_name: '通用自主檢查表',
    template_version: 3,
    template_is_builtin: true,
    optional_pages: [],
    company_roles: [
      {
        role_key: 'contractor',
        company_id: 'c1',
        company_name: 'DEMO 營造',
        source: 'PROJECT',
        field_overrides: {},
      },
      {
        role_key: 'supervisor',
        company_id: null,
        company_name: null,
        source: 'EMPTY',
        field_overrides: {},
      },
    ],
    ...extra,
  } as unknown as api.ReportDetail
}

const onBack = vi.fn()
const onSelect = vi.fn()
const onSaved = vi.fn()

function show(value: api.ReportDetail = detail(), state: unknown = undefined) {
  return render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/',
            element: (
              <ReportForm
                detail={value}
                projectId="p1"
                onBack={onBack}
                onSelect={onSelect}
                onSaved={onSaved}
                onReload={vi.fn()}
              />
            ),
          },
        ],
        { initialEntries: [{ pathname: '/', state }] },
      )}
    />,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.saveReportForm).mockResolvedValue({ form_revision: 3 })
  vi.mocked(api.getReport).mockResolvedValue(detail())
  vi.mocked(api.getReportCoverage).mockResolvedValue([])
  vi.mocked(api.regenerateReport).mockResolvedValue(
    {} as Awaited<ReturnType<typeof api.regenerateReport>>,
  )
})

const reviewItem = {
  id: 'i1',
  task_id: 't1',
  title: 'DEMO review',
  task_name: 'DEMO',
  zone_name: null,
  eligible: true,
  ineligible_reason: null,
  inspection_level: 'self_inspection',
  completed_at: null,
  photos: [],
  points: [1, 2, 3].map((n) => ({
    id: 'p' + n,
    sequence: n,
    title: 'DEMO ' + n,
    instruction: '',
    result_id: 'result' + n,
    measurement_ids: [],
    judgment: 'PASS',
    severity: null,
  })),
} as api.ReportPreviewItem
async function reviewShow() {
  vi.mocked(api.getReportCoverage).mockResolvedValue([reviewItem])
  vi.mocked(api.saveReportSelections).mockResolvedValue({ form_revision: 3 })
  show(
    detail({
      coverage: [{ id: 'i1', title: 'DEMO review' }],
      selections: buildSelections([reviewItem]),
    } as Partial<api.ReportDetail>),
  )
  fireEvent.click(
    await screen.findByRole('button', { name: /展開檢查項目與照片/ }),
  )
  fireEvent.click(
    screen.getByRole('checkbox', { name: '收錄DEMO review檢查項目 1' }),
  )
}
it('review: coverage conflict stops form save and generation; selection remains dirty', async () => {
  await reviewShow()
  vi.mocked(api.saveReportSelections).mockRejectedValue(
    new HttpError(409, 'report.selection_conflict'),
  )
  fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
  await screen.findByText(/收錄內容沒有存成/)
  expect(api.saveReportForm).not.toHaveBeenCalled()
  expect(api.regenerateReport).not.toHaveBeenCalled()
  expect(
    screen.getByRole('checkbox', { name: '收錄DEMO review檢查項目 1' }),
  ).not.toBeChecked()
})
it('review: generation failure keeps coverage revision and retry does not save it twice', async () => {
  await reviewShow()
  vi.mocked(api.regenerateReport).mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
  await screen.findByText(/表單內容已存好/)
  expect(api.saveReportSelections).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalled())
  expect(api.saveReportSelections).toHaveBeenCalledTimes(1)
  expect(vi.mocked(api.saveReportForm).mock.calls[1][2]).toBe(3)
})
it('產生期間凍結收錄與表單，失敗後解凍並保留內容', async () => {
  await reviewShow()
  fireEvent.change(screen.getByRole('textbox', { name: '報告名稱' }), {
    target: { value: 'DEMO 保留填寫' },
  })
  let fail!: (error: Error) => void
  vi.mocked(api.regenerateReport).mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject
      }),
  )
  fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
  await waitFor(() => expect(api.regenerateReport).toHaveBeenCalledTimes(1))
  const box = screen.getByRole('checkbox', {
    name: '收錄DEMO review檢查項目 2',
  })
  expect(box).toBeDisabled()
  expect(screen.getByRole('textbox', { name: '報告名稱' })).toBeDisabled()
  expect(screen.getByRole('checkbox', { name: '附上送審面單' })).toBeDisabled()
  await act(async () => fail(new Error('DEMO offline')))
  await screen.findByText(/表單內容已存好/)
  expect(box).toBeEnabled()
  expect(screen.getByRole('textbox', { name: '報告名稱' })).toHaveValue(
    'DEMO 保留填寫',
  )
  expect(
    screen.getByRole('checkbox', { name: '收錄DEMO review檢查項目 1' }),
  ).not.toBeChecked()
  expect(screen.getByRole('textbox', { name: '報告名稱' })).toBeEnabled()
  expect(onSaved).not.toHaveBeenCalled()
})

it('收錄仍在儲存時即凍結，成功只離頁一次', async () => {
  await reviewShow()
  let finish!: (value: { form_revision: number }) => void
  vi.mocked(api.saveReportSelections).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const submit = screen.getByRole('button', { name: '產生報告' })
  fireEvent.click(submit)
  fireEvent.click(submit)
  await waitFor(() =>
    expect(api.saveReportSelections).toHaveBeenCalledTimes(1),
  )
  expect(
    screen.getByRole('checkbox', { name: '收錄DEMO review檢查項目 2' }),
  ).toBeDisabled()
  expect(screen.getByRole('textbox', { name: '報告名稱' })).toBeDisabled()
  await act(async () => finish({ form_revision: 3 }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  expect(api.regenerateReport).toHaveBeenCalledTimes(1)
})

it('確認表單只註冊一個導覽守門，收錄嵌入時不蓋掉離頁提醒', async () => {
  const warn = vi.spyOn(console, 'warn')
  try {
    const router = createMemoryRouter([
      {
        path: '/',
        element: (
          <ReportForm
            detail={detail()}
            projectId="p1"
            onBack={onBack}
            onSelect={onSelect}
            onSaved={onSaved}
            onReload={vi.fn()}
          />
        ),
      },
      { path: '/away', element: <p>DEMO destination</p> },
    ])
    render(<RouterProvider router={router} />)
    await screen.findByLabelText('報告名稱')
    fireEvent.change(screen.getByLabelText('報告名稱'), {
      target: { value: 'DEMO 未存的名稱' },
    })
    await act(async () => router.navigate('/away'))
    expect(warn.mock.calls.flat().join(' ')).not.toContain(
      'A router only supports one blocker at a time',
    )
    expect(
      screen.getByRole('group', { name: '有尚未儲存的變更' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByLabelText('報告名稱')).toHaveValue('DEMO 未存的名稱')
    expect(router.state.location.pathname).toBe('/')
  } finally {
    warn.mockRestore()
  }
})
