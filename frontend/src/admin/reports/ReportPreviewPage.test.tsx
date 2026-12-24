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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError, SERVER_ERROR_MESSAGE } from '../../http'
import { ReportSourcePicker as ReportPreviewPage } from './ReportPreviewPage'
import {
  getReport,
  getReportPreviewSources,
  type ReportPreviewItem,
} from './api'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getReport: vi.fn(),
  getReportPreviewSources: vi.fn(),
}))

const source = (
  id: string,
  level = 'self_inspection',
  eligible = true,
): ReportPreviewItem => ({
  id,
  task_id: 'task-1',
  task_name: '地下室查核',
  plan_id: 'plan-1',
  plan_name: '第一期計畫',
  zone_id: 'zone-1',
  zone_name: '地下室',
  project_item_id: id === '4' ? 'work-1' : `work-${id}`,
  title: id === '4' ? '同一工項的另一查核項目' : `查核項目 ${id}`,
  inspection_level: level,
  completed_at: '2026-11-30T12:30:00Z',
  eligible,
  ineligible_reason: eligible ? null : 'needs_reinspection',
  points: [
    {
      id: `point-${id}`,
      sequence: Number(id),
      title: '鋼筋位置',
      instruction: '確認間距',
      result_id: `result-${id}`,
      measurement_ids: [`measurement-${id}`],
      judgment: 'PASS',
      severity: null,
    },
  ],
  photos: [
    {
      id: 'photo-shared',
      overview: false,
      point_ids: [`point-${id}`],
      caption: id === '1' ? '照片一註記' : null,
      thumbnail_url: '/protected/photo?max_edge=320',
      image_url: '/protected/photo',
    },
  ],
})

const initialItems = [
  source('1'),
  source('2', 'spot_check'),
  source('3', 'self_inspection', false),
  source('4'),
]

const proceed = vi.fn()
const onContinue = vi.fn()

/** 模擬報告列表：按「新增報告」才掛上挑選步驟，返回時卸載。 */
function Harness({ canGenerate }: { canGenerate: boolean }) {
  const [open, setOpen] = useState(false)
  return open ? (
    <ReportPreviewPage
      canGenerate={canGenerate}
      onContinue={onContinue}
      onReturn={() => setOpen(false)}
    />
  ) : (
    <>
      <p>還沒有報告。先勾選要放進報告的查核項目。</p>
      <button type="button" onClick={() => setOpen(true)}>
        新增報告
      </button>
    </>
  )
}

function page(projectId = 'project-1', canGenerate = false) {
  return (
    <RouterProvider
      key={projectId}
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/reports',
            element: <Harness canGenerate={canGenerate} />,
          },
        ],
        { initialEntries: [`/projects/${projectId}/reports`] },
      )}
    />
  )
}

function selectedItemCount() {
  return screen.getByText('查核項目', { selector: 'dt' }).nextElementSibling
}

function itemRow(id: string) {
  const title = id === '4' ? '同一工項的另一查核項目' : `查核項目 ${id}`
  return screen.getByText(title, { selector: 'strong' }).closest('li')!
}

