import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
import { ROUTES } from '../../routes'
import { ProjectLifecycleContext } from '../projectHome/ProjectSectionShell'
import { backendError } from './fixtures/backendErrors'
import ReportWorkspace from './ReportWorkspace'
import { ReportSteps } from './ReportSteps'
const detailViewStyles = readFileSync(
  resolve(process.cwd(), 'src/admin/reports/ReportDetailView.css'),
  'utf8',
)
const workspaceStyles = readFileSync(
  resolve(process.cwd(), 'src/admin/reports/ReportWorkspace.css'),
  'utf8',
)
import * as api from './api'
import * as sources from './new/sourceApi'
import contract from './fixtures/report-v2-contract.json'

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
vi.mock('./new/sourceApi', async (original) => ({
  ...(await original<typeof import('./new/sourceApi')>()),
  getReportSheets: vi.fn(),
}))

const detail: api.ReportDetail = {
  viewer_project_role: 'manager',
  id: 'r1',
  name: '地下室 自主檢查報告 2026-12-18',
  status: 'DRAFT',
  document_number: 'DEMO-RPT-001',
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
      where: '印在每頁頁首及自主檢查表內',
      help: '',
    },
  ],
}

const generated: api.ReportDetail = {
  ...detail,
  status: 'PENDING_ISSUE',
  downloads: { docx: '/api/new.docx', pdf: '/api/new.pdf' },
  generated_at: '2026-12-18T02:30:00Z',
  preview_counts: { items: 2, photos: 5 },
  attempts: [
    {
      number: 2,
      status: 'FAILED',
      error_code: 'PHOTO_UNAVAILABLE',
      reason: '有照片讀不到',
      advice: '請修復照片或回到挑選取消含有它們的項目。',
      started_at: '2026-12-18T02:00:00Z',
      finished_at: '2026-12-18T02:01:00Z',
    },
    {
      number: 1,
      status: 'SUCCEEDED',
      error_code: null,
      started_at: '2026-12-18T01:00:00Z',
      finished_at: '2026-12-18T01:01:00Z',
    },
  ],
  snapshot_sha256: 'a'.repeat(64),
}

function page(
  url = '/projects/p1/reports',
  canGenerate = true,
  canReadHistory = false,
) {
  return (
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/reports',
            element: (
              <ReportWorkspace
                canGenerate={canGenerate}
                canReadHistory={canReadHistory}
              />
            ),
          },
          {
            path: '/projects/:projectId/reports/:reportId',
            element: (
              <ReportWorkspace
                canGenerate={canGenerate}
                canReadHistory={canReadHistory}
              />
            ),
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
    items: [
      {
        ...detail,
        content: { items: 2, photos: 5 },
        updated_at: '2026-12-18T03:00:00Z',
      },
    ],
    next_cursor: null,
  })
  vi.mocked(api.getReport).mockResolvedValue(detail)
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.mocked(sources.getReportSheets).mockResolvedValue({ items: [] })
  vi.mocked(api.saveReportForm).mockResolvedValue({ form_revision: 3 })
  vi.mocked(api.saveDocumentNumber).mockResolvedValue({
    document_number: detail.document_number,
    form_revision: 2,
  })
})

it('loads report detail from the direct reportId route', async () => {
  vi.mocked(api.getReport).mockResolvedValue(detail)
  render(page('/projects/p1/reports/r1'))
  await waitFor(() => expect(api.getReport).toHaveBeenCalledWith('p1', 'r1'))
})

it('報告詳情的實際畫面不在中文標點後多出空格', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  render(page('/projects/p1/reports/r1'))
  await screen.findByLabelText('預覽')
  const renderedText = document.body.textContent ?? ''
  expect(renderedText).not.toMatch(/[，。；：！？、] [\p{Script=Han}]/u)
  expect(screen.getByRole('link', { name: '查看專案檢查表' })).toHaveAttribute(
    'href',
    '/projects/p1/checklists',
  )
  expect(ROUTES.projectItems.path.replace(':projectId', 'p1')).toBe(
    '/projects/p1/checklists',
  )
  expect(ROUTES.projectItems.title).toBe('檢查表')
  expect(
    screen.getByText('查看這份報告表單的目前內容與已修改欄位'),
  ).toBeVisible()
})

it('小封面預覽標籤限制在卡片內並允許換行', () => {
  expect(detailViewStyles).toMatch(
    /\.report-workspace \.report-paper > \.report-preview-badge\s*\{[^}]*max-inline-size:\s*100%;[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/s,
  )
  expect(workspaceStyles).toContain(
    '.report-workspace .report-preview-grid > .report-paper {\n    display: none;',
  )
})

it('待核發頁不重複顯示同一份缺失摘要', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    review_counts: {
      items: 1,
      points: 2,
      photos: 2,
      nonconforming: 2,
      open_defects: 0,
    },
  })
  render(page('/projects/p1/reports/r1'))
  await screen.findByLabelText('核發與版次')
  expect(
    screen.getAllByText('產生時：2 個不符合項目，沒有未改善的缺失。'),
  ).toHaveLength(1)
})

it('收錄表在區域或位置未填時明示未填位置', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    coverage: [
      {
        id: 'zone-only',
        title: 'DEMO 區域檢查表',
        task_name: 'DEMO 查驗單 A',
        zone_name: 'DEMO 西側區',
        location_text: null,
        completed_at: null,
      },
      {
        id: 'location-empty',
        title: 'DEMO 位置檢查表',
        task_name: 'DEMO 查驗單 B',
        zone_name: null,
        location_text: null,
        completed_at: null,
      },
    ],
  })
  render(page('/projects/p1/reports/r1'))
  await screen.findByRole('heading', { name: '本報告收錄內容' })
  const rows = within(
    screen.getByRole('table', { name: '報告收錄內容' }),
  ).getAllByRole('row')
  expect(rows[1]).toHaveTextContent('DEMO 西側區')
  expect(rows[1]).toHaveTextContent('未填位置')
  expect(rows[2]).toHaveTextContent('未填位置')
})

it('keeps the legacy report query entry working', async () => {
  vi.mocked(api.getReport).mockResolvedValue(detail)
  render(page('/projects/p1/reports?report=r1'))
  await waitFor(() => expect(api.getReport).toHaveBeenCalledWith('p1', 'r1'))
})

async function openForm() {
  render(page('/projects/p1/reports?report=r1&mode=form'))
  return screen.findByRole('textbox', { name: '工程名稱' })
}

it('從列表繼續草稿，修改只影響報告並以期望版次儲存', async () => {
  render(page())
  fireEvent.click(await screen.findByRole('link', { name: detail.name! }))
  fireEvent.click(await screen.findByRole('button', { name: '編輯報告草稿' }))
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

it('相同檢查表名稱仍以報告名稱作詳情標題', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    sent_on: null,
    numbering: { letter: 'A', send_no: 1, provisional: true },
    coverage: [
      { id: 'c1', title: '材料進場檢查表', task_name: '材料進場' },
      { id: 'c2', title: '材料進場檢查表', task_name: '材料補件' },
    ],
  } as api.ReportDetail)
  render(page('/projects/p1/reports/r1'))
  expect(
    await screen.findByRole('heading', { level: 1, name: detail.name! }),
  ).toBeInTheDocument()
})

it('不同檢查表名稱仍以報告名稱作詳情標題', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    sent_on: null,
    numbering: { letter: 'A', send_no: 1, provisional: true },
    coverage: [
      { id: 'c1', title: '材料進場檢查表', task_name: '材料進場' },
      { id: 'c2', title: '施工查核表', task_name: '防水施工' },
    ],
  } as api.ReportDetail)
  render(page('/projects/p1/reports/r1'))
  expect(
    await screen.findByRole('heading', {
      level: 1,
      name: detail.name!,
    }),
  ).toBeInTheDocument()
})

