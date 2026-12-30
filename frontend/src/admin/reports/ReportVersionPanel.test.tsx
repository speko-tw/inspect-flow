import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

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
  viewer_project_role: 'manager',
  id: 'r1',
  document_number: 'DEMO-001',
  letter: 'A',
  revision: 1,
  status: 'PENDING_ISSUE',
  snapshot_id: 'reviewed',
  preview_stale: false,
  can_issue: true,
  can_read_history: true,
  review_counts: {
    items: 1,
    points: 2,
    photos: 3,
    nonconforming: 1,
    open_defects: 0,
  },
} as api.ReportDetail
const update = vi.fn()
const open = vi.fn()
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-26T04:00:00Z'))
  vi.mocked(api.reviseReport).mockResolvedValue({ report_id: 'r2' })
  vi.mocked(api.getReport).mockResolvedValue(detail)
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
})
afterEach(() => vi.useRealTimers())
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
  const warning = within(
    screen.getByRole('group', { name: '核發這份報告？' }),
  ).getByText(/產生時：1 個不符合項目，沒有未改善的缺失。/)
  expect(warning).toHaveTextContent(
    '產生時：1 個不符合項目，沒有未改善的缺失。',
  )
  expect(warning).not.toHaveTextContent('可以先按「取消」去處理')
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
it('缺少既有缺失統計時只列不符合項次，不猜測改善狀態', () => {
  show({
    ...detail,
    review_counts: {
      items: 1,
      points: 2,
      photos: 3,
      nonconforming: 1,
    },
  })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  expect(
    screen.getByText(/產生時：1 個不符合項目。業主會看到產生時的判定。/),
  ).toBeVisible()
  expect(screen.queryByText(/缺失都已改善|沒有未改善的缺失/)).toBeNull()
})

it('核發確認列出尚未改善的缺失筆數，不把項次數相減', () => {
  show({
    ...detail,
    review_counts: {
      items: 2,
      points: 4,
      photos: 0,
      nonconforming: 3,
      open_defects: 5,
    },
  })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  expect(
    within(screen.getByRole('group', { name: '核發這份報告？' })).getByText(
      /產生時：3 個不符合項目，還有 5 筆缺失未改善。/,
    ),
  ).toBeVisible()
})
it.each([
  [3, 5, '3 個不符合項目，還有 5 筆缺失未改善'],
  [2, 0, '2 個不符合項目，沒有未改善的缺失'],
])(
  '待核發頁與核發確認都醒目呈現產生時的缺失統計：%s / %s',
  (nonconforming, openDefects, summary) => {
    show({
      ...detail,
      review_counts: {
        items: 3,
        points: 6,
        photos: 2,
        nonconforming,
        open_defects: openDefects,
      },
    })
    const pendingWarning = screen.getByText(`產生時：${summary}。`)
    expect(pendingWarning.closest('.notice')).toHaveClass('notice-warning')
    fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
    expect(
      screen.getByText(
        new RegExp(`產生時：${summary}。業主會看到產生時的判定。`),
      ),
    ).toBeVisible()
  },
)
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
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await screen.findByText(/內容剛被更新，請重新核對/)
  expect(update).toHaveBeenCalled()
})
it('過期預覽保留停用核發，並以描述連到重新產生原因', () => {
  show({
    ...detail,
    preview_stale: true,
    change_summary: '版次或送出次數已更新，請重新產生預覽',
  })
  const issue = screen.getByRole('button', { name: '核發報告' })
  expect(issue).toBeDisabled()
  expect(
    document.getElementById(issue.getAttribute('aria-describedby')!),
  ).toHaveTextContent('版次或送出次數已更新，請重新產生預覽')
})
it('正式版有新版編輯中時保留正式下載並可開啟更正草稿', () => {
  const working = { report_id: 'r2', status: 'DRAFT', letter: 'A', send_no: 2 }
  show({
    ...detail,
    status: 'ISSUED',
    working,
    issued_downloads: { docx: null, pdf: '/issued.pdf' },
  })
  expect(screen.getByText('正在更正')).toBeVisible()
  const workingNotice = screen.getByText('正在更正').parentElement!
  expect(workingNotice).toHaveTextContent('新版編輯中：版次 A，草稿。')
  expect(workingNotice).toHaveTextContent('新版核發前，現行仍是版次 A。')
  expect(workingNotice).not.toHaveTextContent('重送之前')
  const workingDraft = screen.getByRole('button', {
    name: '看更正中的草稿',
  })
  const formalDownload = screen.getByRole('link', {
    name: '下載正式 PDF',
  })
  expect(
    workingDraft.compareDocumentPosition(formalDownload) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(workingDraft).toHaveClass('btn-primary')
  fireEvent.click(workingDraft)
  expect(open).toHaveBeenCalledWith('r2')
  expect(screen.getByRole('link', { name: '下載正式 PDF' })).toBeVisible()
})
it.each([
  ['DRAFT', '草稿'],
  ['GENERATING', '產生中'],
  ['PENDING_ISSUE', '待核發'],
])('更正中草稿依真實狀態標示：%s', (status, label) => {
  show({
    ...detail,
    status: 'ISSUED',
    working: { report_id: 'r2', status, letter: 'B', send_no: 1 },
  })
  expect(screen.getByText('正在更正').parentElement).toHaveTextContent(
    `新版編輯中：版次 B，${label}。`,
  )
})
it('更正中草稿缺少狀態時不猜成待核發', () => {
  const working = {
    report_id: 'r2',
    letter: 'B',
    send_no: 1,
  } as unknown as NonNullable<api.ReportDetail['working']>
  show({ ...detail, status: 'ISSUED', working })
  const workingNotice = screen.getByText('正在更正').parentElement!
  expect(workingNotice).toHaveTextContent('新版編輯中：版次 B。')
  expect(workingNotice).toHaveTextContent('新版核發前，現行仍是版次 A。')
  expect(workingNotice).not.toHaveTextContent('待核發')
})

it.each(['DRAFT', 'PENDING_ISSUE'] as const)(
  '工程師在%s只看到核發指引，不提更正',
  (status) => {
    show({
      ...detail,
      status,
      can_issue: false,
      can_revise: false,
      viewer_project_role: 'engineer',
      managers: ['DEMO 經理'],
    })
    const guidance = screen.getByText(/核發請找專案經理/)
    expect(guidance).toHaveTextContent('核發請找專案經理：DEMO 經理。')
    expect(guidance).not.toHaveTextContent('更正')
  },
)

it('核發進行中時確認按鈕顯示核發中', async () => {
  vi.mocked(api.issueReport).mockReturnValue(new Promise(() => {}))
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByRole('button', { name: '核發中…' })).toBeDisabled()
})

