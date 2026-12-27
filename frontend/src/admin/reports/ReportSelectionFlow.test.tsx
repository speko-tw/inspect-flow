import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from './api'
import ReportWorkspace from './ReportWorkspace'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  listReports: vi.fn(),
  reportHistory: vi.fn(),
  getReport: vi.fn(),
  createReportDraft: vi.fn(),
  saveReportSelections: vi.fn(),
  getReportPreviewSources: vi.fn(),
}))

/** 三個項次：1 不符合、2 與 3 符合；照片一張共用、兩張各屬一個項次。 */
const pump: api.ReportPreviewItem = {
  id: 'pump',
  task_id: 'task-1',
  task_name: '機房查核',
  plan_id: 'plan-1',
  plan_name: '第一期計畫',
  zone_id: null,
  zone_name: null,
  project_item_id: 'work-1',
  title: '泵浦試壓',
  inspection_level: 'self_inspection',
  completed_at: '2026-12-20T02:00:00Z',
  eligible: true,
  ineligible_reason: null,
  points: ([1, 2, 3] as const).map((sequence) => ({
    id: `p${sequence}`,
    sequence,
    title: `DEMO 項次 ${sequence}`,
    instruction: 'DEMO 說明',
    result_id: `r${sequence}`,
    measurement_ids: [`m${sequence}`],
    judgment: sequence === 1 ? 'FAIL' : 'PASS',
    severity: sequence === 1 ? 'SEVERE' : null,
  })),
  photos: [
    photo('all', [], '總覽註記'),
    photo('shared', ['p1', 'p2'], '共用註記'),
    photo('own1', ['p1'], '項次 1 註記'),
    photo('own3', ['p3'], null),
  ],
}

function photo(id: string, point_ids: string[], caption: string | null) {
  return {
    id,
    overview: point_ids.length === 0,
    point_ids,
    caption,
    thumbnail_url: `/protected/${id}`,
    image_url: `/protected/${id}`,
  }
}

/** 來源本來沒有項次，只有一張總覽照片。 */
const bare: api.ReportPreviewItem = {
  ...pump,
  id: 'bare',
  title: '沒有項次的項目',
  points: [],
  photos: [photo('bare-all', [], '單張註記')],
}
/** 另一種檢查層級。 */
const spot: api.ReportPreviewItem = {
  ...pump,
  id: 'spot',
  title: '抽查項目',
  inspection_level: 'spot_check',
  points: [{ ...pump.points[1], id: 's1', result_id: 'sr1' }],
  photos: [photo('spot-1', ['s1'], null)],
}

type Row = api.ReportSelectionEntry
const row = (
  selection_type: Row['selection_type'],
  source_record_id: string,
  selected = true,
): Row => ({ selection_type, source_record_id, selected })

/** 前後端共用：存什麼，重開時就讀到什麼。 */
let stored: Row[]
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

const itemOf = (title: string) =>
  screen.getByText(title, { selector: 'strong' }).closest('li')!
const mainBox = (title: string) =>
  within(itemOf(title)).getAllByRole('checkbox')[0]
const box = (name: string | RegExp) => screen.getByRole('checkbox', { name })
const expand = (title: string) =>
  fireEvent.click(
    within(itemOf(title)).getByRole('button', { name: /展開項次與照片/ }),
  )
const summary = () =>
  screen
    .getByLabelText('目前選取摘要')
    .querySelector('dl')!
    .textContent.replace(/[^\d]+/g, ' ')
    .trim()

/** 開新報告的挑選頁。 */
async function start() {
  const view = open('mode=select')
  await screen.findByText('泵浦試壓', { selector: 'strong' })
  return view
}

/** 重開已存報告的挑選頁。 */
async function reopen() {
  const view = open('report=r1&mode=select')
  await screen.findByText('泵浦試壓', { selector: 'strong' })
  return view
}

/** 按「下一步」並回傳真正送給後端的勾選。 */
async function save(): Promise<Map<string, boolean>> {
  vi.mocked(api.createReportDraft).mockClear()
  vi.mocked(api.saveReportSelections).mockClear()
  fireEvent.click(screen.getByRole('button', { name: /下一步/ }))
  await waitFor(() =>
    expect(
      vi.mocked(api.createReportDraft).mock.calls.length +
        vi.mocked(api.saveReportSelections).mock.calls.length,
    ).toBe(1),
  )
  return new Map(
    stored.map((entry) => [
      `${entry.selection_type}:${entry.source_record_id}`,
      entry.selected,
    ]),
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
  vi.mocked(api.getReportPreviewSources).mockResolvedValue({
    items: [pump, bare, spot],
  })
  vi.mocked(api.createReportDraft).mockImplementation(async (_p, rows) => {
    stored = rows
    return detail()
  })
  vi.mocked(api.saveReportSelections).mockImplementation(
    async (_p, _r, rows) => {
      stored = rows
      return { form_revision: 3 }
    },
  )
})