it('舊契約或尚未收錄時仍以報告名稱作標題', async () => {
  vi.mocked(api.getReport).mockResolvedValue(detail)
  render(page('/projects/p1/reports/r1'))
  expect(
    await screen.findByRole('heading', { level: 1, name: detail.name! }),
  ).toBeInTheDocument()
  expect(screen.queryByText('報告名稱：')).toBeNull()
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
})

it('列表有「內容」與「最後更新」，唯讀成員看得到說明', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        sent_on: '2026-12-17',
        owner_response: {
          kind: 'OWNER_REJECTED',
          occurred_on: '2026-12-18',
        },
        content: { items: 2, photos: 5 },
        updated_at: '2026-12-18T03:00:00Z',
      },
      {
        ...detail,
        id: 'r2',
        status: 'ISSUED',
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false))
  expect(await screen.findByText('5 張照片')).toBeInTheDocument()
  expect(screen.getByText('2026/12/18 11:00')).toBeInTheDocument()
  expect(screen.getByText('業主不接受，待補件')).toHaveClass('badge-warning')
  expect(screen.getByText('已核發，還沒送出')).toHaveClass('badge-success')
  expect(screen.queryByText(/新增或修改需要專案工程師以上角色/)).toBeNull()
  expect(screen.queryByRole('button', { name: '＋ 新報告' })).toBeNull()
})

it('未送出的清單報告不把預定次數寫成已送出', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        sent_on: null,
        send_no: 3,
        content: { items: 1, photos: 0 },
        updated_at: '2026-12-18T03:00:00Z',
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false))
  await screen.findByRole('link', { name: detail.name! })
  expect(screen.queryByText(/第 3 次送出/)).toBeNull()
})

it('每系列顯示現行版優先，查閱人員不顯示工作版', async () => {
  expect(contract.list.items[0]).toMatchObject({
    letter: 'A',
    send_no: 2,
    can_read_history: true,
    working: { letter: 'A', status: 'PENDING_ISSUE' },
  })
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        id: 'issued',
        series_id: 's1',
        status: 'ISSUED',
        revision: 1,
        letter: 'A',
        name: '現行版',
      },
      {
        ...detail,
        id: 'working',
        series_id: 's1',
        status: 'DRAFT',
        revision: 2,
        letter: 'B',
        name: '工作版',
      },
      {
        ...detail,
        id: 'cancelled',
        series_id: 's2',
        status: 'CANCELLED',
        name: '已取消',
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false))
  expect(await screen.findByText('現行版')).toBeInTheDocument()
  expect(screen.queryByText('工作版')).not.toBeInTheDocument()
  expect(screen.queryByText('已取消')).not.toBeInTheDocument()
})

it('查核人員可看歷程入口，即使沒有產生權限', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        can_read_history: true,
        has_working_revision: true,
        working: {
          ...contract.list.items[0]!.working,
          status: 'PENDING_ISSUE',
        },
        event_count: 3,
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, true))
  expect(
    await screen.findByRole('link', { name: '紀錄 3 筆' }),
  ).toHaveAttribute('href', '/projects/p1/reports/r1/history')
  expect(screen.getByText('新版編輯中：版次 A，待核發')).toBeInTheDocument()
})

it('查核人員能看只有草稿的系列，查閱人員不能看到草稿', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        id: 'draft-only',
        series_id: 'draft-series',
        status: 'DRAFT',
        name: '查核人員可看的草稿',
      },
    ],
    next_cursor: null,
  })
  const reviewer = render(page('/projects/p1/reports', false, true))
  expect(await screen.findByText('查核人員可看的草稿')).toBeInTheDocument()
  reviewer.unmount()
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        id: 'draft-only',
        series_id: 'draft-series',
        status: 'DRAFT',
        name: '查閱人員看不到的草稿',
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, false))
  expect(
    await screen.findByText('目前還沒有可看的正式報告。'),
  ).toBeInTheDocument()
  expect(screen.queryByText('查閱人員看不到的草稿')).not.toBeInTheDocument()
})

it('查閱人員看不到舊回應裡的工作版、修訂摘要與產製錯誤', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        current_revision_label: 'A',
        has_working_revision: true,
        change_summary: '這是內部修訂原因',
        last_attempt: {
          status: 'FAILED',
          error_code: 'PHOTO_UNAVAILABLE',
          reason: '內部照片錯誤內容',
        },
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, false))
  expect(await screen.findByText(detail.name!)).toBeInTheDocument()
  expect(screen.queryByText(/新版編輯中/)).not.toBeInTheDocument()
  expect(screen.queryByText(/仍是現行版/)).not.toBeInTheDocument()
  expect(screen.queryByText('這是內部修訂原因')).not.toBeInTheDocument()
  expect(screen.queryByText(/上次產生失敗/)).not.toBeInTheDocument()
  expect(screen.queryByText('內部照片錯誤內容')).not.toBeInTheDocument()
})

it('概要計入可讀的工作版待核發且不洩漏給查閱人員', async () => {
  const issuedWithWorking = {
    ...detail,
    status: 'ISSUED',
    series_id: 'series-working-summary',
    current_revision_label: 'A',
    has_working_revision: true,
    working: {
      report_id: 'working-summary',
      status: 'PENDING_ISSUE',
      letter: 'A',
      send_no: 3,
    },
  }
  vi.mocked(api.listReports).mockResolvedValue({
    items: [issuedWithWorking],
    next_cursor: null,
  })
  const reviewer = render(page('/projects/p1/reports', false, true))
  expect(
    await screen.findByText(/共 1 份報告，1 份待核發/),
  ).toBeInTheDocument()
  expect(screen.getByText(/新版編輯中：版次 A，待核發/)).toBeInTheDocument()
  reviewer.unmount()

  vi.mocked(api.listReports).mockResolvedValue({
    items: [issuedWithWorking],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, false))
  expect(
    await screen.findByText(/共 1 份報告，0 份待核發/),
  ).toBeInTheDocument()
  expect(screen.queryByText(/新版編輯中：版次/)).not.toBeInTheDocument()
})

it('清單工作草稿標草稿且不算進待核發摘要', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        has_working_revision: true,
        current_revision_label: 'A',
        working: {
          report_id: 'working-draft',
          status: 'DRAFT',
          letter: 'A',
          send_no: 2,
        },
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, true))
  expect(await screen.findByText(/共 1 份報告，0 份待核發/)).toBeVisible()
  expect(screen.getByText(/新版編輯中：版次 A，草稿/)).toBeVisible()
  expect(screen.queryByText(/新版編輯中：版次 A，待核發/)).toBeNull()
})

it('清單工作版缺少狀態時不推測待核發', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        has_working_revision: true,
        current_revision_label: 'A',
        working: {
          report_id: 'working-unknown',
          letter: 'A',
          send_no: 2,
        } as NonNullable<typeof detail.working>,
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, true))
  expect(
    await screen.findByText(
      (_, element) =>
        element?.tagName === 'P' &&
        element.textContent?.trim() === '新版編輯中：版次 A',
    ),
  ).toBeVisible()
  expect(
    screen.getByText(
      (_, element) =>
        element?.tagName === 'P' &&
        element.textContent?.includes('新版編輯中：版次 A') === true,
    ),
  ).not.toHaveTextContent('待核發')
})

