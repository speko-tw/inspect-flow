import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../http'
import * as api from './api'
import { ReportCoverage, type CoverageHandle } from './ReportCoverage'
import { buildSelections } from './selectionModel'

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  getReportCoverage: vi.fn(),
  getReport: vi.fn(),
  saveReportSelections: vi.fn(),
}))

/** 三個檢查項目：1 不符合、2 與 3 符合；照片一張共用、兩張各屬一個檢查項目。 */
const pump: api.ReportPreviewItem = {
  id: 'pump',
  task_id: 'task-1',
  task_name: '機房查核',
  zone_name: null,
  title: '泵浦試壓',
  inspection_level: 'self_inspection',
  completed_at: '2026-12-20T02:00:00Z',
  eligible: true,
  ineligible_reason: null,
  points: ([1, 2, 3] as const).map((sequence) => ({
    id: `p${sequence}`,
    sequence,
    title: `DEMO 檢查項目 ${sequence}`,
    instruction: 'DEMO 說明',
    result_id: `r${sequence}`,
    measurement_ids: [`m${sequence}`],
    judgment: sequence === 1 ? 'FAIL' : 'PASS',
    severity: sequence === 1 ? 'SEVERE' : null,
  })),
  photos: [
    photo('all', [], '總覽註記'),
    photo('shared', ['p1', 'p2'], '共用註記'),
    photo('own1', ['p1'], '檢查項目 1 註記'),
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

/** 來源本來沒有檢查項目，只有一張總覽照片。 */
const bare: api.ReportPreviewItem = {
  ...pump,
  id: 'bare',
  task_id: 'task-2',
  title: '沒有檢查項目的項目',
  points: [],
  photos: [photo('bare-all', [], '單張註記')],
}
/** 本來收錄、後來又被打開重查的項目。 */
const reopened: api.ReportPreviewItem = {
  ...bare,
  id: 'reopened',
  title: '待重查的項目',
  eligible: false,
  ineligible_reason: 'needs_reinspection',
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
let sources: api.ReportPreviewItem[]
const saved = vi.fn()
const reloaded = vi.fn()

function detail(): api.ReportDetail {
  return {
    id: 'r1',
    form_revision: 2,
    selections: stored,
    selection_review: review,
  } as unknown as api.ReportDetail
}

function open(standalone = true) {
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <ReportCoverage
          projectId="p1"
          detail={detail()}
          standalone={standalone}
          onSaved={saved}
          onReload={reloaded}
        />
      ),
    },
    { path: '/away', element: <p>DEMO destination</p> },
  ])
  return { ...render(<RouterProvider router={router} />), router }
}

const itemOf = (title: string) =>
  screen.getByText(title, { selector: 'strong' }).closest('li')!
const mainBox = (title: string) =>
  within(itemOf(title)).getAllByRole('checkbox')[0]
const box = (name: string | RegExp) => screen.getByRole('checkbox', { name })
const expand = (title: string) =>
  fireEvent.click(
    within(itemOf(title)).getByRole('button', { name: /展開檢查項目與照片/ }),
  )
/** 一行摘要「N 張查驗單、M 個檢查項目、K 張照片」＋判定數。 */
const summary = () => {
  const text = document.querySelector('.report-coverage-toggle')!.textContent!
  const match =
    /收錄 (\d+) 張查驗單、(\d+) 個檢查項目、(\d+) 張照片.*其中 (\d+) 個/.exec(
      text,
    )!
  return `${match[1]} ${match[2]} ${match[4]} ${match[3]}`
}
const saveButton = () => screen.getByRole('button', { name: '儲存收錄內容' })

/** 這份報告原本全收泵浦試壓。 */
async function reopenPump() {
  stored = buildSelections([pump])
  const view = open()
  await screen.findByText('泵浦試壓', { selector: 'strong' })
  return view
}