describe('上層取消再勾回，下層恢復原本的選擇', () => {
  it('取消不符合項次再勾回，判定、照片與註記都回來', async () => {
    await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    expect(summary()).toBe('1 3 3 4')
    fireEvent.click(box(/第 1 項次$/))
    expect(summary()).toBe('1 2 2 3')
    fireEvent.click(box(/第 1 項次$/))
    expect(box(/第 1 項次的判定與實測值/)).toBeChecked()
    expect(summary()).toBe('1 3 3 4')
    const sent = await save()
    expect([...sent.values()].every(Boolean)).toBe(true)
    expect(sent.get('result:r1')).toBe(true)
    expect(sent.get('evidence_caption:own1')).toBe(true)
  })

  it('取消項次後存檔重開，再勾回仍恢復判定、照片與註記', async () => {
    const view = await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 項次$/))
    await save()
    view.unmount()
    await reopen()
    expand('泵浦試壓')
    expect(box(/第 1 項次$/)).not.toBeChecked()
    expect(summary()).toBe('1 2 2 3')
    fireEvent.click(box(/第 1 項次$/))
    expect(summary()).toBe('1 3 3 4')
    const sent = await save()
    expect([...sent.values()].every(Boolean)).toBe(true)
  })

  it('下層本來就個別取消的，勾回項次後仍是取消，重開也一樣', async () => {
    const view = await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 項次的判定與實測值/))
    fireEvent.click(box(/第 3 張照片註記/))
    fireEvent.click(box(/第 1 項次$/))
    await save()
    view.unmount()
    await reopen()
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 項次$/))
    expect(box(/第 1 項次的判定與實測值/)).not.toBeChecked()
    expect(box(/第 3 張照片$/)).toBeChecked()
    expect(box(/第 3 張照片註記/)).not.toBeChecked()
    const sent = await save()
    expect(sent.get('result:r1')).toBe(false)
    expect(sent.get('measurement:m1')).toBe(false)
    expect(sent.get('evidence:own1')).toBe(true)
    expect(sent.get('evidence_caption:own1')).toBe(false)
  })

  it('照片取消再勾回，註記照原本的選擇', async () => {
    await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    const picture = box(/第 1 張照片$/)
    const caption = box(/第 1 張照片註記/)
    fireEvent.click(picture)
    expect(caption).not.toBeChecked()
    expect(caption).toBeDisabled()
    fireEvent.click(picture)
    expect(caption).toBeChecked()
  })

  it('項目取消再勾回，個別取消的照片仍是取消', async () => {
    await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 張照片$/))
    fireEvent.click(mainBox('泵浦試壓'))
    expect(summary()).toBe('0 0 0 0')
    fireEvent.click(mainBox('泵浦試壓'))
    expect(summary()).toBe('1 3 3 3')
    expect(box(/第 1 張照片$/)).not.toBeChecked()
  })

  it('項次全部取消後按項目，恢復項次而不是按了沒反應', async () => {
    await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    fireEvent.click(box(/第 2 項次的判定與實測值/))
    for (const sequence of [1, 2, 3])
      fireEvent.click(box(new RegExp(`第 ${sequence} 項次$`)))
    expect(mainBox('泵浦試壓')).not.toBeChecked()
    expect(screen.getByText(/沒有勾選任何項次/)).toBeVisible()
    fireEvent.click(mainBox('泵浦試壓'))
    expect(mainBox('泵浦試壓')).toBeChecked()
    expect(summary()).toBe('1 3 2 4')
  })
})