it('核發進行中時確認框只保留報告名稱、進度與按鈕', async () => {
  vi.mocked(api.issueReport).mockReturnValue(new Promise(() => {}))
  show({ ...detail, name: 'DEMO 現場報告' })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))

  const dialog = await screen.findByRole('group', { name: '核發這份報告？' })
  expect(dialog).toHaveTextContent('DEMO 現場報告')
  expect(dialog).toHaveTextContent('正在產生文件，約需一分鐘。')
  expect(
    within(dialog).getByRole('button', { name: '核發中…' }),
  ).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: '取消' })).toBeDisabled()
  expect(dialog).not.toHaveTextContent('版次 A')
  expect(dialog).not.toHaveTextContent('個檢查項目')
  expect(dialog).not.toHaveTextContent('張照片')
  expect(dialog).not.toHaveTextContent('登記送出')
})

it('更正版核發確認只顯示一次取代現行版說明', () => {
  show({
    ...detail,
    revision: 2,
    current_revision_label: 'A',
  })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  expect(screen.getByText('會取代現行版 A')).toBeVisible()
  expect(screen.queryByText('核發後，這份會取代前一版已核發報告。')).toBeNull()
})
it.each([
  [{ sent_on: null }, /已核發，還沒送出/],
  [
    { sent_on: '2026-12-20' },
    /已送出（2026\/12\/20），等業主回覆接不接受查驗/,
  ],
  [
    {
      sent_on: '2026-12-20',
      owner_response: { kind: 'OWNER_ACCEPTED', occurred_on: '2026-12-22' },
    },
    /業主已接受（2026\/12\/22）/,
  ],
  [
    {
      sent_on: '2026-12-20',
      owner_response: { kind: 'OWNER_REJECTED', occurred_on: '2026-12-22' },
    },
    /業主不接受（2026\/12\/22）.*更正後還是版次 A/,
  ],
  [
    { sent_on: '2026-12-20', paper_returned_on: '2026-12-23' },
    /業主高層已退回紙本（2026\/12\/23）.*新版會是版次 B/,
  ],
  [{}, /這是現行核發版.*PDF 查看、列印或交付業主/],
] as const)('已核發唯讀狀態句符合新舊契約', (fields, expected) => {
  show({ ...detail, status: 'ISSUED', ...fields } as api.ReportDetail)
  expect(screen.getByText(expected)).toBeVisible()
  expect(screen.queryByText(/請業主簽名/)).toBeNull()
})
it.each(['DRAFT', 'GENERATING', 'PENDING_ISSUE', 'EXPIRED'])(
  '新版更正橫幅在核發前保留：%s',
  (status) => {
    show({
      ...detail,
      status,
      revision: 2,
      current_revision_label: 'A',
      numbering: { letter: 'A', send_no: 3, provisional: true },
      revision_note: '修正照片說明',
    })
    expect(screen.getByText(/還是版次 A，這會是第 3 次送出/)).toBeVisible()
    expect(screen.getByText(/新版核發前，現行仍是版次 A。/)).toBeVisible()
    expect(screen.getByText('要改的：修正照片說明')).toBeVisible()
    expect(screen.queryByText('修訂說明：修正照片說明')).toBeNull()
  },
)
it.each(['ISSUED', 'SUPERSEDED'])('核發後移除新版更正橫幅：%s', (status) => {
  show({
    ...detail,
    status,
    revision: 2,
    numbering: { letter: 'A', send_no: 3, provisional: false },
    revision_note: '修正照片說明',
  })
  expect(screen.queryByText(/還是版次 A，這會是第 3 次送出/)).toBeNull()
  expect(screen.queryByText('要改的：修正照片說明')).toBeNull()
  expect(screen.getByText('修訂說明：修正照片說明')).toBeVisible()
})
it('#1305：有效預覽優先下載核對，核發維持可見可用次要操作', () => {
  show()
  expect(screen.getByRole('button', { name: '核發報告' })).toHaveClass(
    'btn-secondary',
  )
})
it.each([
  ['report.preview_changed', '預覽剛被更新，請重新核對最新預覽。'],
  ['report.numbering_changed', '版次或送出次數已更新，請重新產生預覽'],
] as const)('%s 留在核發框並重新載入新 snapshot', async (code, message) => {
  vi.mocked(api.issueReport).mockRejectedValueOnce(new HttpError(409, code))
  // 409 會先讀回一次；使用者重載時，伺服器仍回同一份新快照。
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    snapshot_id: 'new-snapshot',
  })
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.getByRole('heading', { name: '核發這份報告？' })).toBeVisible()
  expect(
    screen.getByText(
      /核發後內容固定；一般更正沿用同一版次，只有業主高層退回紙本重新進件才升版。/,
    ),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '確認核發' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '確認核發' })).toBeEnabled(),
  )
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await waitFor(() => expect(api.issueReport).toHaveBeenCalledTimes(2))
  expect(api.getReport).toHaveBeenCalledTimes(2)
  expect(api.issueReport).toHaveBeenNthCalledWith(1, 'p1', 'r1', 'reviewed')
  expect(api.issueReport).toHaveBeenNthCalledWith(
    2,
    'p1',
    'r1',
    'new-snapshot',
  )
  // 父層仍持有原 props，不可蓋過使用者重載後核對的識別。
  expect(detail.snapshot_id).toBe('reviewed')
  await waitFor(() =>
    expect(api.issueReport).toHaveBeenLastCalledWith(
      'p1',
      'r1',
      'new-snapshot',
    ),
  )
})
it('舊格式預覽被拒絕核發時說系統已更新，不說資料改過', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'report.preview_outdated'),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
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
  const view = show({
    ...issued,
    can_read_history: false,
    viewer_project_role: 'viewer',
  })
  expect(screen.queryByText(/這是現行核發版，可以下載 PDF/)).toBeNull()
  expect(screen.queryByText(/請業主簽名|系統不會幫你寄出/)).toBeNull()
  expect(screen.getByRole('link', { name: '下載 PDF' })).toBeVisible()
  view.unmount()
  // 查核人員以上負責送出，下一步說明不變。
  show(issued)
  expect(
    screen.getByText(/系統不會幫你寄出.*下載 PDF 查看、列印或交付業主/),
  ).toBeVisible()
})
it('查閱人員不顯示已送出的內部狀態句', () => {
  show({
    ...detail,
    status: 'ISSUED',
    can_issue: false,
    can_read_history: false,
    viewer_project_role: 'viewer',
    sent_on: '2026-12-20T01:00:00Z',
  } as api.ReportDetail)
  expect(screen.queryByText(/已送出（2026\/12\/20）/)).toBeNull()
  expect(screen.queryByText(/現行核發版，可以下載 PDF/)).toBeNull()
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
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: '更正管線位置' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  await waitFor(() =>
    expect(api.reviseReport).toHaveBeenCalledWith(
      'p1',
      'r1',
      '更正管線位置',
      undefined,
    ),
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
    fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
    await waitFor(() => expect(api.getReport).toHaveBeenCalledWith('p1', 'r1'))
    if (result === 'issued') {
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'ISSUED' }),
        ),
      )
      expect(
        screen.queryByRole('group', {
          name: '核發這份報告？',
        }),
      ).toBeNull()
    } else if (result === 'pending') {
      const message = await screen.findByText(/仍待核發/)
      expect(
        within(
          screen.getByRole('group', {
            name: '核發這份報告？',
          }),
        ).getByText(/仍待核發/),
      ).toBe(message)
      expect(screen.getByRole('button', { name: '確認核發' })).toBeDisabled()
    } else {
      expect(
        await screen.findByText(/無法確認是否已核發，請重新整理/),
      ).toBeVisible()
      expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
      expect(
        within(
          screen.getByRole('group', {
            name: '核發這份報告？',
          }),
        ).getByText(/無法確認是否已核發/),
      ).toBeVisible()
      expect(screen.getByRole('button', { name: '確認核發' })).toBeDisabled()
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
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.queryByText(/轉檔服務/)).toBeNull()
})