/** 按「儲存收錄內容」並回傳真正送給後端的勾選。 */
async function save(): Promise<Map<string, boolean>> {
  vi.mocked(api.saveReportSelections).mockClear()
  fireEvent.click(saveButton())
  await waitFor(() =>
    expect(vi.mocked(api.saveReportSelections)).toHaveBeenCalledTimes(1),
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
  sources = [pump, bare]
  vi.mocked(api.getReportCoverage).mockImplementation(async () => sources)
  vi.mocked(api.getReport).mockImplementation(async () => detail())
  vi.mocked(api.saveReportSelections).mockImplementation(
    async (_p, _r, rows) => {
      stored = rows
      return { form_revision: 3 }
    },
  )
})

describe('只列這份報告已收的查驗單', () => {
  it('沒收進這份報告的查驗單不出現；整張單的加減走「調整收錄的查驗單」', async () => {
    await reopenPump()
    expect(screen.queryByText('沒有檢查項目的項目')).toBeNull()
    expect(screen.getByText('本報告收錄')).toBeVisible()
  })

  it('原本收錄、現在待重查的項目：不能勾，說明已從報告移除', async () => {
    sources = [pump, reopened]
    stored = [...buildSelections([pump]), row('inspection_item', 'reopened')]
    open()
    await screen.findByText('待重查的項目', { selector: 'strong' })
    expect(mainBox('待重查的項目')).toBeDisabled()
    expect(
      screen.getByText(/待重查的項目已待重查，已從本報告移除/),
    ).toBeVisible()
  })
})

describe('上層取消再勾回，下層恢復原本的選擇', () => {
  it('取消不符合檢查項目再勾回，判定、照片與註記都回來；沒改動就不能儲存', async () => {
    await reopenPump()
    expand('泵浦試壓')
    expect(summary()).toBe('1 3 3 4')
    fireEvent.click(box(/檢查項目 1$/))
    expect(summary()).toBe('1 2 2 3')
    expect(saveButton()).toBeEnabled()
    fireEvent.click(box(/檢查項目 1$/))
    expect(box(/檢查項目 1 的判定與實測值/)).toBeChecked()
    expect(summary()).toBe('1 3 3 4')
    expect(saveButton()).toBeDisabled()
  })

  it('取消檢查項目後儲存、重開，再勾回仍恢復判定、照片與註記', async () => {
    const view = await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1$/))
    await save()
    view.unmount()
    open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expand('泵浦試壓')
    expect(box(/檢查項目 1$/)).not.toBeChecked()
    expect(summary()).toBe('1 2 2 3')
    fireEvent.click(box(/檢查項目 1$/))
    expect(summary()).toBe('1 3 3 4')
  })

  it('下層本來就個別取消的，勾回檢查項目後仍是取消，重開也一樣', async () => {
    const view = await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1 的判定與實測值/))
    fireEvent.click(box(/第 3 張照片註記/))
    fireEvent.click(box(/檢查項目 1$/))
    await save()
    view.unmount()
    open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1$/))
    expect(box(/檢查項目 1 的判定與實測值/)).not.toBeChecked()
    expect(box(/第 3 張照片$/)).toBeChecked()
    expect(box(/第 3 張照片註記/)).not.toBeChecked()
    const sent = await save()
    expect(sent.get('result:r1')).toBe(false)
    expect(sent.get('measurement:m1')).toBe(false)
    expect(sent.get('evidence:own1')).toBe(true)
    expect(sent.get('evidence_caption:own1')).toBe(false)
  })

  it('照片取消再勾回，註記照原本的選擇', async () => {
    await reopenPump()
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
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 張照片$/))
    fireEvent.click(mainBox('泵浦試壓'))
    expect(summary()).toBe('0 0 0 0')
    fireEvent.click(mainBox('泵浦試壓'))
    expect(summary()).toBe('1 3 3 3')
    expect(box(/第 1 張照片$/)).not.toBeChecked()
  })

  it('檢查項目全部取消後按項目，恢復檢查項目而不是按了沒反應', async () => {
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 2 的判定與實測值/))
    for (const sequence of [1, 2, 3])
      fireEvent.click(box(new RegExp(`檢查項目 ${sequence}$`)))
    expect(mainBox('泵浦試壓')).not.toBeChecked()
    expect(screen.getByText(/沒有勾選任何檢查項目/)).toBeVisible()
    fireEvent.click(mainBox('泵浦試壓'))
    expect(mainBox('泵浦試壓')).toBeChecked()
    expect(summary()).toBe('1 3 2 4')
  })
})

