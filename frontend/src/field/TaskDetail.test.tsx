import { fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import TaskDetail from './TaskDetail'
import { COVERAGE, photo } from './evidence/testFixtures'
import { currentUserFixture } from '../testing/contractFixtures'
import { CurrentUserProvider } from '../auth/useCurrentUser'
import { STATUS_BADGES } from '../ui/statusBadge'

const field = {
  id: 'field-1',
  name: '長度',
  field_type: 'number',
  unit: 'mm',
}
const basePoint = {
  sequence: 1,
  title: '鋼筋間距',
  instruction: '現場實測',
  text_standard: null,
  numeric_standard: {
    value: null,
    condition: 'range',
    unit: 'mm',
    tolerance: null,
    range_form: 'interval',
    lower_bound: '3',
    upper_bound: '4',
    measurement_field_id: 'field-1',
  },
  measurement_fields: [field],
  evidence_requirements: [
    {
      evidence_type: 'photo',
      required: true,
      min_count: 2,
      max_count: null,
    },
  ],
}
const detail = {
  id: 'task-1',
  name: '外牆查核任務',
  project_id: 'project-1',
  project_name: '示範工程甲',
  status: 'PENDING',
  dispatched_at: '2026-10-05T08:00:00Z',
  location: { zone_name: '一樓', location_text: '東側' },
  suggested_assignee: { name_zh: '示範查核員', is_me: true },
  started_by: null,
  cancellation_reason: null,
  items: [
    {
      title: '外牆鋼筋查核',
      instruction: '依圖面查核',
      inspection_points: [basePoint],
    },
    {
      title: '混凝土查核',
      instruction: '核對澆置紀錄',
      inspection_points: [
        {
          ...basePoint,
          sequence: 2,
          title: '保護層厚度',
          numeric_standard: {
            ...basePoint.numeric_standard,
            value: '5',
            tolerance: '0.5',
            range_form: 'tolerance',
            lower_bound: null,
            upper_bound: null,
          },
        },
      ],
    },
  ],
}

function renderDetail() {
  return render(
    <CurrentUserProvider
      value={{
        user: currentUserFixture({ has_field_access: true }),
        clear: vi.fn(),
      }}
    >
      <RouterProvider
        router={createMemoryRouter(
          [
            { path: '/tasks/:id', element: <TaskDetail taskId="task-1" /> },
            { path: '/tasks/', element: <p>任務清單</p> },
            { path: '/login', element: <p>登入頁</p> },
          ],
          {
            initialEntries: ['/tasks/task-1?scope=all'],
          },
        )}
      />
    </CurrentUserProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('現場任務詳情', () => {
  it('呈現快照順序、位置、指派、照片與兩種量測標準', async () => {
    const fetcher = vi.fn(async () => Response.json(detail))
    vi.stubGlobal('fetch', fetcher)
    renderDetail()
    const action = await screen.findByRole('region', { name: '任務操作' })
    expect(
      within(action).getByRole('heading', { name: '任務操作' }),
    ).toHaveClass('visually-hidden')
    expect(
      within(action).getByText('開始前請先看下方查核需求。'),
    ).toBeVisible()
    const requirements = screen.getByRole('heading', { name: '查核需求' })
    expect(action.compareDocumentPosition(requirements) & 4).toBe(4)
    expect(
      within(action).queryByText('填寫結果將在後續版本提供。'),
    ).not.toBeInTheDocument()
    expect(await screen.findByText('依圖面查核')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', {
        name: '外牆查核任務',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('示範工程甲')).toBeInTheDocument()
    expect(screen.getByText('分區：一樓')).toBeInTheDocument()
    expect(screen.getByText('補充地點：東側')).toBeInTheDocument()
    expect(screen.getByText('示範查核員')).toBeInTheDocument()
    expect(screen.getByText(/派送時間/).parentElement).toHaveTextContent(
      /2026/,
    )
    const articles = document.querySelectorAll('.field-detail-item')
    expect(articles).toHaveLength(2)
    expect(
      within(articles[0] as HTMLElement).getByText('外牆鋼筋查核'),
    ).toBeInTheDocument()
    expect(
      within(articles[1] as HTMLElement).getByText('混凝土查核'),
    ).toBeInTheDocument()
    expect(screen.getAllByText('長度（mm）')).toHaveLength(2)
    expect(screen.getByText('3～4 mm')).toBeInTheDocument()
    expect(screen.getByText('5 ± 0.5 mm')).toBeInTheDocument()
    expect(screen.getAllByText('至少 2 張')).toHaveLength(2)
    expect(screen.getByRole('button', { name: '開始查核' })).toBeEnabled()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('未開始只說明何時能拍照；進行中顯示照片區與拍照入口', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/evidence')) {
        return Response.json({
          all_points_satisfied: false,
          items: [
            {
              item_id: 'item-a',
              title: '外牆鋼筋查核',
              overview_count: 0,
              points: [
                {
                  id: 'point-1',
                  sequence: 1,
                  title: '鋼筋間距',
                  min_count: 2,
                  photo_count: 1,
                  missing_count: 0,
                  satisfied: false,
                },
              ],
            },
          ],
        })
      }
      if (url.includes('/photos')) {
        return Response.json({ items: [], next_cursor: null })
      }
      return Response.json({ ...detail, status: 'IN_PROGRESS' })
    })
    vi.stubGlobal('fetch', fetcher)
    renderDetail()
    const section = await screen.findByRole('region', { name: '照片佐證' })
    expect(
      await within(section).findByRole('group', { name: '1. 鋼筋間距' }),
    ).toHaveTextContent('已有 1／需要 2 張')
    expect(
      within(section).getByRole('button', { name: '拍照，1. 鋼筋間距' }),
    ).toBeEnabled()
    expect(
      within(section).getByRole('button', { name: '從相簿選，1. 鋼筋間距' }),
    ).toBeEnabled()
  })

  it('封存計畫的進行中任務保留照片讀取，停用所有寫入入口', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/evidence')) return Response.json(COVERAGE)
      if (url.includes('/photos')) {
        return Response.json({ items: [photo()], next_cursor: null })
      }
      return Response.json({
        ...detail,
        status: 'IN_PROGRESS',
        plan_archived: true,
      })
    })
    vi.stubGlobal('fetch', fetcher)
    renderDetail()
    const section = await screen.findByRole('region', { name: '照片佐證' })
    expect(await within(section).findByText('接頭近照')).toBeVisible()
    expect(
      within(section).getByRole('group', { name: '1. 鋼筋間距' }),
    ).toHaveTextContent('已有 0／需要 1 張')
    expect(
      within(section).queryByRole('button', {
        name: /^拍照|^從相簿選|^拍總覽/,
      }),
    ).toBeNull()
    expect(within(section).getByText(/計畫已.*封存.*只能查看/)).toBeVisible()
    expect(within(section).getByLabelText('使用相機拍照')).toBeDisabled()
    expect(within(section).getByLabelText('從相簿選照片')).toBeDisabled()
  })

  it('未開始的任務不讀照片 API，只說明開始後才能拍照', async () => {
    const fetcher = vi.fn(async () => Response.json(detail))
    vi.stubGlobal('fetch', fetcher)
    renderDetail()
    expect(
      await screen.findByText('開始查核後，才能依項次拍照上傳。'),
    ).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('無分區與進行中任務只顯示可用資訊', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...detail,
          status: 'IN_PROGRESS',
          location: { zone_name: null, location_text: '西側' },
          suggested_assignee: null,
          started_by: { name_zh: '示範查核員乙', is_me: false },
        }),
      ),
    )
    renderDetail()
    const location = await screen.findByText('補充地點：西側')
    expect(location).toBeInTheDocument()
    expect(screen.queryByText(/分區：/)).not.toBeInTheDocument()
    expect(screen.getByText('未指定')).toBeInTheDocument()
    expect(screen.getByText('查核進行中')).toBeInTheDocument()
    expect(screen.getByText('實際開始者：示範查核員乙')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /開始查核/ }),
    ).not.toBeInTheDocument()
  })

  it('沒有補充地點時不顯示未指定地點列', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...detail,
          location: { zone_name: null, location_text: null },
          suggested_assignee: null,
        }),
      ),
    )
    renderDetail()

    expect(await screen.findByText('依圖面查核')).toBeInTheDocument()
    expect(screen.queryByText('查核地點')).not.toBeInTheDocument()
    expect(screen.queryByText(/補充地點：/)).not.toBeInTheDocument()
    expect(screen.queryByText('地點：未指定')).not.toBeInTheDocument()
  })

  it.each([
    ['COMPLETED', '已完成', '查核已完成，可查看需求。'],
    ['CANCELLED', '已取消', '任務已取消，可查看需求。'],
  ])('終止狀態 %s 仍能唯讀查看需求', async (status, label, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ...detail, status })),
    )
    renderDetail()
    await screen.findByText('依圖面查核')
    if (status === 'COMPLETED') {
      expect(screen.queryByText(message)).toBeNull()
      expect(screen.queryByRole('region', { name: '任務操作' })).toBeNull()
    } else expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.getByText(label)).toBeInTheDocument()
    if (status === 'COMPLETED') {
      expect(screen.getByText(label)).toHaveClass('badge', 'badge-success')
    }
    expect(screen.getByText('3～4 mm')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /開始查核/ }),
    ).not.toBeInTheDocument()
  })

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])(
    'CMV-AC33：頁頭 has_defects=%s 時顯示共用有缺失標示=%s',
    async (hasDefects, shown) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) =>
          String(input).endsWith('/results')
            ? Response.json({ items: [], has_defects: false })
            : Response.json({
                ...detail,
                status: 'COMPLETED',
                has_defects: hasDefects,
              }),
        ),
      )
      const { container } = renderDetail()
      await screen.findByText('依圖面查核')
      const badges = container.querySelector('.field-detail-badges')!
      const defect = within(badges as HTMLElement).queryByText(
        STATUS_BADGES.HAS_DEFECTS.label,
      )
      if (!shown) return expect(defect).toBeNull()
      expect(defect).toHaveClass(
        'badge',
        `badge-${STATUS_BADGES.HAS_DEFECTS.variant}`,
      )
      expect(
        within(badges as HTMLElement).getByText(STATUS_BADGES.COMPLETED.label),
      ).toHaveClass('badge-success')
    },
  )

  it('未完成任務即使帶 has_defects 也不在頁頭顯示有缺失', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ ...detail, status: 'IN_PROGRESS', has_defects: true }),
      ),
    )
    const { container } = renderDetail()
    await screen.findByText('依圖面查核')
    expect(
      container.querySelector('.field-detail-badges')!.textContent,
    ).not.toContain('有缺失')
  })

  it.each([
    [403, '無權限'],
    [500, '無法載入任務詳情'],
  ])('狀態 %i 顯示對應錯誤與返回連結', async (status, heading) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'failed' }, { status })),
    )
    renderDetail()
    expect(
      await screen.findByRole('heading', { name: heading }),
    ).toBeInTheDocument()
    if (status === 403) {
      expect(screen.getByRole('status')).toHaveTextContent(
        '你沒有使用這個頁面的權限',
      )
      expect(
        screen.getByRole('link', { name: '回到我的首頁' }),
      ).toHaveAttribute('href', '/tasks')
    } else {
      const back = screen.getByRole('link', { name: '返回任務清單' })
      expect(back).toHaveClass('btn')
      fireEvent.click(back)
      expect(screen.getByText('任務清單')).toBeInTheDocument()
    }
  })

  it.each([404, 422])(
    '狀態 %i（不存在或 id 格式不對）顯示找不到與回首頁',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ error: 'failed' }, { status })),
      )
      renderDetail()
      expect(
        await screen.findByRole('heading', { name: '找不到這筆任務' }),
      ).toBeInTheDocument()
      const home = screen.getByRole('link', { name: '回首頁' })
      expect(home).toHaveClass('btn')
      expect(home).toHaveAttribute('href', '/tasks')
    },
  )

  it('其他錯誤的重試按鈕留在錯誤區', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({}, { status: 500 })),
    )
    renderDetail()
    const alert = await screen.findByRole('alert')
    expect(
      within(alert).getByRole('button', { name: '重試' }),
    ).toBeInTheDocument()
    expect(alert).toHaveClass('field-detail-error')
  })

  it.each([
    {
      ...basePoint.numeric_standard,
      lower_bound: null,
      upper_bound: null,
    },
    {
      ...basePoint.numeric_standard,
      lower_bound: '無效',
      upper_bound: null,
    },
    {
      ...basePoint.numeric_standard,
      range_form: 'tolerance',
      value: null,
      tolerance: '0.5',
      lower_bound: null,
      upper_bound: null,
    },
    {
      ...basePoint.numeric_standard,
      range_form: 'tolerance',
      value: '5',
      tolerance: null,
      lower_bound: null,
      upper_bound: null,
    },
  ])('拒絕缺少必要數值的標準 %j', async (standard) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...detail,
          items: [
            {
              ...detail.items[0],
              inspection_points: [
                {
                  ...basePoint,
                  numeric_standard: standard,
                },
              ],
            },
          ],
        }),
      ),
    )
    renderDetail()
    expect(
      await screen.findByRole('heading', { name: '無法載入任務詳情' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/null～null/)).not.toBeInTheDocument()
  })

  it.each([
    [null, '4', '≤ 4 mm'],
    ['3', null, '≥ 3 mm'],
  ])('單側區間標準以界線表示，不顯示 null', async (lower, upper, label) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...detail,
          items: [
            {
              ...detail.items[0],
              inspection_points: [
                {
                  ...basePoint,
                  numeric_standard: {
                    ...basePoint.numeric_standard,
                    lower_bound: lower,
                    upper_bound: upper,
                  },
                },
              ],
            },
          ],
        }),
      ),
    )
    renderDetail()
    expect(await screen.findByText(label)).toBeInTheDocument()
    expect(screen.queryByText(/null/)).not.toBeInTheDocument()
  })

  it('shows a clear label when the snapshot has no standard', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...detail,
          items: [
            {
              ...detail.items[0],
              inspection_points: [{ ...basePoint, numeric_standard: null }],
            },
          ],
        }),
      ),
    )
    renderDetail()
    expect(await screen.findByText('標準未設定')).toBeInTheDocument()
  })

  it('拒絕錯誤的詳情回應形狀', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ...detail,
          items: [{ title: '缺少快照欄位' }],
        }),
      ),
    )
    renderDetail()
    expect(
      await screen.findByRole('heading', {
        name: '無法載入任務詳情',
      }),
    ).toBeInTheDocument()
  })
})