it('已有工作版直接提供入口，不再讓人填無效修訂說明', async () => {
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        letter: 'B',
        status: 'DRAFT',
        lifecycle: 'WORKING',
        issued_at: null,
        issued_by_name: null,
        revision_note: 'DEMO 更正',
      },
    ],
    next_cursor: null,
  })
  show({ ...detail, status: 'ISSUED', has_working_revision: true })
  fireEvent.click(
    await screen.findByRole('button', { name: '看更正中的草稿' }),
  )
  expect(open).toHaveBeenCalledWith('r2')
  expect(screen.queryByRole('button', { name: '更正這份報告' })).toBeNull()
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
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: 'DEMO 更正' },
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        letter: 'B',
        status: 'DRAFT',
        lifecycle: 'WORKING',
        issued_at: null,
        issued_by_name: null,
        revision_note: 'DEMO 同事更正',
      },
    ],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  expect(
    await screen.findByRole('button', { name: '看更正中的草稿' }),
  ).toBeVisible()
  expect(screen.getByText(/已經有新版草稿/)).toBeVisible()
  expect(api.reportHistory).toHaveBeenCalledTimes(2)
})

it('建立新版回應遺失仍先重讀報告與歷史', async () => {
  vi.mocked(api.reviseReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockResolvedValue({ ...detail, status: 'ISSUED' })
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: 'DEMO 更正' },
  })
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        letter: 'B',
        status: 'DRAFT',
        lifecycle: 'WORKING',
        issued_at: null,
        issued_by_name: null,
        revision_note: 'DEMO 更正',
      },
    ],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  await waitFor(() => expect(api.getReport).toHaveBeenCalledWith('p1', 'r1'))
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith('r2', expect.stringContaining('新版 B')),
  )
})