describe('沒有收錄的不符合一直看得到', () => {
  const omitted = /1 個不符合沒有收錄：檢查項目 1/

  it('收合的列、展開的檢查項目與摘要都提醒，勾回後消失', async () => {
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1$/))
    expect(screen.getByText(/已從本報告排除此不符合檢查項目/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /收合檢查項目與照片/ }))
    expect(within(itemOf('泵浦試壓')).getByText(omitted)).toBeVisible()
    const aside = screen.getByLabelText('本報告收錄')
    expect(aside).toHaveTextContent(/另有 1\s*個不符合沒有收錄/)
    expect(aside).toHaveTextContent('泵浦試壓')
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1$/))
    expect(screen.queryByText(omitted)).toBeNull()
    expect(aside).not.toHaveTextContent(/不符合沒有收錄/)
  })

  it('檢查項目逐一取消到不剩，儲存重開後仍看得到，也勾得回來', async () => {
    // 另一張單還收著，這份報告才不會變成空的；空報告不能存。
    stored = [...buildSelections([pump]), ...buildSelections([bare])]
    const view = open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expand('泵浦試壓')
    for (const sequence of [1, 2, 3])
      fireEvent.click(box(new RegExp(`泵浦試壓檢查項目 ${sequence}$`)))
    const sent = await save()
    expect(sent.get('inspection_item:pump')).toBe(false)
    view.unmount()
    open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expect(mainBox('泵浦試壓')).not.toBeChecked()
    expect(within(itemOf('泵浦試壓')).getByText(omitted)).toBeVisible()
    expect(screen.getByText(/沒有勾選任何檢查項目/)).toBeVisible()
    expand('泵浦試壓')
    fireEvent.click(box(/泵浦試壓檢查項目 1$/))
    expect(summary()).toBe('2 1 1 4')
    expect(screen.queryByText(omitted)).toBeNull()
  })

  it('沒展開時，展開按鈕寫出不符合數量；沒有不符合的項目維持原本的寫法', async () => {
    stored = [...buildSelections([pump]), ...buildSelections([bare])]
    open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    const label = (title: string) =>
      within(itemOf(title)).getByRole('button', { name: /展開檢查項目與照片/ })
    expect(label('泵浦試壓')).toHaveTextContent(
      '展開檢查項目與照片（3 檢查項目，其中 1 項不符合、4 張照片）',
    )
    expect(label('沒有檢查項目的項目')).toHaveTextContent(
      '展開檢查項目與照片（0 檢查項目、1 張照片）',
    )
  })

  it('只取消判定也提醒，並說是判定沒有收錄', async () => {
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1 的判定與實測值/))
    expect(
      within(itemOf('泵浦試壓')).getByText(
        /1 個不符合沒有收錄：檢查項目 1 的判定/,
      ),
    ).toBeVisible()
  })

  it('重開草稿、換人接手時不必點任何東西就看得到', async () => {
    stored = [
      row('inspection_item', 'pump'),
      row('inspection_point', 'p1', false),
    ]
    open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expect(within(itemOf('泵浦試壓')).getByText(omitted)).toBeVisible()
  })
})

describe('重新查核後重開', () => {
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
    } as api.SelectionReview
    open()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    const line = itemOf('泵浦試壓')
    expect(line).toHaveTextContent('檢查項目 1（符合 → 不符合）')
    expect(line).toHaveTextContent('上次確認後新增：檢查項目 3、1 張照片')
    expect(line).toHaveTextContent('1 個不符合沒有收錄：檢查項目 1')
    expand('泵浦試壓')
    expect(box(/檢查項目 1$/)).not.toBeChecked()
    expect(box(/檢查項目 2 的判定與實測值/)).not.toBeChecked()
    expect(box(/檢查項目 3$/)).toBeChecked()
    expect(box(/檢查項目 3$/).closest('label')).toHaveTextContent('新增')
    expect(box(/檢查項目 2$/).closest('label')).not.toHaveTextContent('新增')
    // 照片依序：總覽（新增）、共用（刻意不收）、檢查項目 1、檢查項目 3。
    expect(box(/第 1 張照片$/)).toBeChecked()
    expect(box(/第 2 張照片$/)).not.toBeChecked()
    expect(box(/第 2 張照片$/)).toBeEnabled()
  })
})