describe('ReportPreviewPage', () => {
  afterEach(() => {
    document.head.querySelector('meta[name="inspectflow-base-path"]')?.remove()
  })

  beforeEach(() => {
    onContinue.mockReset()
    onContinue.mockResolvedValue(proceed)
    vi.mocked(getReportPreviewSources).mockReset()
    vi.mocked(getReport).mockReset()
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: initialItems,
    })
  })

  it('opens the selection flow and enforces item and inspection-level rules', async () => {
    render(page())
    expect(
      screen.getByText('還沒有報告。先勾選要放進報告的查核項目。'),
    ).toBeVisible()
    expect(getReportPreviewSources).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(within(itemRow('1')).getByRole('checkbox'))
    fireEvent.click(within(itemRow('4')).getByRole('checkbox'))
    expect(selectedItemCount()).toHaveTextContent('2')
    fireEvent.click(
      within(itemRow('1')).getByRole('button', { name: /展開項次與照片/ }),
    )
    fireEvent.click(
      within(itemRow('4')).getByRole('button', { name: /展開項次與照片/ }),
    )
    const firstPoint = within(itemRow('1'))
      .getByText('鋼筋位置', {
        selector: 'strong',
      })
      .closest('li')
    expect(firstPoint).toHaveAttribute('value', '1')
    expect(firstPoint).not.toHaveTextContent(/^1\. /)
    expect(within(itemRow('1')).getByText('✓ 符合')).toBeVisible()
    expect(within(itemRow('4')).getByText('✓ 符合')).toBeVisible()
    expect(
      within(screen.getByLabelText('目前選取摘要')).getAllByText('1', {
        selector: 'dd',
      }),
    ).toHaveLength(1)
    fireEvent.click(within(itemRow('2')).getByRole('checkbox'))
    expect(
      screen.getByText('不同檢查層級不可混合，請另建報告。'),
    ).toBeVisible()
    expect(within(itemRow('3')).getByRole('checkbox')).toBeDisabled()
    expect(
      screen.getByText('此項目待重查，完成複查後即可選取。'),
    ).toBeVisible()
    // 沒有產製權限：維持停用，並說明原因（不是「下一版」）。
    expect(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    ).toHaveAttribute('aria-describedby', 'report-generate-help')
    expect(
      screen.getByText(
        '你在這個專案沒有產生報告的權限，需要的話請洽專案管理人。',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/下一版開放產生/)).not.toBeInTheDocument()
  })

  it('shows eligible items first and preserves order within each group', async () => {
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: [
        source('3', 'self_inspection', false),
        source('1'),
        source('5', 'spot_check', false),
        source('2'),
      ],
    })
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    expect(
      screen
        .getAllByText(/查核項目 [1-5]/, { selector: 'strong' })
        .map((title) => title.textContent),
    ).toEqual(['查核項目 1', '查核項目 2', '查核項目 3', '查核項目 5'])
  })

  it('空日期維持不限，清除後不附帶日期篩選', async () => {
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    const from = screen.getByLabelText('完成日期（起）')
    const to = screen.getByLabelText('完成日期（迄）')
    expect(from).toHaveValue('')
    expect(to).toHaveValue('')
    expect(from).toHaveAccessibleDescription(/留空表示不限日期/)
    expect(to).toHaveAccessibleDescription(/留空表示不限日期/)
    expect(screen.getAllByText('不限')).toHaveLength(2)
    fireEvent.change(from, { target: { value: '2026-11-30' } })
    expect(screen.getAllByText('不限')).toHaveLength(1)
    fireEvent.change(from, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '套用篩選' }))
    await waitFor(() => {
      expect(getReportPreviewSources).toHaveBeenLastCalledWith(
        'project-1',
        {},
        expect.any(AbortSignal),
      )
    })
  })

  it('sends every applied filter and keeps selection until filters are applied', async () => {
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(within(itemRow('1')).getByRole('checkbox'))
    fireEvent.change(screen.getByLabelText('分區'), {
      target: { value: 'zone-1' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: /工項/ }), {
      target: { value: 'work-1' },
    })
    fireEvent.change(screen.getByLabelText('完成日期（起）'), {
      target: { value: '2026-11-30' },
    })
    fireEvent.change(screen.getByLabelText('完成日期（迄）'), {
      target: { value: '2026-11-30' },
    })
    fireEvent.change(screen.getByLabelText('查核計畫'), {
      target: { value: 'plan-1' },
    })
    expect(selectedItemCount()).toHaveTextContent('1')
    fireEvent.click(screen.getByRole('button', { name: '套用篩選' }))
    await waitFor(() => {
      expect(getReportPreviewSources).toHaveBeenLastCalledWith(
        'project-1',
        {
          zone_id: 'zone-1',
          work_item_id: 'work-1',
          completed_from: '2026-11-30',
          completed_to: '2026-11-30',
          plan_id: 'plan-1',
        },
        expect.any(AbortSignal),
      )
    })
    await waitFor(() => expect(selectedItemCount()).toHaveTextContent('0'))
  })

  it('reveals selection notices after each applied filter', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    const scroll = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    try {
      render(page())
      fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
      for (const zoneId of ['zone-1', '']) {
        await screen.findByText('查核項目 1', { selector: 'strong' })
        fireEvent.click(within(itemRow('1')).getByRole('checkbox'))
        fireEvent.change(screen.getByLabelText('分區'), {
          target: { value: zoneId },
        })
        const apply = screen.getByRole('button', { name: '套用篩選' })
        apply.focus()
        scroll.mockClear()
        fireEvent.click(apply)
        const notice = screen.getByText('已清除已勾選項目。')
        expect(notice).toHaveAttribute('role', 'status')
        await waitFor(() => expect(scroll.mock.contexts).toContain(notice))
        expect(apply).toHaveFocus()
        expect(selectedItemCount()).toHaveTextContent('0')
      }
      expect(getReportPreviewSources).toHaveBeenCalledTimes(3)
    } finally {
      if (descriptor) {
        Object.defineProperty(
          HTMLElement.prototype,
          'scrollIntoView',
          descriptor,
        )
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      }
    }
  })

  it('rejects a reversed date range without dropping the current selection', async () => {
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    render(page())
    try {
      fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
      await screen.findByText('查核項目 1', { selector: 'strong' })
      fireEvent.click(within(itemRow('1')).getByRole('checkbox'))
      fireEvent.change(screen.getByLabelText('完成日期（起）'), {
        target: { value: '2026-12-01' },
      })
      fireEvent.change(screen.getByLabelText('完成日期（迄）'), {
        target: { value: '2026-11-30' },
      })
      focus.mockClear()
      fireEvent.click(screen.getByRole('button', { name: '套用篩選' }))
      expect(
        within(document.querySelector('form')!).getByText(
          '完成日期起日不可晚於迄日。',
        ),
      ).toBeVisible()
      expect(document.activeElement).toHaveAttribute('role', 'alert')
      expect(selectedItemCount()).toHaveTextContent('1')
      expect(scrollIntoView).toHaveBeenCalled()
      const scrollCall = scrollIntoView.mock.invocationCallOrder[0]
      const focusCall = focus.mock.invocationCallOrder.at(-1)
      expect(focusCall).toBeDefined()
      expect(scrollCall).toBeLessThan(focusCall!)
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    } finally {
      focus.mockRestore()
      if (previousScrollIntoView) {
        Object.defineProperty(
          HTMLElement.prototype,
          'scrollIntoView',
          previousScrollIntoView,
        )
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      }
    }
  })

  it('clears a source error after retry and shows the empty result', async () => {
    vi.mocked(getReportPreviewSources)
      .mockRejectedValueOnce(new HttpError(400))
      .mockResolvedValueOnce({ items: [] })
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    const list = await screen.findByRole('region', {
      name: '查核項目清單',
    })
    expect(within(list).getByText('無法載入查核項目。')).toBeVisible()
    fireEvent.click(within(list).getByRole('button', { name: '重新載入' }))
    await waitFor(() =>
      expect(getReportPreviewSources).toHaveBeenCalledTimes(2),
    )
    expect(
      await screen.findByText('目前篩選條件沒有可顯示的查核項目。'),
    ).toBeVisible()
    expect(screen.queryByText('無法載入查核項目。')).toBeNull()
    expect(screen.queryByRole('button', { name: '重新載入' })).toBeNull()
  })

  it('clears the source error while retrying and restores loaded items', async () => {
    let resolveRetry!: (value: { items: ReportPreviewItem[] }) => void
    vi.mocked(getReportPreviewSources)
      .mockRejectedValueOnce(new HttpError(400))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = resolve
          }),
      )
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    const list = await screen.findByRole('region', {
      name: '查核項目清單',
    })
    await within(list).findByText('無法載入查核項目。')
    fireEvent.click(within(list).getByRole('button', { name: '重新載入' }))
    await waitFor(() =>
      expect(getReportPreviewSources).toHaveBeenCalledTimes(2),
    )
    expect(within(list).queryByText('無法載入查核項目。')).toBeNull()
    expect(within(list).getByText('載入查核項目…')).toBeVisible()
    resolveRetry({ items: initialItems })
    await screen.findByText('查核項目 1', { selector: 'strong' })
    expect(within(list).queryByRole('alert')).toBeNull()
    expect(within(list).queryByRole('button', { name: '重新載入' })).toBeNull()
  })

  it('keeps a date validation error when the background source request succeeds', async () => {
    let resolveSources!: (value: { items: ReportPreviewItem[] }) => void
    vi.mocked(getReportPreviewSources).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSources = resolve
        }),
    )
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    fireEvent.change(screen.getByLabelText('完成日期（起）'), {
      target: { value: '2026-12-01' },
    })
    fireEvent.change(screen.getByLabelText('完成日期（迄）'), {
      target: { value: '2026-11-30' },
    })
    fireEvent.click(screen.getByRole('button', { name: '套用篩選' }))
    expect(screen.getByText('完成日期起日不可晚於迄日。')).toBeVisible()
    resolveSources({ items: initialItems })
    await screen.findByText('查核項目 1', { selector: 'strong' })
    expect(screen.getByText('完成日期起日不可晚於迄日。')).toBeVisible()
  })

  it('does not move focus or scroll when a background source request fails', async () => {
    let rejectBackground!: (reason: unknown) => void
    vi.mocked(getReportPreviewSources).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectBackground = reject
        }),
    )
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    render(page())
    try {
      fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
      await waitFor(() =>
        expect(getReportPreviewSources).toHaveBeenCalledTimes(1),
      )
      const zone = screen.getByLabelText('分區')
      zone.focus()
      focus.mockClear()
      await act(async () => {
        rejectBackground(new HttpError(400))
        await Promise.resolve()
      })
      const list = await screen.findByRole('region', {
        name: '查核項目清單',
      })
      expect(within(list).getByText('無法載入查核項目。')).toBeVisible()
      expect(document.activeElement).toBe(zone)
      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(focus).not.toHaveBeenCalled()
    } finally {
      focus.mockRestore()
      if (previousScrollIntoView) {
        Object.defineProperty(
          HTMLElement.prototype,
          'scrollIntoView',
          previousScrollIntoView,
        )
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      }
    }
  })

  it('reveals and focuses an error after an active source retry fails', async () => {
    let rejectRetry!: (reason: unknown) => void
    vi.mocked(getReportPreviewSources)
      .mockRejectedValueOnce(new HttpError(400))
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectRetry = reject
          }),
      )
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    render(page())
    try {
      fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
      const list = await screen.findByRole('region', {
        name: '查核項目清單',
      })
      await within(list).findByText('無法載入查核項目。')
      fireEvent.click(within(list).getByRole('button', { name: '重新載入' }))
      await waitFor(() =>
        expect(getReportPreviewSources).toHaveBeenCalledTimes(2),
      )
      focus.mockClear()
      await act(async () => {
        rejectRetry(new HttpError(500))
        await Promise.resolve()
      })
      const retryError = within(list).getByRole('alert')
      expect(retryError).toHaveTextContent(SERVER_ERROR_MESSAGE)
      expect(document.activeElement).toBe(retryError)
      expect(scrollIntoView).toHaveBeenCalled()
      const scrollCall = scrollIntoView.mock.invocationCallOrder[0]
      const focusCall = focus.mock.invocationCallOrder.at(-1)
      expect(focusCall).toBeDefined()
      expect(scrollCall).toBeLessThan(focusCall!)
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    } finally {
      focus.mockRestore()
      if (previousScrollIntoView) {
        Object.defineProperty(
          HTMLElement.prototype,
          'scrollIntoView',
          previousScrollIntoView,
        )
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      }
    }
  })

  it('sorts overview and linked photos by sequence with stable unlinked order', async () => {
    const item = source('1')
    item.points = [1, 2, 3].map((sequence) => ({
      id: `point-${sequence}`,
      sequence,
      title: `項次 ${sequence}`,
      instruction: '確認內容',
      result_id: null,
      measurement_ids: [],
      judgment: 'PASS',
      severity: null,
    }))
    const photo = (id: string, point_ids: string[], overview = false) => ({
      id,
      overview,
      point_ids,
      caption: null,
      thumbnail_url: `/protected/${id}?max_edge=320`,
      image_url: `/protected/${id}`,
    })
    item.photos = [
      photo('overview-first', ['point-3', 'point-1'], true),
      photo('linked-last', ['point-3']),
      photo('linked-first-a', ['point-1']),
      photo('overview-second', [], true),
      photo('linked-first-multi', ['point-3', 'point-1']),
      photo('unknown-link', ['deleted-point']),
      photo('linked-first-b', ['point-1']),
      photo('unlinked', []),
    ]
    vi.mocked(getReportPreviewSources).mockResolvedValue({ items: [item] })
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    const row = await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(
      within(row.closest('li')!).getByRole('button', {
        name: /展開項次與照片/,
      }),
    )
    const photoArea = within(row.closest('li')!).getByLabelText('查核照片')
    const urls = [...photoArea.querySelectorAll('img')].map((image) =>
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
    expect(within(photoArea).getByText('項次 1、3')).toBeVisible()
    expect(within(photoArea).getAllByText('未連結項次')).toHaveLength(2)
  })

  it('shows linked point labels and opens the protected original photo', async () => {
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(
      within(itemRow('1')).getByRole('button', { name: /展開項次與照片/ }),
    )
    expect(screen.getByText('項次 1')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /看原比例/ }))
    const dialog = await screen.findByRole('dialog', {
      name: '查核照片原比例查看',
    })
    expect(within(dialog).getByRole('img')).toHaveAttribute(
      'src',
      '/protected/photo',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: '關閉照片' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('prefixes photo URLs with the deploy base path (DPL-R09)', async () => {
    const meta = document.createElement('meta')
    meta.name = 'inspectflow-base-path'
    meta.content = '/inspect'
    document.head.append(meta)
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(
      within(itemRow('1')).getByRole('button', { name: /展開項次與照片/ }),
    )
    const photoArea = within(itemRow('1')).getByLabelText('查核照片')
    expect(photoArea.querySelector('img')).toHaveAttribute(
      'src',
      '/inspect/protected/photo?max_edge=320',
    )
    fireEvent.click(screen.getByRole('button', { name: /看原比例/ }))
    const dialog = await screen.findByRole('dialog', {
      name: '查核照片原比例查看',
    })
    expect(within(dialog).getByRole('img')).toHaveAttribute(
      'src',
      '/inspect/protected/photo',
    )
  })

  it('discards an earlier project response when a newer project finishes first', async () => {
    let resolveFirst!: (value: { items: typeof initialItems }) => void
    vi.mocked(getReportPreviewSources).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
    )
    const view = render(page('project-1'))
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await waitFor(() =>
      expect(getReportPreviewSources).toHaveBeenCalledWith(
        'project-1',
        {},
        expect.any(AbortSignal),
      ),
    )
    view.rerender(page('project-2'))
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    resolveFirst({ items: [source('9')] })
    await waitFor(() =>
      expect(
        screen.queryByText('查核項目 9', { selector: 'strong' }),
      ).toBeNull(),
    )
    expect(getReportPreviewSources).toHaveBeenLastCalledWith(
      'project-2',
      {},
      expect.any(AbortSignal),
    )
  })
})