it('舊版保留現行版入口，完整版次移至獨立紀錄頁', async () => {
  vi.mocked(api.reportHistory).mockResolvedValue({
    items: [
      {
        report_id: 'r2',
        revision: 2,
        letter: 'B',
        status: 'ISSUED',
        issued_at: null,
        issued_by_name: '示範經理',
        revision_note: '更正位置',
        lifecycle: 'CURRENT',
      },
      {
        report_id: 'r1',
        revision: 1,
        letter: 'A',
        status: 'SUPERSEDED',
        issued_at: null,
        issued_by_name: '示範經理',
        revision_note: null,
        lifecycle: 'SUPERSEDED_SENT',
      },
    ],
    next_cursor: null,
  })
  show({ ...detail, status: 'SUPERSEDED' })
  const current = await screen.findByRole('button', { name: '看現行版' })
  expect(current).toHaveClass('btn-primary')
  expect(screen.queryByText(/需要更正時/)).toBeNull()
  expect(screen.getByText(/已被新版取代的舊版，請查看現行版/)).toBeVisible()
  fireEvent.click(current)
  expect(screen.queryByText('版次歷史（2）')).toBeNull()
  expect(open).toHaveBeenCalledWith('r2')
})

it.each([
  {
    label: '業主不接受',
    role: 'manager',
    fields: {
      owner_response: {
        kind: 'OWNER_REJECTED',
        occurred_on: '2026-12-23',
      },
    },
    expectedPrimary: 1,
  },
  {
    label: '業主不接受',
    role: 'engineer',
    fields: {
      owner_response: {
        kind: 'OWNER_REJECTED',
        occurred_on: '2026-12-23',
      },
    },
    expectedPrimary: 0,
  },
  {
    label: '紙本退回',
    role: 'manager',
    fields: { paper_returned_on: '2026-12-23' },
    expectedPrimary: 1,
  },
  {
    label: '紙本退回',
    role: 'engineer',
    fields: { paper_returned_on: '2026-12-23' },
    expectedPrimary: 0,
  },
] as const)(
  '$label × $role 的報告主要操作數符合權限',
  ({ role, fields, expectedPrimary }) => {
    const value = {
      ...detail,
      status: 'ISSUED',
      viewer_project_role: role,
      can_issue: role === 'manager',
      can_revise: role === 'manager',
      sent_on: '2026-12-20',
      ...fields,
    } as api.ReportDetail
    show(value)
    const actionRegion = document.querySelector('[aria-label="報告主要操作"]')!
    expect(actionRegion.querySelectorAll('.btn-primary')).toHaveLength(
      expectedPrimary,
    )
    if (role === 'manager')
      expect(screen.getByRole('button', { name: '更正這份報告' })).toHaveClass(
        'btn-primary',
      )
    else
      expect(screen.queryByRole('button', { name: '更正這份報告' })).toBeNull()
  },
)