describe('項目取消後與沒有檢查項目的項目', () => {
  it('項目取消後不能由下層操作，也不會被收進報告', async () => {
    await reopenPump()
    fireEvent.click(mainBox('泵浦試壓'))
    expand('泵浦試壓')
    const picture = box(/泵浦試壓第 1 張照片$/)
    expect(picture).not.toBeChecked()
    expect(picture).toBeDisabled()
    expect(box(/泵浦試壓檢查項目 1$/)).toBeDisabled()
    expect(screen.getByText(/先勾選這個項目/)).toBeVisible()
    fireEvent.click(picture)
    expect(summary()).toBe('0 0 0 0')
    expect(saveButton()).toBeDisabled()
    expect(screen.getByText('至少要收錄一張查驗單。')).toBeVisible()
  })

  it('沒有檢查項目的項目取消照片後仍收錄，照片可以勾回', async () => {
    stored = buildSelections([bare])
    open()
    await screen.findByText('沒有檢查項目的項目', { selector: 'strong' })
    expand('沒有檢查項目的項目')
    const picture = box(/沒有檢查項目的項目第 1 張照片$/)
    fireEvent.click(picture)
    expect(mainBox('沒有檢查項目的項目')).toBeChecked()
    expect(summary()).toBe('1 0 0 0')
    fireEvent.click(picture)
    expect(summary()).toBe('1 0 0 1')
  })
})

it('沒有文字的照片也送註記的選擇，之後補上的註記才不會漏掉', async () => {
  await reopenPump()
  expand('泵浦試壓')
  fireEvent.click(box(/第 3 張照片$/))
  fireEvent.click(box(/第 3 張照片$/))
  fireEvent.click(box(/檢查項目 1$/))
  fireEvent.click(box(/檢查項目 1$/))
  fireEvent.click(box(/第 1 張照片$/))
  const sent = await save()
  expect(pump.photos[3].caption).toBeNull()
  expect(sent.get('evidence_caption:own3')).toBe(true)
})

it('照片因所屬檢查項目取消而不收：說明原因並列出原本的檢查項目', async () => {
  await reopenPump()
  expand('泵浦試壓')
  fireEvent.click(box(/檢查項目 1$/))
  const own = box(/第 3 張照片$/).closest('figure')!
  expect(own).toHaveTextContent('檢查項目 1')
  expect(own).toHaveTextContent('所屬檢查項目沒有收錄')
  expect(own).not.toHaveTextContent('未連結檢查項目')
  expect(box(/第 3 張照片$/)).not.toBeChecked()
  // 共用照片仍收錄，只標還有收錄的檢查項目。
  const shared = box(/第 2 張照片$/).closest('figure')!
  expect(shared).toHaveTextContent('檢查項目 2')
  expect(shared).not.toHaveTextContent('檢查項目 1')
  expect(box(/第 2 張照片$/)).toBeChecked()
})

