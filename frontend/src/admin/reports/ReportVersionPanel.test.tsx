import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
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
  getReport: vi.fn(),
}))
const detail = {
  id: 'r1',
  document_number: 'DEMO-001',
  revision_label: 'A',
  revision: 1,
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
  vi.mocked(api.getReport).mockResolvedValue(detail)
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
})
function show(
  value = detail,
  archived = false,
  extra: Partial<React.ComponentProps<typeof ReportVersionPanel>> = {},
) {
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
              {...extra}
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
  // #1295：數量含已改善的不符合，不能說成都還沒改善。
  const warning = screen.getByText(/這份報告有 1 個不符合/)
  expect(warning).toHaveTextContent(
    '這份報告有 1 個不符合，業主會看到。報告印查核當時的判定，已改善的也會列出；還沒改善的，可以先按「取消」去處理。',
  )
  expect(warning).not.toHaveTextContent('要先改善請按')
  expect(screen.getByText(/DEMO-001/)).toBeVisible()
  const confirm = screen.getByRole('button', { name: '仍要核發' })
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
it.each([
  ['spot_check', true],
  ['self_inspection', false],
])('核發確認的二級提示：%s 顯示 %s', (level, shown) => {
  show({
    ...detail,
    coverage: [{ id: 'i1', inspection_level: level }],
  } as unknown as api.ReportDetail)
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  const note =
    '這份報告會用承攬方的自主檢查表格式；監造用的抽查紀錄表尚未提供。'
  expect(screen.queryByText(note) !== null).toBe(shown)
})
it('並行變更載入最新並要求重新核對', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'report.source_changed'),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  await screen.findByText(/內容剛被更新，請重新核對/)
  expect(update).toHaveBeenCalled()
})
it('舊格式預覽被拒絕核發時說系統已更新，不說資料改過', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'report.preview_outdated'),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  await screen.findByText('系統已更新，請重新產生預覽，核對後再核發。')
  expect(screen.queryByText(/資料已變動|內容剛被更新/)).toBeNull()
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
it('#1295：查閱人員看核發版，說明寫怎麼看，不叫他請業主簽名', () => {
  const issued = {
    ...detail,
    status: 'ISSUED',
    can_issue: false,
    issued_downloads: { docx: '/a.docx', pdf: '/a.pdf' },
  } as api.ReportDetail
  const view = show({ ...issued, can_read_history: false })
  expect(
    screen.getByText(
      '這是現行核發版，可以下載 PDF 查看或列印。內容需要更正時，請聯絡專案經理。',
    ),
  ).toBeVisible()
  expect(screen.queryByText(/請業主簽名|系統不會幫你寄出/)).toBeNull()
  expect(screen.getByRole('link', { name: '下載正式 PDF' })).toBeVisible()
  view.unmount()
  // 查核人員以上負責送出，下一步說明不變。
  show(issued)
  expect(screen.getByText(/列印 → 請業主簽名/)).toBeVisible()
})
it('現行核發版的說明是兩個段落，ⓘ 只出現在第一段', () => {
  show({
    ...detail,
    status: 'ISSUED',
    can_issue: false,
    issued_downloads: { docx: '/a.docx', pdf: '/a.pdf' },
  } as api.ReportDetail)
  const notice = screen.getByText(/這是現行核發版/).closest('[role="status"]')!
  // 文字與段落混排時 ⓘ 會被掛到第二段；整個說明都要包在段落裡。
  expect(notice.firstElementChild?.tagName).toBe('P')
  expect(notice.firstChild).toBe(notice.firstElementChild)
  expect(notice.querySelectorAll(':scope > p')).toHaveLength(2)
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
  expect(open).toHaveBeenCalledWith(
    'r2',
    expect.stringContaining('新版草稿已建立'),
  )
})

