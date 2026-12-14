import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ReportPreviewPage from './ReportPreviewPage'
import { getReportPreviewSources, type ReportPreviewItem } from './api'

vi.mock('./api', () => ({ getReportPreviewSources: vi.fn() }))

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
      judgment: 'PASS',
      severity: null,
    },
  ],
  photos: [
    {
      id: 'photo-shared',
      overview: false,
      point_ids: [`point-${id}`],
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

function page(projectId = 'project-1') {
  return (
    <MemoryRouter
      key={projectId}
      initialEntries={[`/projects/${projectId}/reports`]}
    >
      <Routes>
        <Route
          path="/projects/:projectId/reports"
          element={<ReportPreviewPage />}
        />
      </Routes>
    </MemoryRouter>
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
  beforeEach(() => {
    vi.mocked(getReportPreviewSources).mockReset()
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
    const firstPoint = within(itemRow('1')).getByText('鋼筋位置', {
      selector: 'strong',
    }).parentElement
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
    expect(screen.getByRole('button', { name: '產生報告' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '產生報告' })).toHaveAttribute(
      'aria-describedby',
      'report-generate-help',
    )
    expect(screen.getByText('下一版開放產生 DOCX／PDF')).toBeInTheDocument()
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

  it('rejects a reversed date range without dropping the current selection', async () => {
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(within(itemRow('1')).getByRole('checkbox'))
    fireEvent.change(screen.getByLabelText('完成日期（起）'), {
      target: { value: '2026-12-01' },
    })
    fireEvent.change(screen.getByLabelText('完成日期（迄）'), {
      target: { value: '2026-11-30' },
    })
    fireEvent.click(screen.getByRole('button', { name: '套用篩選' }))
    expect(
      within(document.querySelector('form')!).getByText(
        '完成日期起日不可晚於迄日。',
      ),
    ).toBeVisible()
    expect(document.activeElement).toHaveAttribute('role', 'alert')
    expect(selectedItemCount()).toHaveTextContent('1')
  })

  it('shows linked point labels and opens the protected original photo', async () => {
    render(page())
    fireEvent.click(screen.getByRole('button', { name: '新增報告' }))
    await screen.findByText('查核項目 1', { selector: 'strong' })
    fireEvent.click(
      within(itemRow('1')).getByRole('button', { name: /展開項次與照片/ }),
    )
    expect(screen.getByText('項次 1')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /開啟原比例/ }))
    const dialog = await screen.findByRole('dialog', {
      name: '查核照片原比例檢視',
    })
    expect(within(dialog).getByRole('img')).toHaveAttribute(
      'src',
      '/protected/photo',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: '關閉照片' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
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