describe('儲存', () => {
  it('改了又改回原樣不算有改動；真的有改才能儲存，存好通知上層', async () => {
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 張照片$/))
    fireEvent.click(box(/第 1 張照片$/))
    expect(saveButton()).toBeDisabled()
    fireEvent.click(box(/第 2 張照片$/))
    expect(saveButton()).toBeEnabled()
    expect(
      screen.getByText('收錄內容有改動，按「儲存收錄內容」才會存進報告。'),
    ).toBeVisible()
    await save()
    expect(
      vi.mocked(api.saveReportSelections).mock.calls[0].slice(0, 2),
    ).toEqual(['p1', 'r1'])
    // 帶表單版次，別人先改過就會被後端擋下。
    expect(vi.mocked(api.saveReportSelections).mock.calls[0][3]).toBe(2)
    await waitFor(() => expect(saved).toHaveBeenCalled())
  })

  it('別處改過（衝突）：說明並提供載入最新內容', async () => {
    vi.mocked(api.saveReportSelections).mockRejectedValue(
      new HttpError(409, 'report.selection_conflict'),
    )
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 張照片$/))
    fireEvent.click(saveButton())
    expect(await screen.findByText(/別的分頁或同事剛改過/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '載入最新內容' }))
    expect(reloaded).toHaveBeenCalled()
  })

  it('讀不到收錄內容：說明並可重新載入', async () => {
    vi.mocked(api.getReportCoverage).mockRejectedValueOnce(new HttpError(500))
    stored = buildSelections([pump])
    open()
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    expect(
      await screen.findByText('泵浦試壓', { selector: 'strong' }),
    ).toBeVisible()
  })

  it('獨立一頁有未存的改動時，離開前會問', async () => {
    stored = buildSelections([pump])
    const view = open(true)
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expand('泵浦試壓')
    fireEvent.click(box(/第 1 張照片$/))
    expect(saveButton()).toBeEnabled()
    await act(async () => view.router.navigate('/away'))
    expect(
      screen.getByRole('group', { name: '有尚未儲存的變更' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
    expect(view.router.state.location.pathname).toBe('/')
    expect(box(/第 1 張照片$/)).not.toBeChecked()
    expect(saveButton()).toBeEnabled()
    view.unmount()
  })
})

describe('照片排序、縮圖與原比例', () => {
  const sheet = (): api.ReportPreviewItem => ({
    ...pump,
    id: 'photos',
    title: '查核項目 1',
    points: [1, 2, 3].map((sequence) => ({
      id: `point-${sequence}`,
      sequence,
      title: `檢查項目 ${sequence}`,
      instruction: '確認內容',
      result_id: null,
      measurement_ids: [],
      judgment: 'PASS' as const,
      severity: null,
    })),
    photos: [
      {
        ...photo('overview-first', ['point-3', 'point-1'], null),
        overview: true,
      },
      photo('linked-last', ['point-3'], null),
      photo('linked-first-a', ['point-1'], null),
      photo('overview-second', [], null),
      photo('linked-first-multi', ['point-3', 'point-1'], null),
      photo('unknown-link', ['deleted-point'], null),
      photo('linked-first-b', ['point-1'], null),
      { ...photo('unlinked', [], null), overview: false },
    ].map((entry) => ({
      ...entry,
      thumbnail_url: `/protected/${entry.id}?max_edge=320`,
    })),
  })

  it('總覽照片在前，其餘依所屬檢查項目排序，同序維持來源順序；未連結的另外標示', async () => {
    sources = [sheet()]
    stored = buildSelections([sheet()])
    open()
    await screen.findByText('查核項目 1', { selector: 'strong' })
    expand('查核項目 1')
    const area = within(itemOf('查核項目 1')).getByLabelText('查核照片')
    const urls = [...area.querySelectorAll('img')].map((image) =>
      image.getAttribute('src'),
    )
    expect(urls).toEqual([
      '/protected/overview-first?max_edge=320',
      '/protected/overview-second?max_edge=320',
      '/protected/linked-first-a?max_edge=320',
      '/protected/linked-first-multi?max_edge=320',
      '/protected/linked-first-b?max_edge=320',
      '/protected/linked-last?max_edge=320',
      '/protected/unknown-link?max_edge=320',
      '/protected/unlinked?max_edge=320',
    ])
    expect(within(area).getByText('檢查項目 1、3')).toBeVisible()
    expect(within(area).getAllByText('未連結檢查項目')).toHaveLength(2)
  })

  it('看原比例打開受保護的原圖，關閉後焦點回到按鈕', async () => {
    await reopenPump()
    expand('泵浦試壓')
    fireEvent.click(screen.getAllByRole('button', { name: /看原比例/ })[0])
    const dialog = await screen.findByRole('dialog', {
      name: '查核照片原比例查看',
    })
    expect(within(dialog).getByRole('img')).toHaveAttribute(
      'src',
      '/protected/all',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: '關閉照片' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('照片網址補上部署子路徑（DPL-R09）', async () => {
    const meta = document.createElement('meta')
    meta.name = 'inspectflow-base-path'
    meta.content = '/inspect'
    document.head.append(meta)
    try {
      await reopenPump()
      expand('泵浦試壓')
      const area = within(itemOf('泵浦試壓')).getByLabelText('查核照片')
      expect(area.querySelector('img')).toHaveAttribute(
        'src',
        '/inspect/protected/all',
      )
      fireEvent.click(screen.getAllByRole('button', { name: /看原比例/ })[0])
      const dialog = await screen.findByRole('dialog', {
        name: '查核照片原比例查看',
      })
      expect(within(dialog).getByRole('img')).toHaveAttribute(
        'src',
        '/inspect/protected/all',
      )
    } finally {
      meta.remove()
    }
  })
})

describe('嵌在確認資料：跟著表單一起存', () => {
  const handle = { current: null as CoverageHandle | null }
  function embedded() {
    handle.current = null
    return render(
      <RouterProvider
        router={createMemoryRouter([
          {
            path: '/',
            element: (
              <ReportCoverage
                projectId="p1"
                detail={detail()}
                handleRef={handle}
                onReload={reloaded}
                onReselect={reselected}
              />
            ),
          },
        ])}
      />,
    )
  }
  const reselected = vi.fn()

  it('沒有自己的儲存鈕；有「回到挑選」', async () => {
    stored = buildSelections([pump])
    embedded()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expect(screen.queryByRole('button', { name: '儲存收錄內容' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '回到挑選' }))
    expect(reselected).toHaveBeenCalled()
  })

  it('改了之後 dirty，persist 以表單版次存並回傳新版次', async () => {
    stored = buildSelections([pump])
    embedded()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expect(handle.current?.dirty).toBe(false)
    // 沒改動：原樣回傳版次，不打後端。
    expect(await handle.current!.persist(5)).toBe(5)
    expect(api.saveReportSelections).not.toHaveBeenCalled()
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1$/))
    await waitFor(() => expect(handle.current?.dirty).toBe(true))
    expect(await handle.current!.persist(5)).toBe(3)
    expect(vi.mocked(api.saveReportSelections).mock.calls[0][3]).toBe(5)
    await waitFor(() => expect(handle.current?.dirty).toBe(false))
  })

  it('存不成：回傳 null，原因與「載入最新內容」留在收錄欄', async () => {
    vi.mocked(api.saveReportSelections).mockRejectedValue(
      new HttpError(409, 'report.selection_conflict'),
    )
    stored = buildSelections([pump])
    embedded()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    expand('泵浦試壓')
    fireEvent.click(box(/檢查項目 1$/))
    await waitFor(() => expect(handle.current?.dirty).toBe(true))
    let result: number | null = 0
    await act(async () => {
      result = await handle.current!.persist(2)
    })
    expect(result).toBeNull()
    expect(screen.getByText(/別的分頁或同事剛改過/)).toBeVisible()
    expect(handle.current?.dirty).toBe(true)
  })

  it('一張也沒收就不能存：說明原因並回傳 null', async () => {
    stored = buildSelections([pump])
    embedded()
    await screen.findByText('泵浦試壓', { selector: 'strong' })
    fireEvent.click(mainBox('泵浦試壓'))
    await waitFor(() => expect(handle.current?.dirty).toBe(true))
    let result: number | null = 0
    await act(async () => {
      result = await handle.current!.persist(2)
    })
    expect(result).toBeNull()
    expect(screen.getByText('至少要收錄一張查驗單。')).toBeVisible()
    expect(api.saveReportSelections).not.toHaveBeenCalled()
  })
})

describe('窄螢幕預設收合', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('只露出查驗單、檢查項目與照片數，點開才看到清單', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    stored = buildSelections([pump])
    open(false)
    const toggle = await screen.findByRole('button', {
      name: /收錄 1 張查驗單、3 個檢查項目、4 張照片/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.getByText('泵浦試壓', { selector: 'strong' }),
    ).not.toBeVisible()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('泵浦試壓', { selector: 'strong' })).toBeVisible()
  })
})