it('清單工作版產生中時不誤標待核發', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        status: 'ISSUED',
        has_working_revision: true,
        current_revision_label: 'A',
        working: {
          report_id: 'working-generating',
          status: 'GENERATING',
          letter: 'A',
          send_no: 2,
        },
      },
    ],
    next_cursor: null,
  })
  render(page('/projects/p1/reports', false, true))
  expect(await screen.findByText(/新版編輯中：版次 A，產生中/)).toBeVisible()
  expect(screen.queryByText(/新版編輯中：版次 A，待核發/)).toBeNull()
})

it('沒有報告讀取權限時用白話說明，不顯示權限錯誤', async () => {
  vi.mocked(api.listReports).mockRejectedValue(
    new HttpError(403, 'permission.denied'),
  )
  render(page('/projects/p1/reports', false))
  expect(
    await screen.findByText(/你目前無法查看這個專案的報告/),
  ).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('重整詳情可讀舊快照，資料已變動時用黃色提示說明改了什麼', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    status: 'EXPIRED',
    preview_stale: true,
    changes: ['「給水管試壓」項次 2 的查核結果改了：合格 → 不合格。'],
    text_fields: { 'header.project.name': '新工程名' },
    preview_form: {
      name: '上次產製的名稱',
      text_fields: { 'header.project.name': '上次工程名' },
    },
  })
  render(page('/projects/p1/reports?report=r1'))
  expect(await screen.findByText('上次產製的名稱')).toBeInTheDocument()
  expect(screen.getByText('上次工程名')).toBeInTheDocument()
  const warning = screen.getByText(/資料已變動。舊預覽/).closest('.notice')!
  expect(warning).toHaveClass('report-warning')
  expect(warning).toHaveTextContent('項次 2 的查核結果改了')
  expect(screen.getByText('2026/12/18 10:30')).toBeInTheDocument()
  expect(screen.getByText('5 張照片')).toBeInTheDocument()
  expect(
    screen.getByRole('link', { name: /下載舊預覽.*DOCX/ }),
  ).toHaveAttribute('href', '/api/new.docx')
})

const outdated: api.ReportDetail = {
  ...generated,
  status: 'EXPIRED',
  preview_stale: true,
  system_updated: true,
  change_summary: '系統已更新，請重新產生預覽',
  changes: [],
  can_issue: true,
}

it('系統更新後的舊預覽，清單與詳情都不說資料改過', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [outdated],
    next_cursor: null,
  })
  const list = render(page())
  expect(await screen.findByText('需重新產生')).toBeVisible()
  expect(screen.getByText('系統已更新，請重新產生預覽')).toBeVisible()
  expect(screen.queryByText(/資料已變動|資料有修改/)).toBeNull()
  list.unmount()

  vi.mocked(api.getReport).mockResolvedValue(outdated)
  render(page('/projects/p1/reports?report=r1'))
  expect(await screen.findByText('需重新產生')).toBeVisible()
  const notice = screen
    .getByText(/系統已更新，請重新產生預覽。舊預覽/)
    .closest('.notice')!
  expect(notice).not.toHaveTextContent('修改')
  expect(screen.queryByText(/資料已變動/)).toBeNull()
  expect(screen.getByRole('button', { name: '重新產生' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
})

it('系統更新後又真的有人改資料，另外列出改了什麼', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...outdated,
    changes: ['「給水管試壓」有 1 張照片的註記已修改。'],
  })
  render(page('/projects/p1/reports?report=r1'))
  const notice = (
    await screen.findByText(/系統已更新，請重新產生預覽。舊預覽/)
  ).closest('.notice')!
  expect(notice).toHaveTextContent('產生之後也有這些修改：')
  expect(notice).toHaveTextContent('1 張照片的註記已修改')
})

it('產生紀錄含失敗原因，重新整理後仍在', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByText(/產生紀錄（2）/))
  expect(screen.getByText(/失敗，有照片讀不到/)).toBeInTheDocument()
  expect(screen.getByText(/請修復照片或回到挑選/)).toBeInTheDocument()
})

it('唯讀成員在詳情頁看到說明且沒有修改按鈕', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  render(page('/projects/p1/reports?report=r1', false))
  expect(
    await screen.findByText(/修改或重新產生需要專案工程師以上角色/),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '重新產生' })).toBeNull()
})

it('詳情危險區刪除草稿需確認並保留成功回饋', async () => {
  vi.mocked(api.discardReport).mockResolvedValue({ status: 'CANCELLED' })
  render(page())
  fireEvent.click(await screen.findByRole('link', { name: detail.name! }))
  expect(
    await screen.findByText(
      '初版取消後，文件編號可供新報告重用；流水號不會倒退。',
    ),
  ).toBeVisible()
  fireEvent.click(await screen.findByRole('button', { name: '刪除草稿' }))
  expect(api.discardReport).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
  await waitFor(() =>
    expect(api.discardReport).toHaveBeenCalledWith('p1', 'r1'),
  )
  expect(await screen.findByText('草稿已捨棄。')).toBeVisible()
})

it('詳情危險區取消更正會保留現行版', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    revision: 2,
    revision_note: '調整示範內容',
  })
  vi.mocked(api.discardReport).mockResolvedValue({ status: 'CANCELLED' })
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '取消這次更正' }))
  expect(screen.getByText('取消這次更正？')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '確認取消' }))
  await waitFor(() =>
    expect(api.discardReport).toHaveBeenCalledWith('p1', 'r1'),
  )
  expect(await screen.findByText('草稿已捨棄。')).toBeVisible()
})

it('刪除草稿遭拒時在危險區確認框保留後端原因', async () => {
  vi.mocked(api.discardReport).mockRejectedValue(
    new HttpError(409, 'report.generating'),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '刪除草稿' }))
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }))
  expect(
    await screen.findByText(/正在產生預覽.*現在不能捨棄草稿/),
  ).toBeVisible()
  expect(screen.getByText('刪除這份草稿？')).toBeInTheDocument()
})

it('返回選擇前先儲存修改，儲存成功才離開表單', async () => {
  const field = await openForm()
  fireEvent.change(field, { target: { value: '改到一半' } })
  fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
  await waitFor(() =>
    expect(api.saveReportForm).toHaveBeenCalledWith(
      'p1',
      'r1',
      2,
      detail.name,
      { 'header.project.name': '改到一半' },
    ),
  )
  expect(
    await screen.findByRole('heading', { name: '調整收錄的查驗單' }),
  ).toBeVisible()
})

it('返回選擇時儲存失敗會留在表單並保留修改', async () => {
  vi.mocked(api.saveReportForm).mockRejectedValue(
    new HttpError(503, 'unknown'),
  )
  const field = await openForm()
  fireEvent.change(field, { target: { value: '改到一半' } })
  fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
  await waitFor(() => expect(api.saveReportForm).toHaveBeenCalledTimes(1))
  expect(screen.getByRole('textbox', { name: '工程名稱' })).toHaveValue(
    '改到一半',
  )
  expect(screen.queryByRole('button', { name: '編輯報告草稿' })).toBeNull()
})

it('換到另一份報告時顯示載入中，不閃出上一份的內容', async () => {
  vi.mocked(api.getReport).mockResolvedValueOnce(generated)
  render(page('/projects/p1/reports?report=r1'))
  await screen.findByRole('heading', { name: detail.name! })
  vi.mocked(api.listReports).mockResolvedValue({
    items: [{ ...detail, id: 'r2', name: '第二份' }],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '← 返回報告清單' }))
  const open = await screen.findByRole('link', { name: '第二份' })
  vi.mocked(api.getReport).mockReturnValue(new Promise(() => {}))
  fireEvent.click(open)
  expect(await screen.findByText('載入報告…')).toBeVisible()
  expect(screen.queryByRole('heading', { name: detail.name! })).toBeNull()
})