describe('沒有收錄的不符合一直看得到', () => {
  const omitted = /1 個不符合沒有收錄：項次 1/

  it('收合的列、展開的項次與摘要都提醒，勾回後消失', async () => {
    await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 項次$/))
    expect(screen.getByText(/已從本報告排除此不符合項次/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /收合項次與照片/ }))
    expect(within(itemOf('泵浦試壓')).getByText(omitted)).toBeVisible()
    const aside = screen.getByLabelText('目前選取摘要')
    expect(aside).toHaveTextContent(/另有 1\s*個不符合沒有收錄/)
    expect(aside).toHaveTextContent('泵浦試壓')
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 項次$/))
    expect(screen.queryByText(omitted)).toBeNull()
    expect(aside).not.toHaveTextContent('不符合')
  })

  it('項次逐一取消到不剩，存檔重開後仍看得到，也勾得回來', async () => {
    const view = await start()
    fireEvent.click(mainBox('沒有項次的項目'))
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    for (const sequence of [1, 2, 3])
      fireEvent.click(box(new RegExp(`泵浦試壓第 ${sequence} 項次$`)))
    const sent = await save()
    expect(sent.get('inspection_item:pump')).toBe(false)
    view.unmount()
    await reopen()
    expect(mainBox('泵浦試壓')).not.toBeChecked()
    expect(within(itemOf('泵浦試壓')).getByText(omitted)).toBeVisible()
    expect(screen.getByText(/沒有勾選任何項次/)).toBeVisible()
    expand('泵浦試壓')
    fireEvent.click(box(/泵浦試壓第 1 項次$/))
    expect(summary()).toBe('2 1 1 4')
    expect(screen.queryByText(omitted)).toBeNull()
  })

  it('沒勾選也沒展開時，展開按鈕寫出不符合數量', async () => {
    await start()
    const label = (title: string) =>
      within(itemOf(title)).getByRole('button', { name: /展開項次與照片/ })
    expect(mainBox('泵浦試壓')).not.toBeChecked()
    expect(label('泵浦試壓')).toHaveTextContent(
      '展開項次與照片（3 項次，其中 1 項不符合、4 張照片）',
    )
    // 沒有不符合的項目維持原本的寫法。
    expect(label('抽查項目')).toHaveTextContent(
      '展開項次與照片（1 項次、1 張照片）',
    )
  })

  it('只取消判定也提醒，並說是判定沒有收錄', async () => {
    await start()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 項次的判定與實測值/))
    expect(
      within(itemOf('泵浦試壓')).getByText(
        /1 個不符合沒有收錄：項次 1 的判定/,
      ),
    ).toBeVisible()
  })

  it('重開草稿、換人接手時不必點任何東西就看得到', async () => {
    stored = [
      row('inspection_item', 'pump'),
      row('inspection_point', 'p1', false),
    ]
    await reopen()
    expect(within(itemOf('泵浦試壓')).getByText(omitted)).toBeVisible()
  })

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
    const cover = await screen.findByLabelText('本報告涵蓋')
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

describe('重新查核後重開挑選', () => {
  it('刻意取消的保持取消，新增與改判的內容標示出來', async () => {
    stored = [
      row('inspection_item', 'pump'),
      row('inspection_point', 'p1', false),
      row('inspection_point', 'p2'),
      row('result', 'r2', false),
      row('measurement', 'm2', false),
    ]
    review = {
      not_collected: [
        { selection_type: 'evidence', source_record_id: 'shared' },
      ],
      new_sources: [
        { selection_type: 'inspection_point', source_record_id: 'p3' },
        { selection_type: 'result', source_record_id: 'r3' },
        { selection_type: 'measurement', source_record_id: 'm3' },
        { selection_type: 'evidence', source_record_id: 'all' },
      ],
      judgment_changes: [{ point_id: 'p1', before: 'PASS', after: 'FAIL' }],
    }
    await reopen()
    const line = itemOf('泵浦試壓')
    expect(line).toHaveTextContent('項次 1（符合 → 不符合）')
    expect(line).toHaveTextContent('上次確認後新增：項次 3、1 張照片')
    expect(line).toHaveTextContent('1 個不符合沒有收錄：項次 1')
    expand('泵浦試壓')
    expect(box(/第 1 項次$/)).not.toBeChecked()
    expect(box(/第 2 項次的判定與實測值/)).not.toBeChecked()
    expect(box(/第 3 項次$/)).toBeChecked()
    expect(box(/第 3 項次$/).closest('label')).toHaveTextContent('新增')
    expect(box(/第 2 項次$/).closest('label')).not.toHaveTextContent('新增')
    // 照片依序：總覽（新增）、共用（刻意不收）、項次 1、項次 3。
    expect(box(/第 1 張照片$/)).toBeChecked()
    expect(box(/第 2 張照片$/)).not.toBeChecked()
    expect(box(/第 2 張照片$/)).toBeEnabled()
  })
})

describe('沒勾的項目與沒有項次的項目', () => {
  it('未勾選的項目不能由下層操作，也不會被選進報告', async () => {
    await start()
    expand('泵浦試壓')
    const picture = box(/泵浦試壓第 1 張照片$/)
    expect(picture).not.toBeChecked()
    expect(picture).toBeDisabled()
    expect(box(/泵浦試壓第 1 項次$/)).toBeDisabled()
    expect(screen.getByText(/先勾選這個項目/)).toBeVisible()
    fireEvent.click(picture)
    expect(summary()).toBe('0 0 0 0')
    expect(screen.getByRole('button', { name: /下一步/ })).toBeDisabled()
  })

  it('勾回項次讓項目重新收錄時，也要擋下不同檢查層級', async () => {
    await start()
    fireEvent.click(mainBox('抽查項目'))
    expand('抽查項目')
    fireEvent.click(box(/抽查項目第 2 項次$/))
    expect(summary()).toBe('0 0 0 0')
    fireEvent.click(mainBox('泵浦試壓'))
    expect(summary()).toBe('1 3 3 4')
    fireEvent.click(box(/抽查項目第 2 項次$/))
    expect(
      screen.getByText('不同檢查層級不可混合，請另建報告。'),
    ).toBeVisible()
    expect(summary()).toBe('1 3 3 4')
    expect(box(/抽查項目第 2 項次$/)).not.toBeChecked()
  })

  it('沒有項次的項目取消照片後仍收錄，照片可以勾回', async () => {
    await start()
    fireEvent.click(mainBox('沒有項次的項目'))
    expand('沒有項次的項目')
    const picture = box(/沒有項次的項目第 1 張照片$/)
    fireEvent.click(picture)
    expect(mainBox('沒有項次的項目')).toBeChecked()
    expect(summary()).toBe('1 0 0 0')
    fireEvent.click(picture)
    expect(summary()).toBe('1 0 0 1')
    const sent = await save()
    expect([...sent]).toEqual([
      ['inspection_item:bare', true],
      ['evidence:bare-all', true],
      ['evidence_caption:bare-all', true],
    ])
  })
})