it('resumes the stored photo-caption exclusions when returning to selection', async () => {
  const next = vi.fn().mockResolvedValue(undefined)
  vi.mocked(getReportPreviewSources).mockResolvedValue({
    items: [source('1')],
  })
  render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: '/projects/:projectId/reports',
            element: (
              <ReportPreviewPage
                canGenerate
                initialSelections={['1']}
                initialExcludedCaptionIds={['photo-shared']}
                onContinue={next}
                onReturn={() => {}}
              />
            ),
          },
        ],
        { initialEntries: ['/projects/project-1/reports'] },
      )}
    />,
  )
  fireEvent.click(
    await screen.findByRole('button', { name: /展開項次與照片/ }),
  )
  expect(
    screen.getByRole('checkbox', { name: /收錄.*照片註記/ }),
  ).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: '下一步：填寫報告資料' }))
  await waitFor(() => expect(next).toHaveBeenCalled())
  expect(next.mock.calls[0][1]).toEqual(new Set(['photo-shared']))
})

describe('ReportSourcePicker report resume', () => {
  function resume(ids: string[]) {
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: initialItems,
    })
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={ids}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/project-1/reports'] },
        )}
      />,
    )
  }

  beforeEach(() => {
    onContinue.mockReset()
    onContinue.mockResolvedValue(undefined)
  })

  it('does not check an item that became reinspection and says it was removed', async () => {
    resume(['1', '3'])
    await screen.findByText('查核項目 1', { selector: 'strong' })
    expect(within(itemRow('1')).getAllByRole('checkbox')[0]).toBeChecked()
    expect(within(itemRow('3')).getByRole('checkbox')).not.toBeChecked()
    expect(selectedItemCount()).toHaveTextContent('1')
    expect(
      screen.getByText(/查核項目 3已待重查，已從本報告移除/),
    ).toBeVisible()
  })

  it('marks partial point choices mixed and updates the live summary', async () => {
    const item = source('1')
    item.points.push({
      ...item.points[0],
      id: 'point-1b',
      sequence: 2,
      result_id: 'result-1b',
      measurement_ids: [],
    })
    item.photos[0].point_ids.push('point-1b')
    vi.mocked(getReportPreviewSources).mockResolvedValue({ items: [item] })
    const picker = render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/project-1/reports'] },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /展開項次與照片/ }),
    )
    fireEvent.click(screen.getByRole('checkbox', { name: /第 2 項次$/ }))
    const parent = within(itemRow('1')).getAllByRole('checkbox')[0]
    expect(parent).toHaveAttribute('aria-checked', 'mixed')
    expect(parent).toBeChecked()
    expect(
      within(screen.getByLabelText('目前選取摘要')).getByText('項次', {
        selector: 'dt',
      }).nextElementSibling,
    ).toHaveTextContent('1')
    fireEvent.click(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    )
    await waitFor(() => expect(onContinue).toHaveBeenCalled())
    expect(onContinue.mock.calls[0][0][0].selected_content).toMatchObject({
      'inspection_point:point-1b': false,
    })
    picker.unmount()
  })

  it('allows an originally point-free source item to continue', async () => {
    const item = { ...source('9'), points: [], photos: [] }
    vi.mocked(getReportPreviewSources).mockResolvedValue({ items: [item] })
    render(page('project-1', true))
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 9', { selector: 'strong' })

    const itemCheckbox = within(itemRow('9')).getByRole('checkbox')
    fireEvent.click(itemCheckbox)
    expect(itemCheckbox).toBeChecked()
    expect(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    ).toBeEnabled()
    expect(
      screen.queryByText('這個項目沒有勾選任何項次，因此不會放進報告。'),
    ).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    )
    await waitFor(() => expect(onContinue).toHaveBeenCalled())
    expect(onContinue.mock.calls[0][0]).toEqual([
      expect.objectContaining({ id: '9', points: [] }),
    ])
  })

  it('blocks only after every source point is individually excluded', async () => {
    const item = source('1')
    item.points.push({
      ...item.points[0],
      id: 'point-1b',
      sequence: 2,
      result_id: 'result-1b',
      measurement_ids: ['measurement-1b'],
    })
    vi.mocked(getReportPreviewSources).mockResolvedValue({ items: [item] })
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/project-1/reports'] },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /展開項次與照片/ }),
    )

    fireEvent.click(screen.getByRole('checkbox', { name: /第 1 項次$/ }))
    expect(within(itemRow('1')).getAllByRole('checkbox')[0]).toBeChecked()
    expect(
      screen.queryByText('這個項目沒有勾選任何項次，因此不會放進報告。'),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: /第 2 項次$/ }))
    expect(within(itemRow('1')).getAllByRole('checkbox')[0]).not.toBeChecked()
    expect(
      screen.getByText('這個項目沒有勾選任何項次，因此不會放進報告。'),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    ).toBeDisabled()
  })

  it('shows a local note when a nonconforming point is excluded', async () => {
    const item = source('1')
    item.points[0].judgment = 'FAIL'
    vi.mocked(getReportPreviewSources).mockResolvedValue({ items: [item] })
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/project-1/reports'] },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /展開項次與照片/ }),
    )
    fireEvent.click(screen.getByRole('checkbox', { name: /第 1 項次$/ }))
    expect(
      screen.getByText(
        '已從本報告排除此不符合項次；查核判定仍保留在原紀錄中。',
      ),
    ).toBeVisible()
    expect(
      screen.getByText('這個項目沒有勾選任何項次，因此不會放進報告。'),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: '下一步：填寫報告資料' }),
    ).toBeDisabled()
  })

  it('restores fine-grained choices from the report URL without Workspace props', async () => {
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: [source('1')],
    })
    vi.mocked(getReport).mockResolvedValue({
      selections: [
        {
          selection_type: 'inspection_item',
          source_record_id: '1',
          selected: true,
        },
        {
          selection_type: 'inspection_point',
          source_record_id: 'point-1',
          selected: false,
        },
        {
          selection_type: 'result',
          source_record_id: 'result-1',
          selected: false,
        },
        {
          selection_type: 'measurement',
          source_record_id: 'measurement-1',
          selected: false,
        },
        {
          selection_type: 'evidence',
          source_record_id: 'photo-shared',
          selected: false,
        },
        {
          selection_type: 'evidence_caption',
          source_record_id: 'photo-shared',
          selected: false,
        },
      ],
    } as never)
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          {
            initialEntries: [
              '/projects/project-1/reports?report=report-1&mode=select',
            ],
          },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /展開項次與照片/ }),
    )
    expect(
      screen.getByRole('checkbox', { name: /收錄.*第 1 項次$/ }),
    ).not.toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: /收錄.*第 1 張照片$/ }),
    ).not.toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: '收錄查核項目 1第 1 張照片註記' }),
    ).not.toBeChecked()
    expect(getReport).toHaveBeenCalledWith('project-1', 'report-1')
  })

  it('resets photo and caption exclusions when an item is selected again', async () => {
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: [source('1')],
    })
    vi.mocked(getReport).mockResolvedValue({
      selections: [
        {
          selection_type: 'inspection_item',
          source_record_id: '1',
          selected: true,
        },
        {
          selection_type: 'inspection_point',
          source_record_id: 'point-1',
          selected: true,
        },
        {
          selection_type: 'result',
          source_record_id: 'result-1',
          selected: true,
        },
        {
          selection_type: 'measurement',
          source_record_id: 'measurement-1',
          selected: true,
        },
        {
          selection_type: 'evidence',
          source_record_id: 'photo-shared',
          selected: false,
        },
        {
          selection_type: 'evidence_caption',
          source_record_id: 'photo-shared',
          selected: false,
        },
      ],
    } as never)
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          {
            initialEntries: [
              '/projects/project-1/reports?report=report-1&mode=select',
            ],
          },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /展開項次與照片/ }),
    )
    const photo = screen.getByRole('checkbox', {
      name: '收錄查核項目 1第 1 張照片',
    })
    const caption = screen.getByRole('checkbox', {
      name: '收錄查核項目 1第 1 張照片註記',
    })
    expect(photo).not.toBeChecked()
    expect(caption).not.toBeChecked()
    const parent = document.querySelector<HTMLInputElement>(
      '.report-preview-item-main input',
    )!
    fireEvent.click(parent)
    fireEvent.click(parent)
    expect(photo).toBeChecked()
    expect(caption).toBeChecked()
  })

  it('resets excluded captions when select all is applied again', async () => {
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: [source('1')],
    })
    vi.mocked(getReport).mockResolvedValue({
      selections: [
        {
          selection_type: 'inspection_item',
          source_record_id: '1',
          selected: true,
        },
        {
          selection_type: 'inspection_point',
          source_record_id: 'point-1',
          selected: true,
        },
        {
          selection_type: 'result',
          source_record_id: 'result-1',
          selected: true,
        },
        {
          selection_type: 'measurement',
          source_record_id: 'measurement-1',
          selected: true,
        },
        {
          selection_type: 'evidence',
          source_record_id: 'photo-shared',
          selected: false,
        },
        {
          selection_type: 'evidence_caption',
          source_record_id: 'photo-shared',
          selected: false,
        },
      ],
    } as never)
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          {
            initialEntries: [
              '/projects/project-1/reports?report=report-1&mode=select',
            ],
          },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('checkbox', { name: '全選目前結果' }),
    )
    fireEvent.click(screen.getByRole('checkbox', { name: '全選目前結果' }))
    fireEvent.click(screen.getByRole('button', { name: /展開項次與照片/ }))
    expect(
      screen.getByRole('checkbox', { name: '收錄查核項目 1第 1 張照片註記' }),
    ).toBeChecked()
  })

  it('does not count a photo detached from every selected point', async () => {
    const first = source('1')
    const twoPoints = {
      ...first,
      points: [
        ...first.points,
        {
          id: 'point-2',
          sequence: 2,
          title: '另一項次',
          instruction: '確認',
          result_id: null,
          measurement_ids: [],
          judgment: 'PASS' as const,
          severity: null,
        },
      ],
      photos: [{ ...first.photos[0], point_ids: ['point-2'] }],
    }
    vi.mocked(getReportPreviewSources).mockResolvedValue({
      items: [twoPoints],
    })
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: '/projects/:projectId/reports',
              element: (
                <ReportPreviewPage
                  canGenerate
                  initialSelections={['1']}
                  onContinue={onContinue}
                  onReturn={() => {}}
                />
              ),
            },
          ],
          { initialEntries: ['/projects/project-1/reports'] },
        )}
      />,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /展開項次與照片/ }),
    )
    fireEvent.click(screen.getByRole('checkbox', { name: /第 2 項次$/ }))
    expect(screen.getByText(/已選 2 \/ 5 項次內容/)).toBeVisible()
  })

  it('offers only the next step and no longer talks about generating here', async () => {
    resume(['1'])
    await screen.findByText('查核項目 1', { selector: 'strong' })
    expect(
      screen.getByText('下一步會先存好挑選範圍，再讓你填寫報告資料。'),
    ).toBeVisible()
    expect(screen.queryByText(/DOCX 與 PDF 會一起產出/)).toBeNull()
  })
})