it('輸入中文後修訂說明仍保有固定標籤，可持續組字', () => {
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  const field = screen.getByLabelText('要改什麼、為什麼', { exact: true })
  fireEvent.compositionStart(field)
  fireEvent.change(field, { target: { value: '更正管線位置' } })
  expect(screen.getByLabelText('要改什麼、為什麼', { exact: true })).toBe(
    field,
  )
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
  fireEvent.compositionEnd(field)
  expect(api.reviseReport).not.toHaveBeenCalled()
  expect(field).toHaveValue('更正管線位置')
})

it('紙本退回以更正為主操作，並說明修訂說明的顯示位置', () => {
  show({
    ...detail,
    status: 'ISSUED',
    can_revise: true,
    paper_returned_on: '2026-12-23',
    numbering: { letter: 'A', send_no: 1, provisional: false },
  })
  const revise = screen.getByRole('button', { name: '更正這份報告' })
  expect(revise).toHaveClass('btn-primary')
  expect(document.body.textContent ?? '').not.toMatch(
    /[，。；：！？、] [\p{Script=Han}]/u,
  )
  fireEvent.click(revise)
  expect(
    screen.getByText('核發後，查閱人員會在報告頁看到這段修訂說明。'),
  ).toBeVisible()
})

it('新版契約：補登已送出的前版並帶送出日期', async () => {
  show({
    ...detail,
    status: 'ISSUED',
    sent_on: null,
    numbering: { letter: 'A' },
  } as api.ReportDetail)
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.click(screen.getByLabelText('已送出（補登送出）'))
  fireEvent.change(screen.getByLabelText('送出日期'), {
    target: { value: '2026-12-25' },
  })
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: '更正位置' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  await waitFor(() =>
    expect(api.reviseReport).toHaveBeenCalledWith('p1', 'r1', '更正位置', {
      previous_sent: true,
      previous_sent_on: '2026-12-25',
    }),
  )
})

it('新版契約：未送前版不帶送出日期', async () => {
  show({
    ...detail,
    status: 'ISSUED',
    sent_on: null,
    numbering: { letter: 'A' },
  } as api.ReportDetail)
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.click(screen.getByLabelText('還沒送出'))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: '更正位置' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  await waitFor(() =>
    expect(api.reviseReport).toHaveBeenCalledWith('p1', 'r1', '更正位置', {
      previous_sent: false,
    }),
  )
})

it('前版已送出時省略 previous_sent，舊契約只送修訂說明', async () => {
  show({
    ...detail,
    status: 'ISSUED',
    sent_on: '2026-12-20',
    numbering: { letter: 'A' },
  } as api.ReportDetail)
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  expect(screen.queryByText('前一份已送出給業主了嗎？')).toBeNull()
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: '更正位置' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  await waitFor(() =>
    expect(api.reviseReport).toHaveBeenCalledWith(
      'p1',
      'r1',
      '更正位置',
      undefined,
    ),
  )
})

it('legacy revision_note only sends the note', async () => {
  show({ ...detail, status: 'ISSUED', revision_note: '歷史說明' })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: 'legacy 修正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
  await waitFor(() =>
    expect(api.reviseReport).toHaveBeenCalledWith(
      'p1',
      'r1',
      'legacy 修正',
      undefined,
    ),
  )
})

it(
  [
    'paper return keeps numbering context',
    'and allows date boundary values',
  ].join(' '),
  async () => {
    show({
      ...detail,
      status: 'ISSUED',
      sent_on: null,
      paper_returned_on: '2026-12-20',
      issued_at: '2026-12-20T00:00:00Z',
    } as api.ReportDetail)
    fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
    fireEvent.click(screen.getByLabelText('已送出（補登送出）'))
    const date = screen.getByLabelText('送出日期')
    fireEvent.change(date, { target: { value: '2026-12-20' } })
    expect(date).toHaveAttribute('aria-invalid', 'false')
    fireEvent.change(date, { target: { value: '2026-12-26' } })
    expect(date).toHaveAttribute('aria-invalid', 'false')
    fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
      target: { value: '紙本退回更正' },
    })
    fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
    await waitFor(() =>
      expect(api.reviseReport).toHaveBeenCalledWith(
        'p1',
        'r1',
        '紙本退回更正',
        {
          previous_sent: true,
          previous_sent_on: '2026-12-26',
        },
      ),
    )
  },
)