it('沒有文字的照片也送註記的選擇，之後補上的註記才不會漏掉', async () => {
  await start()
  fireEvent.click(mainBox('泵浦試壓'))
  const sent = await save()
  expect(pump.photos[3].caption).toBeNull()
  expect(sent.get('evidence_caption:own3')).toBe(true)
})

it('照片因所屬項次取消而不收：說明原因並列出原本的項次', async () => {
  await start()
  fireEvent.click(mainBox('泵浦試壓'))
  expand('泵浦試壓')
  fireEvent.click(box(/第 1 項次$/))
  const own = box(/第 3 張照片$/).closest('figure')!
  expect(own).toHaveTextContent('項次 1')
  expect(own).toHaveTextContent('所屬項次沒有收錄')
  expect(own).not.toHaveTextContent('未連結項次')
  expect(box(/第 3 張照片$/)).not.toBeChecked()
  // 共用照片仍收錄，只標還有收錄的項次。
  const shared = box(/第 2 張照片$/).closest('figure')!
  expect(shared).toHaveTextContent('項次 2')
  expect(shared).not.toHaveTextContent('項次 1')
  expect(box(/第 2 張照片$/)).toBeChecked()
})

it('重開草稿沒有改動就返回，不問要不要捨棄', async () => {
  stored = [
    row('inspection_item', 'pump'),
    ...pump.points.flatMap((point) => [
      row('inspection_point', point.id),
      row('result', point.result_id!),
      row('measurement', point.measurement_ids[0]),
    ]),
    row('evidence', 'all', false),
    row('evidence', 'shared'),
    row('evidence_caption', 'shared', false),
    row('evidence', 'own1'),
    row('evidence_caption', 'own1'),
    row('evidence', 'own3'),
    row('evidence_caption', 'own3'),
  ]
  await reopen()
  fireEvent.click(screen.getByRole('button', { name: '返回報告' }))
  expect(await screen.findByText('填寫報告資料')).toBeVisible()
  expect(screen.queryByText('有尚未儲存的變更')).toBeNull()
})

it('改了又改回原樣不算有改動，真的有改才問', async () => {
  stored = [row('inspection_item', 'pump')]
  await reopen()
  expand('泵浦試壓')
  fireEvent.click(box(/第 1 張照片$/))
  fireEvent.click(box(/第 1 張照片$/))
  fireEvent.click(box(/第 2 張照片$/))
  fireEvent.click(screen.getByRole('button', { name: '返回報告' }))
  expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
})

it('較早的查詢等報告資料時已作廢，不得蓋掉較新的清單', async () => {
  stored = [row('inspection_item', 'pump')]
  let finishOld!: (value: api.ReportDetail) => void
  const view = open('report=r1')
  await screen.findByRole('heading', { name: 'DEMO 報告' })
  view.unmount()
  // 第 1 次是頁面本身，第 2 次是挑選清單的舊查詢：讓它晚回來。
  vi.mocked(api.getReport)
    .mockImplementationOnce(async () => detail())
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve
        }),
    )
  vi.mocked(api.getReportPreviewSources)
    .mockResolvedValueOnce({ items: [pump] })
    .mockResolvedValueOnce({ items: [bare] })
  open('report=r1&mode=select')
  await waitFor(() => expect(finishOld).toBeDefined())
  fireEvent.change(await screen.findByLabelText('完成日期（起）'), {
    target: { value: '2026-12-01' },
  })
  fireEvent.click(screen.getByRole('button', { name: '套用篩選' }))
  await screen.findByText('沒有項次的項目', { selector: 'strong' })
  finishOld(detail())
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(screen.queryByText('泵浦試壓', { selector: 'strong' })).toBeNull()
  expect(
    screen.getByText('沒有項次的項目', { selector: 'strong' }),
  ).toBeVisible()
})
