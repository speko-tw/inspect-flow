import { fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { HttpError } from '../../http'
import * as api from './api'
import ReportWorkspace from './ReportWorkspace'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  listReports: vi.fn(),
  getReport: vi.fn(),
  createReportDraft: vi.fn(),
  getReportPreviewSources: vi.fn(),
}))

const item: api.ReportPreviewItem = {
  id: 'item-1',
  task_id: 'task-1',
  task_name: '地下室查核',
  plan_id: 'plan-1',
  plan_name: '第一期計畫',
  zone_id: 'zone-1',
  zone_name: '地下一樓',
  project_item_id: 'project-item-1',
  title: '防水層施作',
  inspection_level: 'self_inspection',
  completed_at: '2026-12-18T01:00:00Z',
  eligible: true,
  ineligible_reason: null,
  points: [],
  photos: [],
}

function candidates(version: number) {
  return [
    {
      id: 'builtin',
      name: '通用自主檢查表',
      description: '',
      is_builtin: true,
      is_default: true,
      active_version_id: `builtin-v${version}`,
      version,
    },
  ]
}

function open(url: string) {
  render(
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
    />,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.listReports).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.mocked(api.getReportPreviewSources).mockResolvedValue({ items: [item] })
})
afterEach(() => vi.unstubAllGlobals())

it('選樣板在「下一步」之前，摘要顯示目前樣板；換版後要重新確認', async () => {
  let version = 1
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: candidates(version) })),
  )
  vi.mocked(api.createReportDraft).mockRejectedValue(
    new HttpError(422, 'request.validation_failed', [
      '選的樣板剛換了使用中的版本，報告還沒建立。請確認畫面上的樣板後再按一次。',
    ]),
  )
  open('/projects/p1/reports?mode=select')
  await screen.findByText('防水層施作', { selector: 'strong' })
  const choice = await screen.findByLabelText('報告樣板')
  const next = screen.getByRole('button', { name: '下一步：填寫報告資料' })
  expect(
    choice.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  const summary = screen.getByRole('complementary', { name: '目前選取摘要' })
  expect(
    await within(summary).findByText('報告樣板：通用自主檢查表・v1'),
  ).toBeVisible()

  fireEvent.click(screen.getByLabelText(/全選目前結果/))
  version = 2
  fireEvent.click(next)
  expect(await screen.findByText(/剛換了使用中的版本/)).toBeVisible()
  expect(vi.mocked(api.createReportDraft).mock.calls[0][2]).toBe('builtin-v1')
  // 畫面改成目前的版本，再按一次才送出它。
  expect(
    await within(summary).findByText('報告樣板：通用自主檢查表・v2'),
  ).toBeVisible()
  fireEvent.click(next)
  await vi.waitFor(() =>
    expect(api.createReportDraft).toHaveBeenCalledTimes(2),
  )
  expect(vi.mocked(api.createReportDraft).mock.calls[1][2]).toBe('builtin-v2')
})

it('報告詳情寫出使用的樣板與版次；樣板版本移除時說明真正原因', async () => {
  const reason = '使用的樣板版本 v1 已移除，改用 v2，需重新產生。'
  vi.mocked(api.getReport).mockResolvedValue({
    id: 'r1',
    name: '地下室防水層報告',
    status: 'EXPIRED',
    document_number: 'DEMO-RPT-001',
    revision: 1,
    revision_label: 'A',
    preview_stale: true,
    last_attempt: null,
    form_revision: 1,
    text_fields: {},
    defaults: {},
    selections: [],
    downloads: { docx: '/api/a.docx', pdf: '/api/a.pdf' },
    coverage: [],
    preview_form: null,
    editable_fields: [],
    changes: [reason],
    viewer_project_role: 'manager',
    template_name: '通用自主檢查表',
    template_version: 2,
    template_is_builtin: true,
  })
  open('/projects/p1/reports?report=r1')
  expect(
    await screen.findByText('使用樣板：通用自主檢查表・v2（系統內建）'),
  ).toBeVisible()
  expect(screen.getByText(reason)).toBeVisible()
  expect(screen.queryByText(/表單內容已修改/)).toBeNull()
})

it('還沒產生預覽的草稿換過樣板版本，詳情也說明', async () => {
  const reason = '原本選的樣板版本 v1 已移除，會改用 v2 產生'
  vi.mocked(api.getReport).mockResolvedValue({
    id: 'r2',
    name: '地下室防水層報告',
    status: 'DRAFT',
    document_number: 'DEMO-RPT-002',
    revision: 1,
    revision_label: 'A',
    preview_stale: true,
    last_attempt: null,
    form_revision: 1,
    text_fields: {},
    defaults: {},
    selections: [],
    downloads: { docx: null, pdf: null },
    coverage: [],
    preview_form: null,
    editable_fields: [],
    change_summary: reason,
    viewer_project_role: 'manager',
    template_name: '示範查驗表',
    template_version: 2,
  })
  open('/projects/p1/reports?report=r2')
  expect(await screen.findByText('使用樣板：示範查驗表・v2')).toBeVisible()
  expect(screen.getAllByText(/^使用樣板：/)).toHaveLength(1)
  expect(screen.getByText(`${reason}。`)).toBeVisible()
})