it.each(['', '2026-12-19', '2026-12-27'])(
  'invalid補登日期 %s blocks revise',
  (dateValue) => {
    show({
      ...detail,
      status: 'ISSUED',
      sent_on: null,
      issued_at: '2026-12-20T00:00:00Z',
    } as api.ReportDetail)
    fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
    fireEvent.click(screen.getByLabelText('已送出（補登送出）'))
    const date = screen.getByLabelText('送出日期')
    fireEvent.change(date, { target: { value: dateValue } })
    fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
      target: { value: '修正' },
    })
    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: '開始更正' })).toBeDisabled()
    expect(api.reviseReport).not.toHaveBeenCalled()
  },
)

it('依核可原型先填修訂說明，空白不能建立新版', () => {
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  const confirm = screen.getByRole('button', { name: '開始更正' })
  expect(confirm).toBeDisabled()
  const field = screen.getByLabelText('要改什麼、為什麼', { exact: true })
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
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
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
    fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
    fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
      target: { value: 'DEMO 保留說明' },
    })
    fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
    if (result === 'unknown') {
      const message = await screen.findByText(/無法確認是否已建立新版/)
      expect(
        within(
          screen.getByRole('group', {
            name: '更正這份報告',
          }),
        ).getByText(/無法確認是否已建立新版/),
      ).toBe(message)
      expect(screen.getByRole('button', { name: '開始更正' })).toBeDisabled()
    } else {
      expect(await screen.findByText(/尚未找到新版草稿/)).toBeVisible()
      expect(screen.getByLabelText('要改什麼、為什麼')).toHaveValue(
        'DEMO 保留說明',
      )
    }
    expect(open).not.toHaveBeenCalled()
  },
)

const draftB = {
  report_id: 'r2',
  revision: 2,
  letter: 'B',
  status: 'DRAFT',
  lifecycle: 'WORKING',
  issued_at: null,
  issued_by_name: null,
  revision_note: 'DEMO 更正',
} satisfies api.ReportVersion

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
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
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
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: 'DEMO 更正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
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
        letter: 'A',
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
  expect(screen.getByRole('button', { name: '更正這份報告' })).toBeVisible()
  expect(screen.queryByText(/進行中，核發前這一版仍是現行版/)).toBeNull()
  expect(screen.queryByRole('button', { name: /看新版/ })).toBeNull()
})

it('無法確認是否建立新版，重新整理後一併重抓歷史並出現看新版', async () => {
  vi.mocked(api.reviseReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
  show({ ...detail, status: 'ISSUED' })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  fireEvent.change(screen.getByLabelText('要改什麼、為什麼'), {
    target: { value: 'DEMO 更正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '開始更正' }))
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
  fireEvent.click(
    await screen.findByRole('button', { name: '看更正中的草稿' }),
  )
  expect(open).toHaveBeenCalledWith('r2')
})

it('重新整理仍連不上時明說還是連不上，按鈕可再按', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await screen.findByText(/無法確認是否已核發/)
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }))
  expect(await screen.findByText(/還是連不上/)).toBeVisible()
  expect(screen.getByRole('button', { name: '重新整理' })).toBeEnabled()
})

it('核發確認框聚焦報告、數量與產生時缺失，不重複樣板與時間', () => {
  show({
    ...detail,
    template_name: '廠內通用表',
    template_is_builtin: true,
    template_version: 1,
    generated_at: '2026-12-30T02:14:00Z',
    review_counts: {
      items: 2,
      points: 2,
      photos: 2,
      nonconforming: 1,
      open_defects: 1,
    },
  })
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  const dialog = screen.getByRole('group', { name: '核發這份報告？' })
  expect(dialog).toHaveTextContent('DEMO-001')
  expect(dialog).toHaveTextContent('2 個檢查項目、2 張照片')
  expect(dialog).toHaveTextContent(
    '產生時：1 個不符合項目，還有 1 筆缺失未改善',
  )
  expect(dialog).not.toHaveTextContent('報告樣板：')
  expect(dialog).not.toHaveTextContent('預覽時間：')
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

it('核發被封存拒絕：對話框內說明且禁止再次確認', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(409, 'project.archived'),
  )
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: '/', element: <ArchiveHost /> }])}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  const note = await screen.findByText(/這次沒有核發/)
  expect(
    within(
      screen.getByRole('group', {
        name: '核發這份報告？',
      }),
    ).getByText(/這次沒有核發/),
  ).toBe(note)
  expect(screen.getByRole('button', { name: '確認核發' })).toBeDisabled()
  expect(api.issueReport).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: '核發報告' })).toBeNull()
})