it.each(['issued', 'pending', 'unknown'] as const)(
  '核發回應遺失先重讀：%s',
  async (result) => {
    vi.mocked(api.issueReport).mockRejectedValue(new Error('network'))
    if (result === 'unknown')
      vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
    else
      vi.mocked(api.getReport).mockResolvedValue({
        ...detail,
        status: result === 'issued' ? 'ISSUED' : 'PENDING_ISSUE',
      })
    show()
    fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
    fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
    await waitFor(() => expect(api.getReport).toHaveBeenCalledWith('p1', 'r1'))
    if (result === 'issued') {
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'ISSUED' }),
        ),
      )
      expect(screen.queryByRole('dialog')).toBeNull()
    } else if (result === 'pending') {
      expect(await screen.findByText(/仍待核發/)).toBeVisible()
    } else {
      expect(
        await screen.findByText(/無法確認是否已核發，請重新整理/),
      ).toBeVisible()
      expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
    }
    expect(screen.queryByText(/尚未提供正式檔/)).toBeNull()
  },
)

it.each([
  [
    422,
    'request.validation_failed',
    { code: 'PHOTO_UNAVAILABLE', photos: [{ label: 'DEMO 項目照片' }] },
    /有照片讀不到/,
  ],
  [
    503,
    'server.temporarily_unavailable',
    { code: 'STORAGE_UNAVAILABLE' },
    /檔案暫時存不進去/,
  ],
  [
    503,
    'server.temporarily_unavailable',
    { code: 'PDF_CONVERSION_TIMEOUT' },
    /照片較多或系統忙碌.*這次尚未核發.*請減少照片或分成幾份/,
  ],
  [429, 'report.generation_busy', undefined, /等 7 秒後再按「核發」/],
  [409, 'project.archived', undefined, /專案已封存，報告只能查看與下載/],
] as const)('核發依原因說明 %s %s', async (status, code, details, message) => {
  const error = new HttpError(status, code, details)
  error.retryAfterSeconds = 7
  vi.mocked(api.issueReport).mockRejectedValue(error)
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.queryByText(/轉檔服務/)).toBeNull()
})

it('已有工作版直接提供入口，不再讓人填無效修訂說明', async () => {
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        revision_letter: 'B',
        status: 'DRAFT',
        is_current: false,
        issued_at: null,
        issued_by_name: null,
        revision_note: 'DEMO 更正',
      },
    ],
    next_cursor: null,
  })
  show({ ...detail, status: 'ISSUED', has_working_revision: true })
  fireEvent.click(await screen.findByRole('button', { name: '看新版 B' }))
  expect(open).toHaveBeenCalledWith('r2')
  expect(screen.queryByRole('button', { name: '出新版' })).toBeNull()
})

it('新版衝突重新抓歷史，錯誤只顯示一次並提供新版入口', async () => {
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    status: 'ISSUED',
    has_working_revision: true,
  })
  vi.mocked(api.reviseReport).mockRejectedValue(
    new HttpError(409, 'report.revision_exists'),
  )
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  fireEvent.change(screen.getByLabelText('修訂說明'), {
    target: { value: 'DEMO 更正' },
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        revision_letter: 'B',
        status: 'DRAFT',
        is_current: false,
        issued_at: null,
        issued_by_name: null,
        revision_note: 'DEMO 同事更正',
      },
    ],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '建立新版草稿' }))
  expect(await screen.findByRole('button', { name: '看新版 B' })).toBeVisible()
  expect(screen.getAllByText(/已經有新版草稿/)).toHaveLength(1)
  expect(api.reportHistory).toHaveBeenCalledTimes(2)
})

it('建立新版回應遺失仍先重讀報告與歷史', async () => {
  vi.mocked(api.reviseReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockResolvedValue({ ...detail, status: 'ISSUED' })
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  fireEvent.change(screen.getByLabelText('修訂說明'), {
    target: { value: 'DEMO 更正' },
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        revision_letter: 'B',
        status: 'DRAFT',
        is_current: false,
        issued_at: null,
        issued_by_name: null,
        revision_note: 'DEMO 更正',
      },
    ],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '建立新版草稿' }))
  await waitFor(() => expect(api.getReport).toHaveBeenCalledWith('p1', 'r1'))
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith('r2', expect.stringContaining('新版 B')),
  )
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