it('產生成功：訊息在核發操作區內，焦點留在訊息而不是頁底', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  vi.mocked(api.regenerateReport).mockResolvedValue({} as never)
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '重新產生' }))
  const message = await screen.findByText('預覽已產生，請下載核對。')
  const region = screen.getByRole('region', { name: '核發與版次' })
  expect(region).toContainElement(message)
  await waitFor(() => expect(document.activeElement).toBe(message))
  expect(
    screen.queryByRole('heading', { name: '下載預覽' }),
  ).not.toBeInTheDocument()
})

it('產生失敗與進行中的說明也在操作區內', async () => {
  let fail!: (reason: unknown) => void
  vi.mocked(api.getReport).mockResolvedValue(generated)
  vi.mocked(api.regenerateReport).mockReturnValue(
    new Promise((_, reject) => {
      fail = reject
    }),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '重新產生' }))
  const region = screen.getByRole('region', { name: '核發與版次' })
  expect(await screen.findByRole('button', { name: '產生中…' })).toBeDisabled()
  expect(region).toContainElement(screen.getByText(/報告正在產生/))
  fail(
    new HttpError(422, 'request.validation_failed', {
      code: 'PHOTO_UNAVAILABLE',
    }),
  )
  const alert = await screen.findByRole('alert')
  expect(region).toContainElement(alert)
})

it('核發進行中，重新產生按鈕不顯示產生中', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_issue: true,
    snapshot_id: 's1',
  })
  vi.mocked(api.issueReport).mockReturnValue(new Promise(() => {}))
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(/正在核發/)).toBeVisible()
  expect(screen.getByRole('button', { name: '重新產生' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: '產生中…' })).toBeNull()
  expect(screen.queryByText(/報告正在產生/)).toBeNull()
})

it('待核發依角色只給一顆主要操作，正式檔先於送出紀錄', async () => {
  const pending = {
    ...generated,
    can_issue: true,
    can_read_history: true,
    snapshot_id: 's1',
  }
  vi.mocked(api.getReport).mockResolvedValue(pending)
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  const pageView = render(page('/projects/p1/reports?report=r1'))
  const preview = await screen.findByRole('link', { name: '下載預覽 PDF' })
  const issue = screen.getByRole('button', { name: '核發報告' })
  expect(issue).toHaveClass('btn-primary')
  expect(preview).toHaveClass('btn-secondary')
  pageView.unmount()

  const issued = {
    ...pending,
    status: 'ISSUED',
    sent_on: null,
    issued_downloads: { docx: '/issued.docx', pdf: '/issued.pdf' },
  } as api.ReportDetail
  vi.mocked(api.getReport).mockResolvedValue(issued)
  render(page('/projects/p1/reports?report=r1'))
  const formalPdf = await screen.findByRole('link', { name: '下載正式 PDF' })
  const deliveryHeading = screen.getByRole('heading', { name: '送出紀錄' })
  expect(
    formalPdf.compareDocumentPosition(deliveryHeading) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

it('詳情狀態標籤與編號版次同區，緊接在流程步驟前', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_read_history: true,
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  render(page('/projects/p1/reports?report=r1'))
  const status = await screen.findByText('待核發', { selector: '.badge' })
  const identity = status.closest('.report-detail-identity')
  expect(identity).toBeInTheDocument()
  expect(identity).toHaveTextContent('DEMO-RPT-001')
  expect(identity).toHaveTextContent('版次 A')
  expect(
    identity!.compareDocumentPosition(
      screen.getByRole('navigation', { name: '報告流程' }),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

it('更正草稿是主要操作時，送出仍可用但不再搶主要層級', async () => {
  const issuedWithWorking = {
    ...generated,
    status: 'ISSUED',
    can_issue: true,
    can_read_history: true,
    sent_on: null,
    snapshot_id: 's1',
    issued_downloads: { docx: '/issued.docx', pdf: '/issued.pdf' },
    working: { report_id: 'r2', status: 'DRAFT', letter: 'A', send_no: 2 },
  } as api.ReportDetail
  vi.mocked(api.getReport).mockResolvedValue(issuedWithWorking)
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  const view = render(page('/projects/p1/reports?report=r1'))
  const workingDraft = await screen.findByRole('button', {
    name: '看更正中的草稿',
  })
  expect(workingDraft).toHaveClass('btn-primary')
  expect(screen.getByRole('button', { name: '登記送出' })).toHaveClass(
    'btn-secondary',
  )
  expect(view.container.querySelectorAll('.btn-primary')).toHaveLength(1)
})

it('新版草稿更正橫幅留到核發，核發後移除', async () => {
  const issued = {
    ...generated,
    status: 'ISSUED',
    can_issue: true,
    snapshot_id: 's1',
    downloads: { docx: null, pdf: null },
    issued_downloads: { docx: '/i.docx', pdf: '/i.pdf' },
  }
  const draftTwo = {
    ...detail,
    id: 'r2',
    revision: 2,
    revision_label: 'A',
    numbering: { letter: 'A', send_no: 3, provisional: true },
    can_issue: true,
    can_read_history: true,
    current_revision_label: 'A',
  }
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  vi.mocked(api.getReport).mockImplementation(async (_project, id) =>
    id === 'r2' ? draftTwo : issued,
  )
  vi.mocked(api.reviseReport).mockResolvedValue({ report_id: 'r2' })
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(
    await screen.findByRole('button', {
      name: '更正這份報告',
    }),
  )
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: 'DEMO 更正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  expect(await screen.findByText(/新版草稿已建立/)).toBeVisible()
  vi.mocked(api.regenerateReport).mockResolvedValue({} as never)
  const pendingTwo = {
    ...generated,
    id: 'r2',
    revision: 2,
    revision_label: 'A',
    numbering: { letter: 'A', send_no: 3, provisional: false },
    can_issue: true,
    can_read_history: true,
    snapshot_id: 's2',
  }
  vi.mocked(api.getReport).mockImplementation(async (_project, id) =>
    id === 'r2' ? pendingTwo : issued,
  )
  fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
  await screen.findByText('預覽已產生，請下載核對。')
  expect(screen.getByText(/還是版次 A，這會是第 3 次送出/)).toBeInTheDocument()
  expect(screen.queryByText(/新版草稿已建立/)).toBeNull()
  vi.mocked(api.issueReport).mockResolvedValue({})
  vi.mocked(api.getReport).mockImplementation(async () => ({
    ...issued,
    id: 'r2',
    revision: 2,
    revision_label: 'B',
  }))
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await screen.findByText(/系統不會幫你寄出/)
  expect(screen.queryByText(/新版草稿已建立/)).toBeNull()
  expect(screen.queryByText(/還是版次 A/)).toBeNull()
  expect(screen.queryByText(/請核對內容後產生預覽/)).toBeNull()
})

it('列表：已被取代與已捨棄的列不說新版草稿核發後才會取代', async () => {
  const row = {
    ...detail,
    content: { items: 1, photos: 0 },
    updated_at: '2026-12-18T03:00:00Z',
    current_revision_label: 'B',
    has_working_revision: true,
    working: {
      report_id: 'working-row',
      status: 'PENDING_ISSUE',
      letter: 'B',
      send_no: 2,
    },
  }
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      { ...row, id: 'a', status: 'SUPERSEDED' },
      { ...row, id: 'b', status: 'CANCELLED' },
      { ...row, id: 'c', status: 'ISSUED' },
    ],
    next_cursor: null,
  })
  render(page())
  await screen.findByRole('link', { name: detail.name! })
  expect(screen.getByText(/新版編輯中：版次 B，待核發/)).toBeInTheDocument()
})

it('產生期間來源被改：說表單已保存、再按一次即可，不說表單被修改', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  vi.mocked(api.regenerateReport).mockRejectedValue(
    backendError('source_changed'),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '重新產生' }))
  expect(await screen.findByText(/表單已保存/)).toBeInTheDocument()
  expect(screen.queryByText(/表單或來源資料已被修改/)).toBeNull()
})

