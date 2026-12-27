import { fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, Link, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import TaskDetail, { TaskLeaveBox } from './TaskDetail'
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
const resultField = {
  field_id: field.id,
  name: field.name,
  field_type: field.field_type,
  unit: field.unit,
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
            { path: '/sheets/:id', element: <TaskDetail taskId="task-1" /> },
            { path: '/sheets/', element: <p>任務清單</p> },
            { path: '/login', element: <p>登入頁</p> },
          ],
          {
            initialEntries: ['/sheets/task-1?scope=all'],
          },
        )}
      />
    </CurrentUserProvider>,
  )
}

function renderTaskLeaveBox(photoKind: 'upload' | 'edit' | null) {
  const router = createMemoryRouter(
    [
      {
        path: '/sheets/task-1',
        element: (
          <>
            <TaskLeaveBox dirty photoKind={photoKind} />
            <Link to="/sheets/">返回任務</Link>
          </>
        ),
      },
      { path: '/sheets/', element: <p>任務清單</p> },
    ],
    { initialEntries: ['/sheets/task-1'] },
  )
  return render(<RouterProvider router={router} />)
}

afterEach(() => vi.unstubAllGlobals())

describe('現場任務詳情', () => {
  it.each([
    ['upload', '照片尚未上傳', '捨棄變更'],
    ['edit', '修改尚未儲存', '捨棄變更'],
  ] as const)(
    '照片 %s 草稿使用對應的單一離開確認並可安全取消',
    async (kind, title, confirmLabel) => {
      renderTaskLeaveBox(kind)
      fireEvent.click(screen.getByRole('link', { name: '返回任務' }))
      const box = await screen.findByRole('group', { name: title })
      expect(box).toBeVisible()
      if (kind === 'upload') {
        expect(box).toHaveTextContent('照片尚未上傳，請勿關閉頁面')
      } else {
        expect(box).toHaveTextContent('照片本身不受影響')
      }
      expect(screen.getAllByRole('group', { name: title })).toHaveLength(1)
      fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
      expect(screen.getByRole('link', { name: '返回任務' })).toBeVisible()
      fireEvent.click(screen.getByRole('link', { name: '返回任務' }))
      const confirmed = await screen.findByRole('group', { name: title })
      fireEvent.click(
        within(confirmed).getByRole('button', { name: confirmLabel }),
      )
      expect(await screen.findByText('任務清單')).toBeVisible()
    },
  )

  it('T29-1：任務頁首的狀態標籤在標題下方同一列', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(detail)),
    )
    renderDetail()
    const heading = await screen.findByRole('heading', {
      name: '外牆查核任務',
    })
    const badges = heading.nextElementSibling as HTMLElement
    expect(badges).toHaveClass('field-detail-badges')
    expect(within(badges).getByText('待開始')).toBeVisible()
  })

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
    expect(screen.getAllByText(/實測欄位：長度（mm）/)).toHaveLength(2)
    expect(screen.getByText('3～4 mm')).toBeInTheDocument()
    expect(screen.getByText('5 ± 0.5 mm')).toBeInTheDocument()
    expect(screen.getAllByText(/照片需求：至少 2 張/)).toHaveLength(2)
    expect(screen.getByRole('button', { name: '開始查核' })).toBeEnabled()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('進行中先顯示緊湊項次清單，項次頁才顯示本項照片入口', async () => {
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
        return Response.json({
          items: [
            photo({
              id: 'photo-current',
              item_id: 'item-a',
              point_ids: ['point-1'],
              caption: '本項 scoped 照片',
            }),
          ],
          next_cursor: null,
        })
      }
      if (url.endsWith('/results')) {
        return Response.json({
          has_defects: false,
          items: [
            {
              item_id: 'item-a',
              title: '外牆鋼筋查核',
              item_status: 'TODO',
              needs_reinspection: false,
              points: [
                {
                  point_id: 'point-1',
                  sequence: 1,
                  title: '鋼筋間距',
                  measurement_fields: [resultField],
                  result: null,
                },
              ],
            },
          ],
        })
      }
      return Response.json({ ...detail, status: 'IN_PROGRESS' })
    })
    vi.stubGlobal('fetch', fetcher)
    const { container } = renderDetail()
    // T23-1：選拍總覽在項次清單下方，預設收合，不佔手機第一屏。
    const overviewToggle = await screen.findByRole('button', {
      name: /照片總覽（選拍）/,
    })
    expect(overviewToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /查看總覽照片/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /拍總覽照/ })).toBeNull()
    fireEvent.click(overviewToggle)
    expect(overviewToggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByRole('button', { name: '查看總覽照片，外牆鋼筋查核' }),
    ).toBeVisible()
    expect(container.querySelector('.field-detail-hero')).toHaveClass(
      'is-compact',
    )
    expect(container.querySelector('.field-detail-summary')).toBeNull()
    expect(container.querySelector('.evidence-item')).toBeNull()
    expect(container.querySelector('.evidence-point')).toBeNull()
    const photoStatus = screen.getByRole('region', { name: '照片佐證' })
    expect(within(photoStatus).queryByText('照片佐證')).toBeNull()
    expect(within(photoStatus).queryByRole('group')).toBeNull()

    fireEvent.click(
      await screen.findByRole('button', {
        name: '開始作答，項次 1：鋼筋間距',
      }),
    )
    const photos = await screen.findByRole('region', { name: '項次照片' })
    expect(within(photos).getByRole('button', { name: '拍照' })).toBeEnabled()
    expect(
      within(photos).getByRole('button', { name: '從相簿選擇' }),
    ).toBeEnabled()
    expect(container.querySelector('.field-result-photo-thumbs')).toBeNull()
    expect(await screen.findByText('本項 scoped 照片')).toBeVisible()
    expect(container.querySelectorAll('.evidence-photo')).toHaveLength(1)
    expect(container.querySelector('.evidence-point')).toBeNull()
  })

  it('完成任務查看單項時顯示該項照片與標籤，且不可修改或刪除', async () => {
    const completedResult = {
      point_id: 'point-1',
      outcome: 'PASS',
      severity: null,
      comment: null,
      na_reason: null,
      measurements: [],
      revision: 1,
      recorded_by: { name_zh: '示範人員', is_me: true },
      updated_at: '2026-12-01T00:00:00Z',
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/workflow-summary')) {
        return Response.json({ viewer_permission_codes: [] })
      }
      if (url.endsWith('/results')) {
        return Response.json({
          has_defects: false,
          items: [
            {
              item_id: 'item-a',
              title: '外牆鋼筋查核',
              item_status: 'DONE',
              needs_reinspection: false,
              points: [
                {
                  point_id: 'point-1',
                  sequence: 1,
                  title: '鋼筋間距',
                  measurement_fields: [resultField],
                  result: completedResult,
                },
              ],
            },
          ],
        })
      }
      if (url.includes('/evidence')) {
        return Response.json({
          all_points_satisfied: false,
          items: [
            {
              item_id: 'item-a',
              title: '外牆鋼筋查核',
              overview_count: 1,
              points: [
                {
                  id: 'point-1',
                  sequence: 1,
                  title: '鋼筋間距',
                  min_count: 2,
                  photo_count: 1,
                  missing_count: 1,
                  satisfied: false,
                },
                {
                  id: 'point-2',
                  sequence: 2,
                  title: '保護層厚度',
                  min_count: 1,
                  photo_count: 1,
                  missing_count: 0,
                  satisfied: true,
                },
              ],
            },
          ],
        })
      }
      if (url.includes('/photos')) {
        return Response.json({
          items: [
            photo({
              id: 'photo-current',
              item_id: 'item-a',
              point_ids: ['point-1', 'point-2'],
              caption: '完成後共用照片',
            }),
            photo({
              id: 'photo-other-point',
              item_id: 'item-a',
              point_ids: ['point-2'],
              caption: '其他項次照片',
            }),
            photo({
              id: 'photo-overview',
              item_id: 'item-a',
              is_overview: true,
              point_ids: [],
              caption: '總覽照片',
            }),
          ],
          next_cursor: null,
        })
      }
      return Response.json({ ...detail, status: 'COMPLETED' })
    })
    vi.stubGlobal('fetch', fetcher)
    const { container } = renderDetail()
    fireEvent.click(
      await screen.findByRole('button', {
        name: '查看結果，項次 1：鋼筋間距',
      }),
    )

    expect(await screen.findByText('完成後共用照片')).toBeVisible()
    const photoRegion = screen.getByRole('region', { name: '項次照片' })
    expect(
      within(photoRegion).getByRole('heading', {
        name: '本項照片（1 張）',
      }),
    ).toBeVisible()
    expect(
      within(photoRegion).queryByRole('heading', { name: '外牆鋼筋查核' }),
    ).toBeNull()
    expect(
      screen.getByText('項次 1：鋼筋間距、項次 2：保護層厚度'),
    ).toBeVisible()
    expect(screen.queryByText('其他項次照片')).toBeNull()
    expect(screen.queryByText('總覽照片（選拍）')).toBeNull()
    expect(container.querySelectorAll('.evidence-photo')).toHaveLength(1)
    expect(
      screen.queryByRole('button', { name: /修改說明|刪除照片/ }),
    ).toBeNull()
  })

  it('照片更正完成後退出編修，唯讀本項清單會重讀最新註記', async () => {
    const completedResult = {
      point_id: 'point-1',
      outcome: 'PASS',
      severity: null,
      comment: null,
      na_reason: null,
      measurements: [],
      revision: 1,
      recorded_by: { name_zh: '示範人員', is_me: true },
      updated_at: '2026-12-01T00:00:00Z',
    }
    let caption = '完成後舊註記'
    let photoListReads = 0
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/workflow-summary')) {
          return Response.json({
            viewer_permission_codes: [
              'inspection_task.correct',
              'inspection_result.read',
            ],
          })
        }
        if (url.endsWith('/results')) {
          return Response.json({
            has_defects: false,
            items: [
              {
                item_id: 'item-a',
                title: '外牆鋼筋查核',
                item_status: 'DONE',
                needs_reinspection: false,
                points: [
                  {
                    point_id: 'point-1',
                    sequence: 1,
                    title: '鋼筋間距',
                    measurement_fields: [resultField],
                    result: completedResult,
                  },
                ],
              },
            ],
          })
        }
        if (url.includes('/corrections')) {
          return Response.json({ items: [], next_cursor: null })
        }
        if (url.endsWith('/caption')) {
          caption = '完成後更新註記'
          return Response.json({ id: 'photo-current', caption })
        }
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
                    min_count: 1,
                    photo_count: 1,
                    missing_count: 0,
                    satisfied: true,
                  },
                ],
              },
            ],
          })
        }
        if (url.includes('/photos')) {
          photoListReads += 1
          return Response.json({
            items: [
              photo({
                id: 'photo-current',
                item_id: 'item-a',
                point_ids: ['point-1'],
                caption,
                uploaded_by: { name_zh: '其他人', is_me: false },
              }),
            ],
            next_cursor: null,
          })
        }
        if (init?.method === 'PATCH') {
          return Response.json(completedResult)
        }
        return Response.json({ ...detail, status: 'COMPLETED' })
      },
    )
    vi.stubGlobal('fetch', fetcher)
    const { container } = renderDetail()
    fireEvent.click(
      await screen.findByRole('button', {
        name: '查看結果，項次 1：鋼筋間距',
      }),
    )
    expect(await screen.findByText('完成後舊註記')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
    fireEvent.change(screen.getByLabelText('照片註記'), {
      target: { value: '完成後更新註記' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依現場照片補正說明' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))

    const photoRegion = await screen.findByRole('region', {
      name: '項次照片',
    })
    expect(
      await within(photoRegion).findByText('完成後更新註記'),
    ).toBeVisible()
    expect(within(photoRegion).queryByText('完成後舊註記')).toBeNull()
    expect(container.querySelectorAll('.evidence-photo')).toHaveLength(1)
    expect(photoListReads).toBeGreaterThan(1)
  })

  it('封存計畫保留照片唯讀提示並停用總覽拍攝入口', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/evidence')) return Response.json(COVERAGE)
      if (url.includes('/photos')) {
        return Response.json({ items: [photo()], next_cursor: null })
      }
      if (url.endsWith('/results')) {
        return Response.json({
          has_defects: false,
          items: [
            {
              item_id: 'item-a',
              title: '外牆鋼筋查核',
              item_status: 'TODO',
              needs_reinspection: false,
              points: [
                {
                  point_id: 'point-1',
                  sequence: 1,
                  title: '鋼筋間距',
                  measurement_fields: [resultField],
                  result: null,
                },
              ],
            },
          ],
        })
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
    expect(within(section).getByText(/計畫已封存.*只能查看/)).toBeVisible()
    expect(
      within(section).queryByRole('button', {
        name: /^拍照|^從相簿選|^拍總覽/,
      }),
    ).toBeNull()
    fireEvent.click(
      await screen.findByRole('button', { name: /照片總覽（選拍）/ }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: '查看總覽照片，鋼筋工程' }),
    )
    expect(await screen.findByRole('button', { name: '拍照' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '從相簿選擇' })).toBeDisabled()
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
    const location = await screen.findByText(/西側/)
    expect(location).toBeInTheDocument()
    expect(screen.queryByText(/分區：/)).not.toBeInTheDocument()
    expect(screen.queryByText('未指定')).not.toBeInTheDocument()
    expect(document.querySelector('.field-action-panel')).toHaveAttribute(
      'data-condensed',
      'true',
    )
    expect(
      document.querySelector('.field-detail-compact-meta'),
    ).toHaveTextContent('實際開始者：示範查核員乙')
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
  ])('終止狀態 %s 依狀態顯示唯讀資訊', async (status, label, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ...detail, status })),
    )
    renderDetail()
    expect(await screen.findByText(label)).toBeInTheDocument()
    if (status === 'COMPLETED') {
      expect(screen.queryByText(message)).not.toBeInTheDocument()
      expect(screen.queryByText('3～4 mm')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('region', { name: '任務操作' }),
      ).not.toBeInTheDocument()
    } else {
      expect(screen.getByText(message)).toBeInTheDocument()
      expect(screen.getByText('3～4 mm')).toBeInTheDocument()
    }
    if (status === 'COMPLETED') {
      expect(screen.getByText(label)).toHaveClass('badge', 'badge-success')
    }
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
      await screen.findByText('已完成')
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
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/results')
          ? Response.json({ items: [], has_defects: true })
          : Response.json({
              ...detail,
              status: 'IN_PROGRESS',
              has_defects: true,
            }),
      ),
    )
    const { container } = renderDetail()
    await screen.findByText('進行中')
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
        screen.getByRole('link', { name: '前往我的首頁' }),
      ).toHaveAttribute('href', '/sheets')
    } else {
      // 讀取失敗用「重新載入」；回上一層由頁首的返回連結承擔。
      expect(
        screen.getByRole('button', { name: '重新載入' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('link', { name: /返回任務/ }),
      ).toBeInTheDocument()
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
      fireEvent.click(screen.getByRole('button', { name: '前往我的首頁' }))
      expect(await screen.findByText('任務清單')).toBeInTheDocument()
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
      within(alert).getByRole('button', { name: '重新載入' }),
    ).toBeInTheDocument()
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
                  measurement_fields: [resultField],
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
  fireEvent.click(
    await screen.findByRole('button', {
      name: '開始作答，項次 1：鋼筋間距',
    }),
  )
  fireEvent.change(screen.getByRole('textbox', { name: /長度/ }), {
    target: { value: '12' },
  })
  fireEvent.click(screen.getByRole('link', { name: '返回任務' }))
  expect(
    await screen.findByRole('heading', {
      name: '有尚未儲存的變更',
    }),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(screen.getByRole('textbox', { name: /長度/ })).toHaveValue('12')
})

describe('#1004 完成者摘要', () => {
  it.each([
    ['自己完成', false, '完成人員', '完成人員'],
    ['代登成員', true, '代登人員', '成員檢查人'],
    ['代登外部人員', true, '代登人員', '外部王工'],
  ])(
    '%s 只使用任務詳情的完成紀錄',
    async (_name, proxy, completer, inspector) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input)
          if (url.endsWith('/task-1')) {
            return Response.json({
              ...detail,
              status: 'COMPLETED',
              completed_by: { name_zh: completer, is_me: false },
              actual_inspector: inspector,
              proxy_entry: proxy,
            })
          }
          if (url.endsWith('/results')) {
            return Response.json({ items: [], has_defects: false })
          }
          if (url.endsWith('/evidence')) return Response.json(COVERAGE)
          return Response.json({ items: [], viewer_permission_codes: [] })
        }),
      )
      renderDetail()
      expect(await screen.findByText(`完成人：${completer}`)).toBeVisible()
      expect(
        screen.getByText(`實際檢查人：${inspector}${proxy ? '（代登）' : ''}`),
      ).toBeVisible()
    },
  )
})

it.each(['CLOSED', 'ARCHIVED'])(
  '專案 %s 時隱藏現場開始操作並說明恢復者',
  async (state) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ ...detail, project_lifecycle_state: state }),
      ),
    )
    renderDetail()
    await screen.findByText(
      /專案經理、跨專案管理者或系統管理員可在專案概況恢復/,
    )
    expect(
      screen.queryByRole('button', { name: '開始查核' }),
    ).not.toBeInTheDocument()
  },
)