it.each([
  ['COMPLETED', false],
  ['CANCELLED', false],
  ['PENDING', true],
  ['IN_PROGRESS', false],
])('現場詳情停用提醒依 %s、封存 %s 判斷', async (status, plan_archived) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        ...detail,
        status,
        plan_archived,
        suggested_assignee: { ...detail.suggested_assignee, is_active: false },
      }),
    ),
  )
  renderDetail()
  const warning = !plan_archived && status === 'IN_PROGRESS'
  expect(
    await screen.findByText(warning ? '（已停用，請改派）' : '（已停用）'),
  ).toBeVisible()
  if (!warning) expect(screen.queryByText(/請改派/)).toBeNull()
})

it('結果草稿與照片區共存時返回任務仍由單一防護攔截', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/results'))
        return Response.json({
          has_defects: false,
          items: [
            {
              item_id: 'item-1',
              title: detail.items[0].title,
              item_status: 'PENDING',
              needs_reinspection: false,
              points: [
                {
                  point_id: 'point-1',
                  sequence: 1,
                  title: '鋼筋間距',
                  measurement_fields: [field],
                  result: null,
                },
              ],
            },
          ],
        })
      if (url.includes('/evidence')) return Response.json(COVERAGE)
      if (url.includes('/photos'))
        return Response.json({
          items: [],
          next_cursor: null,
        })
      return Response.json({ ...detail, status: 'IN_PROGRESS' })
    }),
  )
  renderDetail()
  fireEvent.click(await screen.findByRole('button', { name: '開始作答' }))
  fireEvent.change(screen.getByRole('textbox', { name: /長度/ }), {
    target: { value: '12' },
  })
  fireEvent.click(screen.getByRole('link', { name: '返回任務' }))
  expect(
    await screen.findByRole('heading', {
      name: '有尚未儲存的變更',
    }),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '保留編輯' }))
  expect(screen.getByRole('textbox', { name: /長度/ })).toHaveValue('12')
})