it('收錄內容對不上：逐項列出原因並帶回挑選', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  vi.mocked(api.regenerateReport).mockRejectedValue(
    backendError('selection_outdated'),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '重新產生' }))
  const alert = await screen.findByRole('alert')
  expect(alert.querySelectorAll('li')).toHaveLength(1)
  expect(alert).toHaveTextContent('已待重查或尚未完成')
  expect(
    screen.getByRole('button', { name: '回到「挑選」' }),
  ).toBeInTheDocument()
})

it('照片讀不到：用條列說明所屬項目與項次', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  vi.mocked(api.regenerateReport).mockRejectedValue(
    new HttpError(422, 'request.validation_failed', {
      code: 'PHOTO_UNAVAILABLE',
      photo_ids: ['a', 'b'],
      photos: [
        { id: 'a', label: '給水管試壓：總覽照片' },
        { id: 'b', label: '給水管試壓：項次 2 的照片' },
      ],
    }),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '重新產生' }))
  expect(await screen.findByText('給水管試壓：總覽照片')).toHaveProperty(
    'tagName',
    'LI',
  )
  expect(screen.getByText('給水管試壓：項次 2 的照片')).toBeVisible()
})

it('表單存檔遇到 409：說明別處改過並提供載入最新內容', async () => {
  vi.mocked(api.saveReportForm).mockRejectedValue(
    backendError('form_conflict'),
  )
  const field = await openForm()
  fireEvent.change(field, { target: { value: '我改的' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
  expect(await screen.findByText(/別的分頁或同事剛改過/)).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: '載入最新內容' }),
  ).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '回到「挑選」' })).toBeNull()
})

it('存好表單後產生失敗：說表單已存好，不說表單被修改', async () => {
  vi.mocked(api.regenerateReport).mockRejectedValue(
    backendError('attempt_superseded'),
  )
  const field = await openForm()
  fireEvent.change(field, { target: { value: '我改的' } })
  fireEvent.click(screen.getByRole('button', { name: '產生報告' }))
  expect(await screen.findByText(/表單內容已存好/)).toBeInTheDocument()
  expect(screen.queryByText(/表單或來源資料已被修改/)).toBeNull()
})

it('編號組成欄位按 Enter 的預設動作被擋下，不會送出整份表單', async () => {
  await openForm()
  fireEvent.click(screen.getByText('調整這份報告的編號組成'))
  const prefix = screen.getByRole('textbox', { name: '前綴' })
  const enter = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  })
  prefix.dispatchEvent(enter)
  expect(enter.defaultPrevented).toBe(true)
  expect(api.regenerateReport).not.toHaveBeenCalled()
})

it('套用編號組成後不會誤報有未儲存的變更', async () => {
  vi.mocked(api.applyDefaultNumber).mockResolvedValueOnce({
    document_number: 'DEMO-RPT-009',
    form_revision: 3,
  })
  await openForm()
  fireEvent.click(screen.getByText('調整這份報告的編號組成'))
  fireEvent.click(screen.getByRole('button', { name: '套用編號組成' }))
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '文件編號' })).toHaveValue(
      'DEMO-RPT-009',
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: '← 返回上一步' }))
  expect(screen.queryByText('有尚未儲存的變更')).toBeNull()
})

it('套用編號失敗：原因顯示在套用鈕旁', async () => {
  vi.mocked(api.applyDefaultNumber).mockRejectedValue(
    backendError('document_number_conflict'),
  )
  await openForm()
  fireEvent.click(screen.getByText('調整這份報告的編號組成'))
  fireEvent.click(screen.getByRole('button', { name: '套用編號組成' }))
  const message = await screen.findByText(/沒有套用成功/)
  const button = screen.getByRole('button', { name: '套用編號組成' })
  expect(button.closest('details')).toContainElement(message)
})

it('流水號和別份相同時就地提醒，不擋儲存，改掉就消失', async () => {
  vi.mocked(api.checkDocumentNumber).mockResolvedValue({
    conflict: false,
    document_number: null,
    same_serial_number: 'DEMO-1F-HV-RPT-005',
  })
  await openForm()
  const number = screen.getByRole('textbox', { name: '文件編號' })
  fireEvent.change(number, { target: { value: 'DEMO-2F-HV-RPT-005' } })
  fireEvent.blur(number)
  const hint = await screen.findByText(/流水號和「DEMO-1F-HV-RPT-005」相同/)
  // 只看結尾三段，分不出哪裡不同，文字不得斷言是前綴或樓層不同。
  expect(hint).toHaveTextContent('請確認沒有重號。確定要用可以直接儲存。')
  expect(hint).not.toHaveTextContent(/前綴|樓層/)
  // 提醒在編號欄所在的區塊內，不是錯誤，也不標欄位無效。
  expect(hint).toHaveRole('status')
  expect(
    screen.getByRole('group', { name: '文件編號與名稱' }),
  ).toContainElement(hint)
  expect(number).toHaveAttribute('aria-invalid', 'false')

  fireEvent.change(number, { target: { value: 'DEMO-2F-HV-RPT-006' } })
  expect(screen.queryByText(/流水號和「/)).toBeNull()

  fireEvent.change(number, { target: { value: 'DEMO-2F-HV-RPT-005' } })
  fireEvent.blur(number)
  await screen.findByText(/流水號和「DEMO-1F-HV-RPT-005」相同/)
  fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
  await waitFor(() =>
    expect(api.saveDocumentNumber).toHaveBeenCalledWith(
      'p1',
      'r1',
      'DEMO-2F-HV-RPT-005',
      2,
    ),
  )
})

it('系統接續大號碼不提示打錯，手改成更大的號碼才提示', async () => {
  // 上一份手填起始號 150，這份由系統接著配 151。
  vi.mocked(api.applyDefaultNumber).mockResolvedValueOnce({
    document_number: 'DEMO-2F-HV-RPT-151',
    form_revision: 3,
  })
  await openForm()
  fireEvent.click(screen.getByText('調整這份報告的編號組成'))
  fireEvent.click(screen.getByRole('button', { name: '套用編號組成' }))
  const number = screen.getByRole('textbox', { name: '文件編號' })
  await waitFor(() => expect(number).toHaveValue('DEMO-2F-HV-RPT-151'))
  expect(screen.queryByText(/遠大於原本序號/)).toBeNull()

  fireEvent.change(number, { target: { value: 'DEMO-2F-HV-RPT-1510' } })
  expect(screen.getByText(/遠大於原本序號/)).toBeInTheDocument()

  fireEvent.change(number, { target: { value: 'DEMO-2F-HV-RPT-152' } })
  expect(screen.queryByText(/遠大於原本序號/)).toBeNull()
})

it('編號完全重複時只顯示錯誤，不疊加流水號提醒', async () => {
  vi.mocked(api.checkDocumentNumber).mockResolvedValue({
    conflict: true,
    document_number: 'DEMO-1F-HV-RPT-005',
    same_serial_number: null,
  })
  await openForm()
  const number = screen.getByRole('textbox', { name: '文件編號' })
  fireEvent.change(number, { target: { value: 'demo-1f-hv-rpt-005' } })
  fireEvent.blur(number)
  expect(
    await screen.findByText(/這個專案已用了「DEMO-1F-HV-RPT-005」/),
  ).toHaveRole('alert')
  expect(screen.queryByText(/流水號和「/)).toBeNull()
})