it.each([
  ['DRAFT', /這是新版草稿/],
  ['EXPIRED', /這是新版草稿/],
  ['PENDING_ISSUE', /預覽已產生，請先下載核對/],
  ['CANCELLED', /這份草稿已捨棄，不能繼續編修/],
] as const)('新版說明依狀態顯示 %s', (status, explanation) => {
  show({ ...detail, status, revision: 2, current_revision_label: 'A' })
  expect(screen.getByText(explanation)).toBeVisible()
})

it('閘道帶未知分類也先確認狀態，不把 503 當成尚未核發', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(503, 'server.temporarily_unavailable', {
      code: 'UPSTREAM_TIMEOUT',
    }),
  )
  vi.mocked(api.getReport).mockResolvedValue({ ...detail, status: 'ISSUED' })
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ISSUED' }),
    ),
  )
  expect(screen.queryByText(/尚未核發|核發沒有完成/)).toBeNull()
})

it.each(['unknown', 'not-found'] as const)(
  '建立新版回應遺失：%s',
  async (result) => {
    vi.mocked(api.reviseReport).mockRejectedValue(new Error('network'))
    if (result === 'unknown')
      vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
    else
      vi.mocked(api.getReport).mockResolvedValue({
        ...detail,
        status: 'ISSUED',
      })
    show({ ...detail, status: 'ISSUED' })
    fireEvent.click(screen.getByRole('button', { name: '出新版' }))
    fireEvent.change(screen.getByLabelText('修訂說明'), {
      target: { value: 'DEMO 保留說明' },
    })
    fireEvent.click(screen.getByRole('button', { name: '建立新版草稿' }))
    if (result === 'unknown')
      expect(await screen.findByText(/無法確認是否已建立新版/)).toBeVisible()
    else {
      expect(await screen.findByText(/尚未找到新版草稿/)).toBeVisible()
      expect(screen.getByLabelText('修訂說明')).toHaveValue('DEMO 保留說明')
    }
    expect(open).not.toHaveBeenCalled()
  },
)

const draftB = {
  report_id: 'r2',
  revision: 2,
  revision_letter: 'B',
  status: 'DRAFT',
  is_current: false,
  issued_at: null,
  issued_by_name: null,
  revision_note: 'DEMO 更正',
}

function pendingRead<T>() {
  let release!: (value: T) => void
  let fail!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    release = resolve
    fail = reject
  })
  return { promise, release, fail }
}