it('核發衝突重新載入後仍過期，不可再次核發舊快照', async () => {
  vi.mocked(api.issueReport).mockRejectedValueOnce(
    new HttpError(409, 'report.numbering_changed'),
  )
  vi.mocked(api.getReport).mockResolvedValue({
    ...detail,
    snapshot_id: 'stale-snapshot',
    preview_stale: true,
  })
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(
    await screen.findByText('版次或送出次數已更新，請重新產生預覽'),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
  expect(await screen.findByText('預覽已過期，請重新產生預覽。')).toBeVisible()
  expect(screen.getByRole('button', { name: '確認核發' })).toBeDisabled()
  expect(api.issueReport).toHaveBeenCalledTimes(1)
})

/** 模擬重產成功訊號，父層不重掛核發區，保留交易結果守門。 */
function RegeneratedPreviewHost() {
  const [generation, setGeneration] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setGeneration((tick) => tick + 1)}>
        完成重產
      </button>
      <ReportVersionPanel
        detail={{
          ...detail,
          snapshot_id: generation ? 'regenerated-snapshot' : 'reviewed',
        }}
        projectId="p1"
        archived={false}
        generatedTick={generation}
        onChanged={update}
        onOpen={open}
      />
    </>
  )
}

function showRegeneratedPreview() {
  render(
    <RouterProvider
      router={createMemoryRouter([
        { path: '/', element: <RegeneratedPreviewHost /> },
      ])}
    />,
  )
}

it('成功重產清掉前次核發錯誤，必須重新核對新快照', async () => {
  vi.mocked(api.issueReport).mockRejectedValueOnce(
    new HttpError(409, 'report.source_changed'),
  )
  showRegeneratedPreview()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(/內容剛被更新，請重新核對/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '完成重產' }))
  expect(screen.queryByText(/內容剛被更新，請重新核對/)).toBeNull()
  expect(screen.queryByRole('group', { name: '核發這份報告？' })).toBeNull()
  expect(api.issueReport).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  await waitFor(() =>
    expect(api.issueReport).toHaveBeenNthCalledWith(
      2,
      'p1',
      'r1',
      'regenerated-snapshot',
    ),
  )
})

it('重產訊號不得解除未知核發結果的守門', async () => {
  vi.mocked(api.issueReport).mockRejectedValue(new Error('network'))
  vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
  showRegeneratedPreview()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(/無法確認是否已核發/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '完成重產' }))
  expect(screen.getByText(/無法確認是否已核發/)).toBeVisible()
  const modal = screen.getByRole('group', { name: '核發這份報告？' })
  const confirm = within(modal).getByRole('button', { name: '確認核發' })
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(api.issueReport).toHaveBeenCalledTimes(1)
  expect(within(modal).getByRole('button', { name: '重新整理' })).toBeEnabled()
})

it('檔案與表單不占主要操作列，保留原下載入口', () => {
  show(detail, false, {
    actions: <button type="button">重新產生</button>,
    fileActions: (
      <>
        <a href="/preview.pdf">下載預覽 PDF</a>
        <a href="/preview.docx">下載預覽 DOCX</a>
        <button type="button">修改報告表單</button>
      </>
    ),
  })
  const primary = within(screen.getByLabelText('報告主要操作'))
  expect(primary.getByRole('button', { name: '核發報告' })).toBeVisible()
  expect(primary.getByRole('button', { name: '重新產生' })).toBeVisible()
  expect(primary.queryByRole('link')).toBeNull()
  expect(primary.queryByRole('button', { name: '修改報告表單' })).toBeNull()
  const files = within(screen.getByLabelText('報告檔案與表單'))
  expect(files.getByRole('link', { name: '下載預覽 PDF' })).toHaveAttribute(
    'href',
    '/preview.pdf',
  )
  expect(files.getByRole('link', { name: '下載預覽 DOCX' })).toHaveAttribute(
    'href',
    '/preview.docx',
  )
  expect(files.getByRole('button', { name: '修改報告表單' })).toBeVisible()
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
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  expect(screen.getByRole('group', { name: '更正這份報告' })).toBeVisible()
})
it('核發被具名規則拒絕時顯示後端白話說明', async () => {
  const message =
    '請用你本人的帳號操作；需要系統管理員權限請建立具名管理員帳號'
  vi.mocked(api.issueReport).mockRejectedValue(
    new HttpError(403, 'report.builtin_admin_not_allowed', [message]),
  )
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.queryByText('你沒有權限執行這項操作。')).toBeNull()
})
it('出新版依後端獨立權限旗標，明確拒絕時不提供入口', () => {
  show({ ...detail, status: 'ISSUED', can_revise: false })
  expect(screen.queryByRole('button', { name: '更正這份報告' })).toBeNull()
})