it('流程只能單選，存成表單鍵 form.report.workflow', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    editable_fields: [
      ...detail.editable_fields,
      {
        key: 'form.report.workflow',
        label: '流程',
        where: '印在自主檢查表的「流程」欄',
        help: '施工前、施工中或施工完成擇一；不選就都不勾。',
        choices: ['施工前', '施工中', '施工完成'],
      },
    ],
  })
  await openForm()
  fireEvent.click(screen.getByRole('radio', { name: '施工中' }))
  fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
  await waitFor(() =>
    expect(api.saveReportForm).toHaveBeenCalledWith(
      'p1',
      'r1',
      2,
      detail.name,
      { 'form.report.workflow': '施工中' },
    ),
  )
})

it('樣板不會印出的流程不放在確認資料表單', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    editable_fields: [
      ...detail.editable_fields,
      {
        key: 'form.report.workflow',
        label: '流程',
        where: '目前的樣板不會印出這一欄',
        help: '施工前、施工中或施工完成擇一；不選就都不勾。',
        choices: ['施工前', '施工中', '施工完成'],
      },
    ],
  })
  await openForm()
  expect(screen.queryByRole('group', { name: '流程' })).toBeNull()
  expect(screen.queryByRole('radio', { name: '施工中' })).toBeNull()
})

it('每個欄位只有一句補充，「印在哪裡」是標籤旁的小字', async () => {
  await openForm()
  expect(screen.getByText('印在每頁頁首及自主檢查表內')).toHaveClass(
    'report-field-where',
  )
})

it('步驟列：已完成的步驟打勾', () => {
  render(<ReportSteps step={3} />)
  for (const label of [
    '選查驗單',
    '確認資料',
    '產生、預覽',
    '核發',
    '登記送出',
  ]) {
    expect(screen.getByText(label)).toBeInTheDocument()
  }
  expect(screen.getAllByText('✓')).toHaveLength(2)
  expect(screen.getAllByText('已完成')).toHaveLength(2)
})

/** 這份報告（r1）已收的一張查驗單；重挑收錄範圍時預設勾選它。 */
const pickSheet: sources.ReportSheetRow = {
  id: 't1',
  task_id: 't1',
  name: '給水管試壓',
  checklist_name: '給水管試壓檢查表',
  inspection_type: 'TEST',
  system: { name: '給排水', code: 'PL' },
  batch: null,
  location: { zone_id: 'z1', name: '地下室', floor: 'B1', text: null },
  inspection_level: 1,
  inspection_date: '2026-11-30',
  eligible: true,
  ineligible_reason: null,
  result_summary: { conforming: 3, nonconforming: 0, not_applicable: 0 },
  open_defects: 0,
  report_refs: [{ id: 'r1', number: 'DEMO-RPT-001', state: 'DRAFT' }],
}

async function openPick() {
  vi.mocked(sources.getReportSheets).mockResolvedValue({
    items: [pickSheet],
  })
  vi.mocked(api.getReportCoverage).mockResolvedValue([
    sourceItem('item-1', 't1'),
  ])
  vi.mocked(api.getReport).mockResolvedValue(detail)
  render(page('/projects/p1/reports?report=r1&mode=select'))
  await screen.findByText('給水管試壓', { selector: 'strong' })
  return screen.getByRole('button', { name: '儲存收錄範圍' })
}

it('兩個分頁改挑選範圍：說明別處改過並可載入最新內容', async () => {
  vi.mocked(api.saveReportSelections).mockRejectedValue(
    backendError('selection_conflict'),
  )
  fireEvent.click(await openPick())
  expect(await screen.findByText(/別的分頁或同事剛改過/)).toBeInTheDocument()
  vi.mocked(api.getReport).mockClear()
  fireEvent.click(screen.getByRole('button', { name: '載入最新內容' }))
  await waitFor(() => expect(api.getReport).toHaveBeenCalled())
})

/** 一張單底下的一個檢查項目：兩個檢查項目（各有判定）與兩張照片。 */
function sourceItem(id: string, taskId: string): api.ReportPreviewItem {
  const photo = (name: string, point_ids: string[]) => ({
    id: `${id}-${name}`,
    overview: point_ids.length === 0,
    point_ids,
    caption: null,
    thumbnail_url: `/protected/${id}-${name}`,
    image_url: `/protected/${id}-${name}`,
  })
  return {
    id,
    task_id: taskId,
    task_name: taskId,
    zone_name: null,
    title: `DEMO ${id}`,
    inspection_level: 'self_inspection',
    completed_at: null,
    eligible: true,
    ineligible_reason: null,
    points: [1, 2].map((sequence) => ({
      id: `${id}-p${sequence}`,
      sequence,
      title: `DEMO 檢查項目 ${sequence}`,
      instruction: '',
      result_id: `${id}-r${sequence}`,
      measurement_ids: [],
      judgment: 'PASS' as const,
      severity: null,
    })),
    photos: [photo('a', [`${id}-p1`]), photo('b', [`${id}-p2`])],
  }
}

it('重挑查驗單：仍在的單保留取消的檢查項目與照片，新加入的才全選', async () => {
  vi.mocked(api.saveReportSelections).mockResolvedValue({ form_revision: 3 })
  // 來源：t1（已在報告裡）、t2（新加入）、t3（原本在報告裡，這次被取消勾選）。
  vi.mocked(api.getReportCoverage).mockResolvedValue([
    sourceItem('item-1', 't1'),
    sourceItem('item-new', 't2'),
    sourceItem('item-gone', 't3'),
  ])
  // 已存的收錄：item-1 取消了檢查項目 2 與照片 b；item-gone 整個收著。
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    coverage: [
      { id: 'item-1', title: 'DEMO item-1', task_name: 't1' },
      { id: 'item-gone', title: 'DEMO item-gone', task_name: 't3' },
    ],
    selections: [
      {
        selection_type: 'inspection_item',
        source_record_id: 'item-1',
        selected: true,
      },
      {
        selection_type: 'inspection_point',
        source_record_id: 'item-1-p2',
        selected: false,
      },
      {
        selection_type: 'evidence',
        source_record_id: 'item-1-b',
        selected: false,
      },
      {
        selection_type: 'inspection_item',
        source_record_id: 'item-gone',
        selected: true,
      },
    ],
  } as api.ReportDetail)
  vi.mocked(sources.getReportSheets).mockResolvedValue({
    items: [
      pickSheet,
      {
        ...pickSheet,
        id: 't2',
        task_id: 't2',
        name: '排水坡度',
        report_refs: [],
      },
    ],
  })
  render(page('/projects/p1/reports?report=r1&mode=select'))
  await screen.findByText('給水管試壓', { selector: 'strong' })
  fireEvent.click(screen.getByRole('checkbox', { name: /排水坡度/ }))
  fireEvent.click(screen.getByRole('button', { name: '儲存收錄範圍' }))
  await waitFor(() => expect(api.saveReportSelections).toHaveBeenCalled())
  const saved = vi.mocked(api.saveReportSelections).mock.calls[0][2]
  const picked = (type: string, id: string) =>
    saved.find(
      (entry) =>
        entry.selection_type === type && entry.source_record_id === id,
    )?.selected
  // 原本取消的仍然取消，而且底下的判定與照片註記不會被送成「收錄」。
  expect(picked('inspection_point', 'item-1-p2')).toBe(false)
  expect(picked('result', 'item-1-r2')).toBeUndefined()
  expect(picked('evidence', 'item-1-b')).toBe(false)
  expect(picked('evidence_caption', 'item-1-b')).toBeUndefined()
  // 原本收的仍然收。
  expect(picked('inspection_item', 'item-1')).toBe(true)
  expect(picked('inspection_point', 'item-1-p1')).toBe(true)
  expect(picked('evidence', 'item-1-a')).toBe(true)
  // 新加入的單全選。
  expect(picked('inspection_item', 'item-new')).toBe(true)
  expect(picked('inspection_point', 'item-new-p2')).toBe(true)
  expect(picked('evidence', 'item-new-b')).toBe(true)
  // 被移除的單不再送出。
  expect(picked('inspection_item', 'item-gone')).toBeUndefined()
})