it('核發回應遺失重新確認期間，說的是核發不是建立新版', async () => {
  const latest = pendingRead<api.ReportDetail>()
  vi.mocked(api.issueReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockReturnValue(latest.promise)
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  await waitFor(() => expect(api.getReport).toHaveBeenCalled())
  expect(screen.getByText(/正在核發/)).toBeVisible()
  expect(screen.queryByText(/正在建立新版草稿/)).toBeNull()
  latest.release({ ...detail, status: 'ISSUED' })
})

it('建立新版回應遺失重新確認期間，說的是建立新版', async () => {
  const latest = pendingRead<api.ReportDetail>()
  vi.mocked(api.reviseReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockReturnValue(latest.promise)
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  fireEvent.change(screen.getByLabelText('修訂說明'), {
    target: { value: 'DEMO 更正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '建立新版草稿' }))
  expect(await screen.findByText(/正在建立新版草稿/)).toBeVisible()
  expect(screen.queryByText(/正在核發/)).toBeNull()
  latest.release({ ...detail, status: 'ISSUED' })
})

it('剛核發完，舊歷史裡自己的待核發列不算新版進行中', async () => {
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        ...draftB,
        report_id: 'r1',
        revision: 1,
        revision_letter: 'A',
        status: 'PENDING_ISSUE',
      },
    ],
    next_cursor: null,
  })
  show({
    ...detail,
    status: 'ISSUED',
    issued_downloads: { docx: '/a.docx', pdf: '/a.pdf' },
  })
  await waitFor(() => expect(api.reportHistory).toHaveBeenCalled())
  expect(screen.getByRole('button', { name: '出新版' })).toBeVisible()
  expect(screen.queryByText(/進行中，核發前這一版仍是現行版/)).toBeNull()
  expect(screen.queryByRole('button', { name: /看新版/ })).toBeNull()
})

it('無法確認是否建立新版，重新整理後一併重抓歷史並出現看新版', async () => {
  vi.mocked(api.reviseReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  fireEvent.change(screen.getByLabelText('修訂說明'), {
    target: { value: 'DEMO 更正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '建立新版草稿' }))
  await screen.findByText(/無法確認是否已建立新版/)
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    status: 'ISSUED',
    has_working_revision: true,
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [draftB],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }))
  fireEvent.click(await screen.findByRole('button', { name: '看新版 B' }))
  expect(open).toHaveBeenCalledWith('r2')
})

it('重新整理仍連不上時明說還是連不上，按鈕可再按', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  await screen.findByText(/無法確認是否已核發/)
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }))
  expect(await screen.findByText(/還是連不上/)).toBeVisible()
  expect(screen.getByRole('button', { name: '重新整理' })).toBeEnabled()
})

it('核發確認框：樣板名稱、版次與是否內建照後端回傳顯示', () => {
  const view = show({
    ...detail,
    template_name: '廠內通用表',
    template_is_builtin: true,
    template_version: 1,
  })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  expect(
    screen.getByText('使用樣板：廠內通用表・v1（系統內建）'),
  ).toBeVisible()
  expect(screen.queryByText(/demonstration/)).toBeNull()
  view.unmount()
  show({ ...detail, template_name: '示範廠自訂樣板', template_version: 3 })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  expect(screen.getByText('使用樣板：示範廠自訂樣板・v3')).toBeVisible()
})

function ArchiveHost() {
  const [archived, setArchived] = useState(false)
  return (
    <ReportVersionPanel
      detail={detail}
      projectId="p1"
      archived={archived}
      onChanged={update}
      onOpen={open}
      onArchived={() => setArchived(true)}
    />
  )
}

it('核發被封存拒絕：操作區內說明這次沒有核發', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'project.archived'),
  )
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: '/', element: <ArchiveHost /> }])}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  const note = await screen.findByText(/這次沒有核發/)
  expect(note.closest('.report-action-region')).not.toBeNull()
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
})

it('內建管理員在核發操作位置看見本人帳號提示', () => {
  show({
    ...detail,
    can_issue: false,
    can_revise: true,
    issue_requires_named_account: true,
  })
  const note = screen.getByText('請用你本人的帳號核發')
  expect(note.closest('[aria-label="報告主要操作"]')).not.toBeNull()
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
  expect(screen.queryByText(/核發或出新版請找專案經理/)).toBeNull()
})
it('內建管理員仍可依一般權限出新版', () => {
  show({
    ...detail,
    status: 'ISSUED',
    can_issue: false,
    can_revise: true,
    issue_requires_named_account: true,
  })
  fireEvent.click(screen.getByRole('button', { name: '出新版' }))
  expect(screen.getByRole('group', { name: '建立新版草稿' })).toBeVisible()
})
it('核發被具名規則拒絕時顯示後端白話說明', async () => {
  const message =
    '請用你本人的帳號操作；需要系統管理員權限請建立具名管理員帳號'
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(403, 'report.builtin_admin_not_allowed', [message]),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '仍要核發' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.queryByText('你沒有權限執行這項操作。')).toBeNull()
})
it('出新版依後端獨立權限旗標，明確拒絕時不提供入口', () => {
  show({ ...detail, status: 'ISSUED', can_revise: false })
  expect(screen.queryByRole('button', { name: '出新版' })).toBeNull()
})