it.each([
  ['2026-12-22', null, '改完還是版次 A，記成第 3 次送出。'],
  [
    '2026-12-22',
    '2026-12-24',
    '業主高層已退回紙本，新版會是版次 B，送出次數重新從第 1 次算。',
  ],
  [null, null, '漏登會讓兩份都印成第 1 次送出'],
])('更正說明依送出%s、退回%s區分', (sent_on, paper_returned_on, text) => {
  show({ ...detail, status: 'ISSUED', sent_on, paper_returned_on, send_no: 2 })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  expect(
    screen.getByRole('group', { name: '更正這份報告' }),
  ).toHaveTextContent(text)
  if (sent_on && !paper_returned_on)
    expect(
      screen.getByRole('group', { name: '更正這份報告' }),
    ).toHaveTextContent('已印出的紙本請收回，送出後重印。')
  if (!sent_on)
    expect(
      screen.getByRole('group', { name: '這份版次 A 已經送給業主了嗎？' }),
    ).toBeVisible()
})

it('已送出後開更正，現行版次說明只出現一次', () => {
  show({
    ...detail,
    status: 'ISSUED',
    sent_on: '2026-12-20',
    send_no: 1,
    current_revision_label: 'A',
    can_revise: true,
  })
  fireEvent.click(screen.getByRole('button', { name: '更正這份報告' }))
  const dialog = screen.getByRole('group', { name: '更正這份報告' })
  expect(
    dialog.textContent?.match(/新版核發前，現行仍是版次 A。/g),
  ).toHaveLength(1)
})

it('新版工作版缺少現行版次資料時不猜測工作版字母', () => {
  show({
    ...detail,
    status: 'DRAFT',
    revision: 2,
    current_revision_label: null,
    numbering: { letter: 'B', send_no: 2, provisional: false },
  })
  expect(screen.queryByText(/新版核發前/)).toBeNull()
  expect(screen.queryByText(/現行仍是版次 B/)).toBeNull()
})
it.each(['issue', 'revise'] as const)(
  '%s 依文件產生期限結束等待並重新確認',
  async (kind) => {
    vi.useFakeTimers()
    vi.mocked(
      kind === 'issue' ? api.issueReport : api.reviseReport,
    ).mockImplementation(() => new Promise(() => {}))
    vi.mocked(api.getReport).mockRejectedValue(new Error('offline'))
    show({ ...detail, status: kind === 'issue' ? 'PENDING_ISSUE' : 'ISSUED' })
    fireEvent.click(
      screen.getByRole('button', {
        name: kind === 'issue' ? '核發報告' : '更正這份報告',
      }),
    )
    if (kind === 'revise')
      fireEvent.change(
        screen.getByLabelText('要改什麼、為什麼', { exact: true }),
        { target: { value: '更正位置' } },
      )
    fireEvent.click(
      screen.getByRole('button', {
        name: kind === 'issue' ? '確認核發' : '開始更正',
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync((kind === 'issue' ? 75000 : 30000) - 1)
    })
    expect(api.getReport).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(api.getReport).toHaveBeenCalledOnce()
    expect(
      screen.getByText(
        kind === 'issue'
          ? '無法確認是否已核發，請重新整理。'
          : '無法確認是否已建立新版，請重新整理。',
      ),
    ).toBeVisible()
  },
)

it.each(['DRAFT', 'GENERATING', 'PENDING_ISSUE'])(
  '紙本退回後的%s更正橫幅顯示新版字母而非沿用',
  (status) => {
    show({
      ...detail,
      status,
      revision: 2,
      letter: 'B',
      numbering: { letter: 'B', send_no: 1, provisional: false },
      revision_note: '紙本退回更正',
    })
    expect(screen.getByText(/這是版次 B，這會是第 1 次送出/)).toBeVisible()
    expect(screen.queryByText(/還是版次 B/)).toBeNull()
  },
)
it('核發等待提示告知文件約需一分鐘', () => {
  vi.mocked(api.issueReport).mockImplementation(() => new Promise(() => {}))
  show()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  fireEvent.click(screen.getByRole('button', { name: '確認核發' }))
  expect(screen.getByText(/正在產生文件，約需一分鐘/)).toBeVisible()
})

it('#1305：首次核發確認清楚區分核發與第一次登記送出', async () => {
  show({ ...detail, send_no: 1 } as api.ReportDetail)
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  const dialog = await screen.findByRole('group', {
    name: '核發這份報告？',
  })
  expect(dialog).toHaveTextContent(
    '核發後內容固定；一般更正沿用同一版次，只有業主高層退回紙本重新進件才升版。',
  )
  expect(dialog).toHaveTextContent('第一次登記送出才算第 1 次')
})

it('#1305：更正版核發確認的次數與橫幅一致，優先採用 numbering', () => {
  show({
    ...detail,
    revision: 2,
    send_no: 1,
    numbering: { letter: 'A', send_no: 3, provisional: false },
  })
  expect(screen.getByText(/這會是第 3 次送出/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '核發報告' }))
  const box = screen.getByRole('group', { name: '核發這份報告？' })
  expect(box).toHaveTextContent('這次登記送出才算第 3 次')
  expect(box).not.toHaveTextContent('第一次登記送出才算第 1 次')
})