it('改挑選範圍後，新預設由詳情的名稱推導並提示，存檔用最新版次', async () => {
  vi.mocked(api.saveReportSelections).mockResolvedValue({ form_revision: 3 })
  const button = await openPick()
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    name: '舊名稱',
    default_name: '新名稱',
    name_proposal: '新名稱',
    form_revision: 3,
  })
  fireEvent.click(button)
  expect(await screen.findByText(/新預設名稱是「新名稱」/)).toBeInTheDocument()
  // 表單要用存完範圍後的最新版次，否則下一次存檔會被當成衝突。
  fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
  await waitFor(() =>
    expect(api.saveReportForm).toHaveBeenCalledWith(
      'p1',
      'r1',
      3,
      expect.anything(),
      expect.anything(),
    ),
  )
})

const proposing: api.ReportDetail = {
  ...detail,
  name: '舊名稱',
  default_name: '新名稱',
  name_proposal: '新名稱',
}

it('重新整理或從列表接續，新預設的提示仍在（不靠畫面狀態）', async () => {
  vi.mocked(api.getReport).mockResolvedValue(proposing)
  const first = render(page('/projects/p1/reports?report=r1&mode=form'))
  expect(await screen.findByText(/新預設名稱是「新名稱」/)).toBeVisible()
  first.unmount()
  // 重新載入同一份報告：提示由詳情推導，一樣出現。
  render(page('/projects/p1/reports?report=r1&mode=form'))
  expect(await screen.findByText(/新預設名稱是「新名稱」/)).toBeVisible()
  expect(screen.getByRole('textbox', { name: '報告名稱' })).toHaveValue(
    '舊名稱',
  )
})

it('套用新預設：名稱換成新預設，提示收起', async () => {
  vi.mocked(api.getReport).mockResolvedValue(proposing)
  render(page('/projects/p1/reports?report=r1&mode=form'))
  fireEvent.click(await screen.findByRole('button', { name: '套用新預設' }))
  expect(screen.getByRole('textbox', { name: '報告名稱' })).toHaveValue(
    '新名稱',
  )
  expect(screen.queryByText(/新預設名稱是/)).toBeNull()
})

it('保留目前填寫：存進報告，之後重新載入不再追問', async () => {
  vi.mocked(api.keepDefaultName).mockResolvedValue({ form_revision: 2 })
  vi.mocked(api.getReport).mockResolvedValue(proposing)
  const first = render(page('/projects/p1/reports?report=r1&mode=form'))
  fireEvent.click(await screen.findByRole('button', { name: '保留目前填寫' }))
  await waitFor(() =>
    expect(api.keepDefaultName).toHaveBeenCalledWith('p1', 'r1', 2),
  )
  expect(screen.queryByText(/新預設名稱是/)).toBeNull()
  first.unmount()
  // 後端記住了決定，詳情不再帶新預設。
  vi.mocked(api.getReport).mockResolvedValue({
    ...proposing,
    name_proposal: null,
  })
  render(page('/projects/p1/reports?report=r1&mode=form'))
  await screen.findByRole('textbox', { name: '報告名稱' })
  expect(screen.queryByText(/新預設名稱是/)).toBeNull()
})

it('保留的決定存不進去：說明原因，提示仍在', async () => {
  vi.mocked(api.keepDefaultName).mockRejectedValue(
    backendError('form_conflict'),
  )
  vi.mocked(api.getReport).mockResolvedValue(proposing)
  render(page('/projects/p1/reports?report=r1&mode=form'))
  fireEvent.click(await screen.findByRole('button', { name: '保留目前填寫' }))
  expect(await screen.findByText(/別的分頁或同事剛改過/)).toBeVisible()
  expect(screen.getByText(/新預設名稱是「新名稱」/)).toBeVisible()
})

it('產生中改挑選範圍：用後端的專用代碼說明原因與下一步', async () => {
  vi.mocked(api.saveReportSelections).mockRejectedValue(
    backendError('generating'),
  )
  fireEvent.click(await openPick())
  expect(await screen.findByText(/正在產生預覽/)).toBeInTheDocument()
  expect(screen.getByText(/不能修改挑選範圍/)).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: '載入最新內容' }),
  ).toBeInTheDocument()
})

it('套用編號組成遇到別處已改過：說明並可載入最新內容', async () => {
  vi.mocked(api.applyDefaultNumber).mockRejectedValue(
    backendError('numbering_conflict'),
  )
  await openForm()
  fireEvent.click(screen.getByText('調整這份報告的編號組成'))
  fireEvent.click(screen.getByRole('button', { name: '套用編號組成' }))
  const message = await screen.findByText(/編號組成沒有套用/)
  const details = message.closest('details')
  expect(details).toContainElement(
    screen.getByRole('button', { name: '載入最新內容' }),
  )
})

it('編號組成超過長度：指出是編號太長，並說要縮短哪些欄位', async () => {
  vi.mocked(api.applyDefaultNumber).mockRejectedValue(
    backendError('document_number_too_long'),
  )
  await openForm()
  fireEvent.click(screen.getByText('調整這份報告的編號組成'))
  fireEvent.click(screen.getByRole('button', { name: '套用編號組成' }))
  expect(await screen.findByText(/超過 100 個字/)).toBeVisible()
  expect(screen.queryByRole('button', { name: '載入最新內容' })).toBeNull()
})

function pageWithState(
  state: 'ACTIVE' | 'CLOSED' | 'ARCHIVED',
  url = '/projects/p1/reports',
) {
  return (
    <ProjectLifecycleContext.Provider value={state}>
      {page(url)}
    </ProjectLifecycleContext.Provider>
  )
}

it('專案結案：列表仍可新增與查看，詳情可刪草稿', async () => {
  render(pageWithState('CLOSED'))
  expect(
    await screen.findByRole('button', { name: '＋ 新報告' }),
  ).toBeInTheDocument()
  expect(screen.getByRole('link', { name: detail.name! })).toHaveAttribute(
    'href',
    '/projects/p1/reports/r1',
  )
  expect(screen.queryByRole('button', { name: '刪除草稿' })).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: detail.name! }))
  expect(
    await screen.findByRole('button', { name: '刪除草稿' }),
  ).toBeInTheDocument()
  expect(screen.queryByText(/專案已封存/)).toBeNull()
})

it('專案封存：報告列表唯讀並說明原因，不顯示新增入口', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [
      {
        ...detail,
        name: '封存專案工作版',
        current_revision_label: 'A',
        has_working_revision: true,
        working: {
          report_id: 'archived-working',
          status: 'PENDING_ISSUE',
          letter: 'A',
          send_no: 2,
        },
      },
    ],
    next_cursor: null,
  })
  render(pageWithState('ARCHIVED'))
  expect(
    await screen.findByText(/專案已封存，報告只能查看與下載/),
  ).toBeVisible()
  expect(screen.getByText(/恢復專案/)).toBeVisible()
  expect(screen.queryByRole('button', { name: '＋ 新報告' })).toBeNull()
  expect(
    screen.queryByRole('link', { name: '封存專案工作版' }),
  ).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '刪除草稿' })).toBeNull()
  expect(screen.getByText('封存專案工作版')).toBeInTheDocument()
  expect(screen.getByText(/新版編輯中：版次 A，待核發/)).toBeInTheDocument()
})

it('專案封存：直接開表單網址也只能查看，不顯示表單', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  render(pageWithState('ARCHIVED', '/projects/p1/reports?report=r1&mode=form'))
  expect(
    await screen.findByText(/專案已封存，報告只能查看與下載/),
  ).toBeVisible()
  expect(screen.queryByRole('textbox', { name: '報告名稱' })).toBeNull()
  expect(screen.queryByRole('button', { name: '重新產生' })).toBeNull()
})

it('專案封存：詳情頁不顯示刪除草稿危險操作', async () => {
  vi.mocked(api.getReport).mockResolvedValue(detail)
  render(pageWithState('ARCHIVED', '/projects/p1/reports?report=r1'))
  expect(
    await screen.findByText(/專案已封存，報告只能查看與下載/),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '刪除草稿' })).toBeNull()
})

it('填表單時專案剛被封存：存檔失敗說明專案已封存', async () => {
  vi.mocked(api.saveReportForm).mockRejectedValue(
    backendError('project_archived'),
  )
  const field = await openForm()
  fireEvent.change(field, { target: { value: '我改的' } })
  fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
  expect(
    await screen.findByText(/專案已封存，報告只能查看與下載/),
  ).toBeVisible()
})

it('核發完成後清除前一步的預覽核對提示', async () => {
  vi.mocked(api.getReport)
    .mockResolvedValueOnce(detail)
    .mockResolvedValue({
      ...generated,
      can_issue: true,
      snapshot_id: 'reviewed',
    })
  vi.mocked(api.regenerateReport).mockResolvedValue({} as never)
  vi.mocked(api.issueReport).mockResolvedValue({})
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '產生報告' }))
  await screen.findByText('預覽已產生，請下載核對。')
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    status: 'ISSUED',
    can_issue: true,
    downloads: { docx: null, pdf: null },
    issued_downloads: { docx: '/issued.docx', pdf: '/issued.pdf' },
  })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await screen.findByText(/系統不會幫你寄出/)
  expect(screen.queryByText('預覽已產生，請下載核對。')).toBeNull()
})

it('查閱人員的非現行連結只提供安全的現行版與清單入口', async () => {
  vi.mocked(api.getReport)
    .mockRejectedValueOnce(
      new HttpError(403, 'permission.denied', {
        current_report_id: 'current',
      }),
    )
    .mockResolvedValueOnce({
      ...generated,
      id: 'current',
      status: 'ISSUED',
      can_read_history: false,
      viewer_project_role: 'viewer',
    })
  render(page('/projects/p1/reports?report=old', false))
  expect(await screen.findByText('你只能看現行版。')).toBeVisible()
  expect(screen.getByRole('button', { name: '← 返回報告清單' })).toBeVisible()
  expect(screen.queryByText(/尚未核發|被新版取代|新版草稿/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '看現行版' }))
  expect(
    await screen.findByRole('button', { name: '← 返回報告清單' }),
  ).toBeVisible()
  expect(screen.queryByText(/這是現行核發版/)).toBeNull()
  expect(
    screen.queryByRole('link', { name: '前往查核項目修正來源' }),
  ).toBeNull()
})

it('核發中途封存立即收起全部寫入入口且不誤說角色不足', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_issue: true,
    snapshot_id: 's1',
  })
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'project.archived'),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(
    await screen.findByText(/專案已封存，報告只能查看與下載/),
  ).toBeVisible()
  expect(screen.getByText(/這次沒有核發/)).toBeVisible()
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
  expect(screen.queryByRole('button', { name: '重新產生' })).toBeNull()
  expect(screen.queryByText(/修改或重新產生需要專案工程師/)).toBeNull()
  expect(screen.queryByText(/再由專案經理核發/)).toBeNull()
})

it('重新產生取得新預覽後清掉核發前一次的錯誤', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_issue: true,
    snapshot_id: 's1',
  })
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'report.source_changed'),
  )
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(/內容剛被更新，請重新核對/)).toBeVisible()
  vi.mocked(api.regenerateReport).mockResolvedValue({
    report_id: 'r1',
    attempt_id: 'a1',
    status: 'SUCCEEDED',
    snapshot_sha256: 'hash',
    downloads: { docx: '/a.docx', pdf: '/a.pdf' },
  })
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_issue: true,
    snapshot_id: 's2',
  })
  fireEvent.click(screen.getByRole('button', { name: '重新產生' }))
  expect(await screen.findByText(/預覽已產生，請下載核對/)).toBeVisible()
  expect(screen.queryByText(/內容剛被更新，請重新核對/)).toBeNull()
})

it('空清單保留完整引導並分句，不重複另一張空卡片', async () => {
  vi.mocked(api.listReports).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
  render(page('/projects/p1/reports'))
  expect(await screen.findByText('還沒有報告。')).toBeVisible()
  expect(
    screen.getByText('先到「查驗單」勾選已完成的單，按「做成報告」。'),
  ).toBeVisible()
  expect(screen.getByText('也可以按「＋ 新報告」。')).toBeVisible()
  expect(screen.queryByText('目前還沒有可看的正式報告。')).toBeNull()
})

it('詳情頁（待核發）有「調整收錄內容」，進去看得到本報告收錄', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: /調整收錄內容/ }))
  expect(
    await screen.findByRole('heading', { name: '調整收錄內容' }),
  ).toBeVisible()
  expect(screen.getByLabelText('本報告收錄')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '← 返回這份報告' }))
  expect(
    await screen.findByRole('button', { name: /調整收錄內容/ }),
  ).toBeVisible()
})

it('已核發的報告沒有「調整收錄內容」，直接開網址也不能進', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    status: 'ISSUED',
  })
  render(page('/projects/p1/reports?report=r1&mode=coverage'))
  await screen.findByRole('heading', { name: detail.name! })
  expect(screen.queryByLabelText('本報告收錄')).toBeNull()
})

it('#1305：預覽成功只留一條產生結果', async () => {
  vi.mocked(api.getReport).mockResolvedValue(generated)
  vi.mocked(api.regenerateReport).mockResolvedValue({} as never)
  render(page('/projects/p1/reports?report=r1'))
  fireEvent.click(await screen.findByRole('button', { name: '重新產生' }))
  await screen.findByText('預覽已產生，請下載核對。')
  expect(screen.getAllByText(/預覽已產生/)).toHaveLength(1)
})

it('#1305：有效預覽以下載為主要動作，重新產生為次要', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_issue: false,
  })
  render(page('/projects/p1/reports?report=r1'))
  const regenerate = await screen.findByRole('button', {
    name: '重新產生',
  })
  expect(screen.getByRole('link', { name: '下載預覽 PDF' })).toHaveClass(
    'btn-primary',
  )
  expect(regenerate).toHaveClass('btn-secondary')
  expect(regenerate.closest('.report-primary-actions')).toBeNull()
  expect(regenerate.closest('.report-file-actions')).not.toBeNull()
})

it('待核發經理底列只留下載預覽與核發', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...generated,
    can_issue: true,
    can_read_history: true,
    issue_requires_named_account: false,
  })
  render(page('/projects/p1/reports?report=r1'))

  const download = await screen.findByRole('link', {
    name: '下載預覽 PDF',
  })
  const issue = screen.getByRole('button', { name: '核發報告' })
  const fixedActions = download.closest('.report-primary-actions')
  if (!(fixedActions instanceof HTMLElement)) {
    throw new Error('待核發底列必須存在')
  }
  expect(fixedActions).toContainElement(issue)
  expect(within(fixedActions).getAllByRole('button')).toHaveLength(1)
  expect(within(fixedActions).getAllByRole('link')).toHaveLength(1)
  expect(
    screen
      .getByRole('button', { name: '重新產生' })
      .closest('.report-primary-actions'),
  ).toBeNull()
})
