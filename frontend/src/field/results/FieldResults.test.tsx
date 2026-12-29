import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryRouter, RouterProvider, Link } from 'react-router'
import { waitForFocus } from '../../testing/focus'
import FieldResults from './FieldResults'
import type { FieldTaskDetail, FieldResultTable } from '../api'
import {
  COVERAGE,
  photo as fieldPhoto,
  uploadedPhoto,
} from '../evidence/testFixtures'

vi.mock('./PhotoReplacementEditor', () => ({
  PhotoReplacementEditor: ({
    onPrepared,
    saving,
  }: {
    onPrepared: (draft: never) => void
    saving: boolean
  }) => (
    <button
      disabled={saving}
      onClick={() =>
        onPrepared({
          file: new Blob(['replacement']),
          sha256: 'a'.repeat(64),
          expectedSha256: 'b'.repeat(64),
          captureSource: 'library',
          capturedAt: null,
          fieldEdit: { rotation: 0, brightness: 0 },
        } as never)
      }
      type="button"
    >
      完成替換照片編修
    </button>
  ),
}))

const task = {
  id: 'task-1',
  name: '示範查核任務',
  project_id: 'project-1',
  project_name: '示範工程',
  status: 'IN_PROGRESS',
  dispatched_at: '2026-12-01T00:00:00Z',
  location: { zone_name: null, location_text: null },
  suggested_assignee: null,
  started_by: null,
  cancellation_reason: null,
  items: [
    {
      title: '示範檢查表',
      instruction: null,
      inspection_points: [
        {
          sequence: 1,
          title: '防火填塞',
          instruction: '依圖說檢查',
          text_standard: null,
          numeric_standard: null,
          measurement_fields: [
            {
              id: 'field-1',
              name: '長度',
              field_type: 'number',
              unit: 'mm',
            },
          ],
          evidence_requirements: [],
        },
      ],
    },
  ],
} as FieldTaskDetail

const table: FieldResultTable = {
  items: [
    {
      item_id: 'item-1',
      title: '示範檢查表',
      item_status: 'TODO',
      needs_reinspection: false,
      points: [
        {
          point_id: 'point-1',
          sequence: 1,
          title: '防火填塞',
          measurement_fields: [
            {
              id: 'field-1',
              name: '長度',
              field_type: 'number',
              unit: 'mm',
            },
          ],
          result: null,
        },
      ],
    },
  ],
  has_defects: false,
}

const twoPointTask = {
  ...task,
  items: [
    {
      ...task.items[0],
      inspection_points: [
        ...task.items[0].inspection_points,
        {
          ...task.items[0].inspection_points[0],
          sequence: 2,
          title: '第二項查核',
          measurement_fields: [],
        },
      ],
    },
  ],
} as FieldTaskDetail

const twoPointTable: FieldResultTable = {
  ...table,
  items: [
    {
      ...table.items[0],
      points: [
        ...table.items[0].points,
        {
          ...table.items[0].points[0],
          point_id: 'point-2',
          sequence: 2,
          title: '第二項查核',
          measurement_fields: [],
        },
      ],
    },
  ],
}

function renderResults(
  currentTask = task,
  fetcher: typeof fetch = vi.fn(async () => Response.json(table)),
  onCapture?: (
    target: { itemId: string; pointIds: string[]; overview: boolean },
    source: 'camera' | 'library',
  ) => void,
  coverage?: Parameters<typeof FieldResults>[0]['coverage'],
  photoFlowActive = false,
  onPhotoScopeChange?: Parameters<
    typeof FieldResults
  >[0]['onPhotoScopeChange'],
  onPhotoHostChange?: Parameters<typeof FieldResults>[0]['onPhotoHostChange'],
  photoNotice?: Parameters<typeof FieldResults>[0]['photoNotice'],
  photos: Parameters<typeof FieldResults>[0]['photos'] = [],
  onPhotoCorrected?: Parameters<typeof FieldResults>[0]['onPhotoCorrected'],
) {
  vi.stubGlobal('fetch', wireFieldResultsFetcher(fetcher))
  const router = createMemoryRouter(
    [
      { path: '/tasks', element: <p>任務清單</p> },
      {
        path: '/tasks/task-1',
        element: (
          <>
            <Link to="/tasks">返回任務</Link>
            <FieldResults
              task={currentTask}
              tableSource={loadResultsTable}
              coverage={coverage}
              photoFlowActive={photoFlowActive}
              onCapture={onCapture}
              onPhotoScopeChange={onPhotoScopeChange}
              onPhotoHostChange={onPhotoHostChange}
              onPhotoCorrected={onPhotoCorrected}
              photoNotice={photoNotice}
              photos={photos}
              onCompleted={vi.fn()}
            />
          </>
        ),
      },
    ],
    { initialEntries: ['/tasks', '/tasks/task-1'], initialIndex: 1 },
  )
  return { ...render(<RouterProvider router={router} />), router }
}

function wireFieldResultsFetcher(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetcher(input, init)
    const url = new URL(String(input), 'https://testserver')
    if (
      url.pathname.endsWith('/results') &&
      (!init?.method || init.method === 'GET') &&
      response.ok
    ) {
      return toFieldResultsWireResponse(response)
    }
    return response
  }
}

async function loadResultsTable(taskId: string): Promise<FieldResultTable> {
  const response = await fetch(
    `/field/inspection-tasks/${encodeURIComponent(taskId)}/results`,
  )
  if (!response.ok) throw new Error('results request failed')
  const body: unknown = await response.json()
  if (
    !isRecord(body) ||
    typeof body.has_defects !== 'boolean' ||
    !Array.isArray(body.items)
  ) {
    throw new Error('invalid test result table')
  }
  const items = body.items.map((item) => {
    if (!isRecord(item) || !Array.isArray(item.points)) {
      throw new Error('invalid test item')
    }
    return {
      ...item,
      points: item.points.map((point) => {
        if (!isRecord(point) || !Array.isArray(point.measurement_fields)) {
          throw new Error('invalid test point')
        }
        return {
          ...point,
          measurement_fields: point.measurement_fields.map((field) => {
            if (!isRecord(field)) throw new Error('invalid test field')
            const id = field.field_id ?? field.id
            if (typeof id !== 'string')
              throw new Error('invalid test field id')
            return { ...field, id }
          }),
        }
      }),
    }
  })
  return { ...body, items } as unknown as FieldResultTable
}

function toFieldResultsWireResponse(response: Response): Promise<Response> {
  return response
    .clone()
    .json()
    .then((body: unknown) => {
      if (!isRecord(body) || !Array.isArray(body.items)) return response
      return Response.json({
        ...body,
        items: body.items.map((item: unknown) => {
          if (!isRecord(item) || !Array.isArray(item.points)) return item
          return {
            ...item,
            points: item.points.map((point: unknown) => {
              if (
                !isRecord(point) ||
                !Array.isArray(point.measurement_fields)
              ) {
                return point
              }
              return {
                ...point,
                measurement_fields: point.measurement_fields.map(
                  (field: unknown) => {
                    if (
                      !isRecord(field) ||
                      typeof field.id !== 'string' ||
                      'field_id' in field
                    ) {
                      return field
                    }
                    const { id, ...rest } = field
                    return { field_id: id, ...rest }
                  },
                ),
              }
            }),
          }
        }),
      })
    })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

afterEach(() => vi.unstubAllGlobals())

describe('現場逐項結果', () => {
  it('進行中的填寫清單是表單：電腦版底列固定在視窗底部，已完成時沒有底列', async () => {
    renderResults(task)
    const bar = await screen.findByRole('group', { name: '作答操作' })
    // 長清單的「檢查並完成」要在首屏內，不能落到清單最後（#1305）。
    expect(bar).toHaveAttribute('data-desktop-sticky', 'true')
    expect(
      within(bar).getByRole('button', { name: /檢查並完成/ }),
    ).toBeInTheDocument()
  })

  it('已完成的結果清單是檢視頁，沒有固定底列', async () => {
    renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/workflow-summary')
          ? Response.json({ viewer_permission_codes: [] })
          : Response.json({
              ...table,
              items: [
                {
                  ...table.items[0],
                  points: [
                    {
                      ...table.items[0].points[0],
                      result: {
                        point_id: 'point-1',
                        outcome: 'PASS',
                        severity: null,
                        comment: null,
                        na_reason: null,
                        measurements: [],
                        revision: 1,
                        recorded_by: { name_zh: '示範人員', is_me: true },
                        updated_at: '2026-12-01T00:00:00Z',
                      },
                    },
                  ],
                },
              ],
            }),
      ),
    )
    await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ })
    expect(
      screen.queryByRole('group', { name: '作答操作' }),
    ).not.toBeInTheDocument()
  })

  it('作答與總覽管理畫面只回報目前照片範圍', async () => {
    const onPhotoScopeChange = vi.fn()
    const onPhotoHostChange = vi.fn()
    const scopedCoverage = {
      ...COVERAGE,
      items: [{ ...COVERAGE.items[0], item_id: 'item-1' }],
    }
    renderResults(
      task,
      undefined,
      undefined,
      scopedCoverage,
      false,
      onPhotoScopeChange,
      onPhotoHostChange,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    await waitFor(() =>
      expect(onPhotoScopeChange).toHaveBeenLastCalledWith({
        itemId: 'item-1',
        pointId: 'point-1',
      }),
    )
    expect(onPhotoHostChange.mock.lastCall?.[0]).toHaveAttribute(
      'aria-label',
      '檢查項目照片',
    )
    fireEvent.click(screen.getByRole('button', { name: '返回檢查項目清單' }))
    await screen.findByRole('heading', { name: '查核結果' })
    await waitFor(() =>
      expect(onPhotoScopeChange).toHaveBeenLastCalledWith(null),
    )
    fireEvent.click(screen.getByRole('button', { name: /照片總覽（選拍）/ }))
    fireEvent.click(
      screen.getByRole('button', { name: '查看整體照片，鋼筋工程' }),
    )
    await screen.findByRole('heading', { name: /整體照片/ })
    // 照片範圍是畫面顯示後的 effect 才回報，要等它發生再斷言。
    await waitFor(() =>
      expect(onPhotoScopeChange).toHaveBeenLastCalledWith({
        itemId: 'item-1',
        pointId: null,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '返回查核結果' }))
    await waitFor(() =>
      expect(onPhotoScopeChange).toHaveBeenLastCalledWith(null),
    )
  })

  it('從檢查項目入口改存總覽後仍回來源照片區並說明本項剩餘張數', async () => {
    const onCapture = vi.fn()
    const origin = {
      itemId: 'item-1',
      pointIds: ['point-1'],
      overview: false,
    }
    const coverage = {
      ...COVERAGE,
      items: COVERAGE.items.map((item) => ({ ...item, item_id: 'item-1' })),
    }
    renderResults(
      task,
      undefined,
      onCapture,
      coverage,
      false,
      undefined,
      undefined,
      {
        target: { itemId: 'item-1', pointIds: [], overview: true },
        originTarget: origin,
        text: '照片已上傳。',
      },
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    expect(
      await screen.findByText(/整體照片已上傳；本項照片還差 1 張/),
    ).toBeVisible()
    // T24-1：照片區只留一組「拍照｜從相簿選擇」，不再另放「再拍一張」。
    expect(screen.queryByRole('button', { name: '再拍一張' })).toBeNull()
    expect(screen.getAllByRole('button', { name: '拍照' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: '從相簿選擇' })).toHaveLength(
      1,
    )
    fireEvent.click(screen.getByRole('button', { name: '拍照' }))
    expect(onCapture).toHaveBeenCalledWith(origin, 'camera')
  })

  it('#1267 在檢查項目 2 把照片改歸檢查項目 1，成功訊息寫檢查項目 1', async () => {
    const coverage = {
      ...COVERAGE,
      items: COVERAGE.items.map((item) => ({ ...item, item_id: 'item-1' })),
    }
    renderResults(
      twoPointTask,
      vi.fn(async () => Response.json(twoPointTable)),
      undefined,
      coverage,
      false,
      undefined,
      undefined,
      {
        target: { itemId: 'item-1', pointIds: ['point-1'], overview: false },
        originTarget: {
          itemId: 'item-1',
          pointIds: ['point-2'],
          overview: false,
        },
        text: '照片已上傳。',
      },
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 2：/ }),
    )
    const notice = await screen.findByText(/^照片已上傳：檢查項目 1/)
    expect(notice).toBeVisible()
    // 不得寫「本項」：使用者在檢查項目 2，歸屬是檢查項目 1，兩者張數可能不同。
    expect(notice.textContent).not.toMatch(/本項/)
    expect(notice.textContent).toBe(
      '照片已上傳：檢查項目 1（還差 1 張）；目前的檢查項目 2 還差 1 張',
    )
  })

  it('#1267 改歸別的檢查項目後，歸屬已齊也不能說本項已齊', async () => {
    const coverage = {
      ...COVERAGE,
      items: COVERAGE.items.map((item) => ({
        ...item,
        item_id: 'item-1',
        points: item.points.map((point) =>
          point.id === 'point-1'
            ? { ...point, photo_count: 1, missing_count: 0, satisfied: true }
            : point,
        ),
      })),
    }
    renderResults(
      twoPointTask,
      vi.fn(async () => Response.json(twoPointTable)),
      undefined,
      coverage,
      false,
      undefined,
      undefined,
      {
        target: { itemId: 'item-1', pointIds: ['point-1'], overview: false },
        originTarget: {
          itemId: 'item-1',
          pointIds: ['point-2'],
          overview: false,
        },
        text: '照片已上傳。',
      },
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 2：/ }),
    )
    const notice = await screen.findByText(/^照片已上傳：檢查項目 1/)
    expect(notice.textContent).toBe(
      '照片已上傳：檢查項目 1（照片已齊）；目前的檢查項目 2 還差 1 張',
    )
    expect(notice.textContent).not.toMatch(/本項/)
  })

  it('#1267 一張照片歸多個檢查項目時列出全部實際歸屬', async () => {
    const coverage = {
      ...COVERAGE,
      items: COVERAGE.items.map((item) => ({ ...item, item_id: 'item-1' })),
    }
    renderResults(
      twoPointTask,
      vi.fn(async () => Response.json(twoPointTable)),
      undefined,
      coverage,
      false,
      undefined,
      undefined,
      {
        target: {
          itemId: 'item-1',
          pointIds: ['point-1', 'point-2'],
          overview: false,
        },
        originTarget: {
          itemId: 'item-1',
          pointIds: ['point-2'],
          overview: false,
        },
        text: '照片已上傳。',
      },
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 2：/ }),
    )
    expect(await screen.findByText(/^照片已上傳：檢查項目 1、2/)).toBeVisible()
  })

  it('NA 檢查項目的上傳提示維持照片選填文案', async () => {
    const origin = {
      itemId: 'item-1',
      pointIds: ['point-1'],
      overview: false,
    }
    const coverage = {
      ...COVERAGE,
      items: COVERAGE.items.map((item) => ({ ...item, item_id: 'item-1' })),
    }
    renderResults(
      task,
      undefined,
      undefined,
      coverage,
      false,
      undefined,
      undefined,
      {
        target: origin,
        originTarget: origin,
        text: '照片已上傳。',
      },
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    expect(
      screen.getByText('照片已上傳：檢查項目 1，本項照片選填', {
        exact: true,
      }),
    ).toBeVisible()
  })

  it('標準先於實測與判定；NA 檢查項目仍可選拍且照片選填', async () => {
    const onCapture = vi.fn()
    renderResults(task, undefined, onCapture)
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    const standard = screen.getByRole('heading', { name: '查核標準' })
    const measurement = screen.getByLabelText(/長度/)
    const measurementCaption = measurement
      .closest('label')
      ?.querySelector('.field-result-input-caption')
    expect(measurementCaption).toHaveTextContent('長度（mm）')
    expect(measurementCaption?.querySelector('.required-mark')).toBeVisible()
    const outcome = screen.getByRole('group', { name: /查核結果/ })
    const photos = screen.getByRole('region', { name: '檢查項目照片' })
    expect(standard.compareDocumentPosition(measurement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(measurement.compareDocumentPosition(outcome)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(outcome.compareDocumentPosition(photos)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    fireEvent.click(screen.getByRole('button', { name: '拍照' }))
    expect(onCapture).toHaveBeenCalledWith(
      { itemId: 'item-1', pointIds: ['point-1'], overview: false },
      'camera',
    )
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    expect(screen.getByRole('button', { name: '拍照' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '從相簿選擇' })).toBeEnabled()
    expect(screen.getByText('已拍 0 張（選填）')).toBeVisible()
  })

  it('空白儲存同時標示判定與實測值，焦點到畫面第一個錯誤', async () => {
    renderResults()
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    const measurement = screen.getByLabelText(/長度/)
    fireEvent.click(screen.getByRole('button', { name: '儲存並檢查完成' }))
    expect(measurement).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: '符合' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await waitFor(() => expect(measurement).toHaveFocus())
    expect(screen.getByText('請填寫實測值。')).toBeVisible()
    expect(screen.getByText('請選擇查核結果。')).toBeVisible()
    fireEvent.change(measurement, { target: { value: '10' } })
    expect(measurement).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByRole('button', { name: '符合' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('只有不符合顯示嚴重度與註解欄位', async () => {
    renderResults()
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    expect(screen.queryByRole('group', { name: /嚴重度/ })).toBeNull()
    expect(screen.queryByLabelText(/註解/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '符合' }))
    expect(screen.queryByRole('group', { name: /嚴重度/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '不符合' }))
    expect(screen.getByRole('group', { name: /嚴重度/ })).toBeVisible()
    expect(screen.getByLabelText(/註解/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    expect(screen.queryByRole('group', { name: /嚴重度/ })).toBeNull()
    expect(screen.queryByLabelText(/註解/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '應查但無法量測' }))
    expect(screen.getByLabelText(/不適用原因/)).toBeVisible()
  })

  it('不適用檢查項目仍可選拍，且照片缺額不計入完成預檢', async () => {
    const naTable: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0]!,
          points: [
            {
              ...table.items[0]!.points[0]!,
              result: {
                point_id: 'point-1',
                outcome: 'NA',
                severity: null,
                comment: null,
                na_reason: '此處沒有該設備',
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: true },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    const coverage = {
      ...COVERAGE,
      items: [
        {
          ...COVERAGE.items[0]!,
          points: [{ ...COVERAGE.items[0]!.points[0]!, missing_count: 2 }],
        },
      ],
    }
    renderResults(
      task,
      vi.fn(async () => Response.json(naTable)),
      undefined,
      coverage,
    )
    const check = await screen.findByRole('button', { name: /檢查並完成/ })
    expect(check).toHaveTextContent('檢查並完成')
    expect(check).not.toHaveTextContent(/還差/)
  })

  it('照片流程開啟時隱藏清單與作答固定操作列', async () => {
    const { container } = renderResults(
      task,
      undefined,
      undefined,
      undefined,
      true,
    )
    await screen.findByRole('heading', { name: '查核結果' })
    const listActions = container.querySelector('.field-result-actions')
    expect(listActions).toHaveAttribute('hidden')
    expect(listActions?.querySelector('button')).not.toBeVisible()
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    const answerActions = container.querySelector('.field-result-actions')
    expect(answerActions).toHaveAttribute('hidden')
    expect(answerActions?.querySelector('button')).not.toBeVisible()
  })

  it('未預設判定並依 API 保存「無此項目」', async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/results') && init?.method === 'PUT') {
          return Response.json({
            point_id: 'point-1',
            outcome: 'NA',
            na_kind: 'NONE',
            severity: null,
            comment: null,
            na_reason: '此處無該設備',
            measurements: [],
            revision: 1,
            recorded_by: { name_zh: '示範人員', is_me: true },
            updated_at: '2026-12-01T00:00:00Z',
          })
        }
        return Response.json(table)
      },
    )
    renderResults(task, fetcher)
    await screen.findByRole('heading', { name: '查核結果' })
    fireEvent.click(
      screen.getByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    expect(
      screen.getByRole('group', { name: /查核結果/ }),
    ).not.toHaveAttribute('data-selected')
    expect(screen.queryByLabelText('不適用原因')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    fireEvent.click(screen.getByRole('button', { name: '無此項目' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining('/inspection-tasks/task-1/results/point-1'),
        expect.objectContaining({ method: 'PUT' }),
      ),
    )
    const request = fetcher.mock.calls.find(
      ([, init]) => init?.method === 'PUT',
    )
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      outcome: 'NA',
      na_kind: 'NONE',
    })
    expect(await screen.findByText('已儲存這個檢查項目。')).toBeVisible()
  })

  it('應查但無法量測要求原因並送出 CANNOT_MEASURE', async () => {
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/results') && init?.method === 'PUT') {
          return Response.json({
            point_id: 'point-1',
            outcome: 'NA',
            na_kind: 'CANNOT_MEASURE',
            severity: null,
            comment: null,
            na_reason: '設備無法接近',
            measurements: [],
            revision: 1,
            recorded_by: { name_zh: '示範人員', is_me: true },
            updated_at: '2026-12-01T00:00:00Z',
          })
        }
        return Response.json(table)
      },
    )
    renderResults(task, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    fireEvent.click(screen.getByRole('button', { name: '應查但無法量測' }))
    fireEvent.change(screen.getByLabelText(/不適用原因/), {
      target: { value: '設備無法接近' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    await waitFor(() =>
      expect(
        fetcher.mock.calls.find(([, init]) => init?.method === 'PUT'),
      ).toBeDefined(),
    )
    const request = fetcher.mock.calls.find(
      ([, init]) => init?.method === 'PUT',
    )
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      outcome: 'NA',
      na_kind: 'CANNOT_MEASURE',
      na_reason: '設備無法接近',
    })
  })

  it('儲存後前往下一項，末項儲存後進入完成前檢查', async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          return Response.json({ ok: true })
        }
        return Response.json(twoPointTable)
      },
    )
    renderResults(twoPointTask, fetcher)
    fireEvent.click(
      (
        await screen.findAllByRole('button', {
          name: /^開始作答，檢查項目 \d+：/,
        })
      )[0],
    )
    fireEvent.click(screen.getByRole('button', { name: '符合' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    expect(
      await screen.findByRole('heading', { name: '第二項查核' }),
    ).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '符合' })).toHaveFocus(),
    )
    expect(screen.getByRole('button', { name: '符合' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(screen.getByRole('button', { name: '符合' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    expect(
      await screen.findByRole('heading', { name: '完成前檢查' }),
    ).toBeVisible()
  })

  it('版本衝突保留草稿並顯示最新已儲存內容', async () => {
    const latest: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0],
          points: [
            {
              ...table.items[0].points[0],
              result: {
                point_id: 'point-1',
                outcome: 'PASS',
                severity: null,
                comment: '另一人已完成',
                na_reason: null,
                measurements: [
                  { field_id: 'field-1', value: '42', unit: 'mm' },
                ],
                revision: 2,
                recorded_by: { name_zh: '其他人', is_me: false },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    let resultReads = 0
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          return Response.json(
            {
              error: {
                code: 'inspection_result.revision_conflict',
                details: { current_revision: 2 },
              },
            },
            { status: 409 },
          )
        }
        resultReads += 1
        if (resultReads === 1) return Response.json(table)
        if (resultReads === 2) return Response.json(latest)
        return Response.json(
          { error: { code: 'permission.denied' } },
          { status: 403 },
        )
      },
    )
    renderResults(task, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    fireEvent.click(screen.getByRole('button', { name: '應查但無法量測' }))
    fireEvent.change(screen.getByLabelText(/不適用原因/), {
      target: { value: '保留我的草稿' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    expect(await screen.findByText('目前已儲存的內容')).toBeVisible()
    expect(screen.getByText('註解：另一人已完成')).toBeVisible()
    expect(screen.getByText('長度：42 mm')).toBeVisible()
    expect(screen.getByLabelText(/不適用原因/)).toHaveValue('保留我的草稿')
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    expect(
      await screen.findByText('無法讀取最新內容；你的輸入仍保留。'),
    ).toBeVisible()
    expect(screen.queryByText('目前已儲存的內容')).toBeNull()
    expect(screen.getByLabelText(/不適用原因/)).toHaveValue('保留我的草稿')
  })

  it('更正版本衝突保留草稿並在更正畫面顯示最新內容', async () => {
    const completedTask = { ...task, status: 'COMPLETED' } as FieldTaskDetail
    const initial: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0],
          points: [
            {
              ...table.items[0].points[0],
              result: {
                point_id: 'point-1',
                outcome: 'PASS',
                severity: null,
                comment: '原始註解',
                na_reason: null,
                measurements: [
                  { field_id: 'field-1', value: '10', unit: 'mm' },
                ],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: true },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    const latest: FieldResultTable = {
      ...initial,
      items: [
        {
          ...initial.items[0],
          points: [
            {
              ...initial.items[0].points[0],
              result: {
                ...initial.items[0].points[0].result!,
                comment: '其他人更新的註解',
                revision: 2,
              },
            },
          ],
        },
      ],
    }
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
        if (init?.method === 'PATCH') {
          return Response.json(
            {
              error: {
                code: 'inspection_result.revision_conflict',
                details: { current_revision: 2 },
              },
            },
            { status: 409 },
          )
        }
        if (url.endsWith('/corrections')) {
          return Response.json({ items: [] })
        }
        return Response.json(
          fetcher.mock.calls.some(([, request]) => request?.method === 'PATCH')
            ? latest
            : initial,
        )
      },
    )
    renderResults(completedTask, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '我的更正草稿' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText('目前已儲存的內容')).toBeVisible()
    expect(screen.getAllByText('註解：其他人更新的註解')).toHaveLength(2)
    expect(screen.getByLabelText(/^註解/)).toHaveValue('我的更正草稿')
  })

  it('從完成缺項跳轉後聚焦未填結果', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/completion-check')) {
        return Response.json({
          ready: false,
          problems: [
            { item_id: 'item-1', point_id: 'point-1', kind: 'result_missing' },
          ],
          summary: {
            point_count: 1,
            answered_count: 0,
            pass_count: 0,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      return Response.json(table)
    })
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    fireEvent.click(
      await screen.findByRole('button', { name: '填寫這個檢查項目' }),
    )
    await waitForFocus(() => screen.getByRole('button', { name: '符合' }))
  })

  it('顯示後端預檢缺項並提供回到該項作答', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/completion-check')) {
        return Response.json({
          ready: false,
          problems: [
            {
              item_id: 'item-1',
              point_id: 'point-1',
              kind: 'result_missing',
              field: '/measurements/0/value',
            },
          ],
          summary: {
            point_count: 1,
            answered_count: 0,
            pass_count: 0,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      return Response.json(table)
    })
    renderResults(task, fetcher)
    fireEvent.click(
      await screen.findByRole('button', {
        name: /檢查並完成/,
      }),
    )
    const problems = await screen.findByRole('heading', {
      name: '還有 1 個問題未完成',
    })
    const region = problems.closest('.field-result-area') as HTMLElement
    expect(
      within(region).getByText(/檢查項目 1：防火填塞，實測值需要修正/),
    ).toBeInTheDocument()
    expect(within(region).queryByText(/\/measurements\/0\/value/)).toBeNull()
    fireEvent.click(
      within(region).getByRole('button', { name: '填寫這個檢查項目' }),
    )
    expect(
      await screen.findByRole('heading', { name: '防火填塞' }),
    ).toBeVisible()
  })

  it('完成前檢查只對照片缺額提供補拍入口', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/completion-check')) {
        return Response.json({
          ready: false,
          problems: [
            {
              item_id: 'item-1',
              point_id: 'point-1',
              kind: 'photos_insufficient',
              required: 2,
              covered: 1,
            },
          ],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 1,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      return Response.json(table)
    })
    const onCapture = vi.fn()
    const coverage = {
      ...COVERAGE,
      items: [{ ...COVERAGE.items[0]!, item_id: 'item-1' }],
    }
    renderResults(task, fetcher, onCapture, coverage)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    const photoAction = await screen.findByRole('button', {
      name: '補拍這個檢查項目的照片',
    })
    expect(photoAction).toBeVisible()
    expect(
      screen.queryByRole('button', { name: '填寫這個檢查項目' }),
    ).toBeNull()
    fireEvent.click(photoAction)
    expect(onCapture).toHaveBeenCalledWith(
      { itemId: 'item-1', pointIds: ['point-1'], overview: false },
      'camera',
    )
  })

  it('從完成前檢查補作答，儲存後回到完成前檢查', async () => {
    let completionReads = 0
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/completion-check')) {
          completionReads += 1
          return Response.json(
            completionReads === 1
              ? {
                  ready: false,
                  problems: [
                    {
                      item_id: 'item-1',
                      point_id: 'point-1',
                      kind: 'result_missing',
                    },
                  ],
                  summary: {
                    point_count: 1,
                    answered_count: 0,
                    pass_count: 0,
                    fail_count: 0,
                    na_count: 0,
                  },
                }
              : {
                  ready: true,
                  problems: [],
                  summary: {
                    point_count: 1,
                    answered_count: 1,
                    pass_count: 1,
                    fail_count: 0,
                    na_count: 0,
                  },
                },
          )
        }
        if (init?.method === 'PUT') return Response.json({ ok: true })
        return Response.json(table)
      },
    )
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    fireEvent.click(
      await screen.findByRole('button', { name: '填寫這個檢查項目' }),
    )
    fireEvent.click(screen.getByRole('button', { name: '符合' }))
    expect(
      screen.getByRole('button', { name: '儲存並回完成前檢查' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '儲存並回完成前檢查' }))
    expect(
      await screen.findByRole('heading', { name: '完成前檢查' }),
    ).toBeVisible()
    expect(screen.getByText(/都齊了/)).toBeVisible()
    const readyList = screen
      .getByRole('heading', { name: '完成前檢查' })
      .closest('.field-result-area')
      ?.querySelector('.field-result-check-list') as HTMLElement
    expect(within(readyList).queryByRole('button')).toBeNull()
    expect(completionReads).toBe(2)
  })

  it('待重查項目的缺項與檢查項目缺項合併，不顯示無法操作的「檢查項目 —」', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/completion-check')) {
        return Response.json({
          ready: false,
          problems: [
            { item_id: 'item-1', point_id: null, kind: 'needs_refill' },
            { item_id: 'item-1', point_id: 'point-1', kind: 'result_missing' },
          ],
          summary: {
            point_count: 1,
            answered_count: 0,
            pass_count: 0,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      return Response.json(table)
    })
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    const heading = await screen.findByRole('heading', {
      name: '還有 1 個問題未完成',
    })
    const region = heading.closest('.field-result-area') as HTMLElement
    expect(within(region).queryByText(/檢查項目 —/)).toBeNull()
    expect(
      within(region).getByText(/檢查項目 1：防火填塞，尚未填寫/),
    ).toBeVisible()
    expect(
      within(region).getAllByRole('button', { name: '填寫這個檢查項目' }),
    ).toHaveLength(1)
  })

  it('項目層級缺項沒有檢查項目可補時，以白話說明且不放前往按鈕', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/completion-check')) {
        return Response.json({
          ready: false,
          problems: [
            { item_id: 'item-1', point_id: null, kind: 'needs_reinspection' },
          ],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 1,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      return Response.json(table)
    })
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    const heading = await screen.findByRole('heading', {
      name: '還有 1 個問題未完成',
    })
    const region = heading.closest('.field-result-area') as HTMLElement
    expect(
      within(region).getByText(
        '檢查表「示範檢查表」因標準變更需要重新查核，請聯絡內業人員。',
      ),
    ).toBeVisible()
    expect(within(region).queryByText(/檢查項目 —/)).toBeNull()
    expect(
      within(region).queryByRole('button', { name: '填寫這個檢查項目' }),
    ).toBeNull()
  })

  it('首次完成確認驗證代登姓名並聚焦欄位', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/completion-check')) {
        return Response.json({
          ready: true,
          problems: [],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 0,
            fail_count: 0,
            na_count: 1,
          },
        })
      }
      return Response.json({
        ...table,
        items: [
          {
            ...table.items[0]!,
            points: [
              {
                ...table.items[0]!.points[0]!,
                result: {
                  point_id: 'point-1',
                  outcome: 'NA',
                  severity: null,
                  comment: null,
                  na_reason: '示範原因',
                  measurements: [],
                  revision: 1,
                  recorded_by: { name_zh: '示範人員', is_me: true },
                  updated_at: '2026-12-01T00:00:00Z',
                },
              },
            ],
          },
        ],
      })
    })
    renderResults(task, fetcher)
    fireEvent.click(
      await screen.findByRole('button', {
        name: /檢查並完成/,
      }),
    )
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: /我替別人登錄/,
      }),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '檢查並完成' }))
    expect(await screen.findByText('請選擇實際檢查人。')).toBeVisible()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    await waitForFocus(() => screen.getByLabelText(/實際檢查人/))
    // 選外部人員後才要求姓名，錯誤落在姓名欄。
    fireEvent.change(screen.getByLabelText(/實際檢查人/), {
      target: { value: '__external__' },
    })
    fireEvent.click(screen.getByRole('button', { name: '檢查並完成' }))
    expect(await screen.findByText('請填寫實際檢查人姓名。')).toBeVisible()
    await waitForFocus(() => screen.getByLabelText(/外部人員姓名/))
    expect(
      screen.queryByRole('heading', { name: '確認完成這張查驗單？' }),
    ).toBeNull()
  })

  it('完成確認的不符合數採用伺服器預檢結果', async () => {
    const failedTable: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0]!,
          points: [
            {
              ...table.items[0]!.points[0]!,
              result: {
                point_id: 'point-1',
                outcome: 'FAIL',
                severity: 'MINOR',
                comment: '需要改善',
                na_reason: null,
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: true },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
      has_defects: true,
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/completion-check')) {
        return Response.json({
          ready: true,
          problems: [],
          summary: {
            point_count: 3,
            answered_count: 3,
            pass_count: 0,
            fail_count: 2,
            na_count: 1,
          },
        })
      }
      return Response.json(failedTable)
    })
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    await screen.findByRole('heading', { name: '完成前檢查' })
    fireEvent.click(await screen.findByRole('button', { name: '檢查並完成' }))
    expect(await screen.findByText(/這張查驗單有 2 項不符合/)).toBeVisible()
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          Boolean(element.textContent?.includes('完成後會標示')),
      ),
    ).toBeVisible()
  })

  /** 代登流程共用：預檢通過、成員清單與完成端點可自訂。 */
  function proxyFetcher(
    onComplete: (init?: RequestInit) => Response,
    candidates: () => Response = () =>
      Response.json({
        items: [
          { project_member_id: 'member-1', name: '王小明' },
          { project_member_id: 'member-2', name: '陳工頭' },
        ],
      }),
  ) {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/inspector-candidates')) return candidates()
      if (url.endsWith('/completion-check')) {
        return Response.json({
          ready: true,
          problems: [],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 0,
            fail_count: 0,
            na_count: 1,
          },
        })
      }
      if (url.endsWith(':complete')) return onComplete(init)
      return Response.json({
        ...table,
        items: [
          {
            ...table.items[0]!,
            points: [
              {
                ...table.items[0]!.points[0]!,
                result: {
                  point_id: 'point-1',
                  outcome: 'NA',
                  severity: null,
                  comment: null,
                  na_reason: '示範原因',
                  measurements: [],
                  revision: 1,
                  recorded_by: { name_zh: '示範人員', is_me: true },
                  updated_at: '2026-12-01T00:00:00Z',
                },
              },
            ],
          },
        ],
      })
    })
  }

  async function openProxyForm(fetcher: typeof fetch) {
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    await screen.findByRole('heading', { name: '完成前檢查' })
    fireEvent.click(screen.getByRole('checkbox', { name: /我替別人登錄/ }))
  }

  it('代登可從專案成員清單選人，只送成員鍵不送姓名', async () => {
    const fetcher = proxyFetcher(() => Response.json({}))
    await openProxyForm(fetcher)
    const select = await screen.findByLabelText(/實際檢查人/)
    await waitFor(() =>
      expect(
        within(select).getByRole('option', { name: '王小明' }),
      ).toBeVisible(),
    )
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['請選擇', '王小明', '陳工頭', '外部人員'])
    expect(screen.queryByLabelText(/外部人員姓名/)).toBeNull()
    fireEvent.change(select, { target: { value: 'member-1' } })
    fireEvent.click(screen.getByRole('button', { name: '檢查並完成' }))
    fireEvent.click(
      within(
        await screen.findByRole('group', { name: '確認完成這張查驗單？' }),
      ).getByRole('button', { name: '確認完成查驗' }),
    )
    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining(':complete'),
        expect.objectContaining({
          body: JSON.stringify({
            proxy_entry: true,
            actual_inspector_identity_type: 'PROJECT_MEMBER',
            actual_inspector_project_member_id: 'member-1',
          }),
        }),
      ),
    )
    await waitFor(() => expect(screen.getByText('查驗已完成。')).toHaveFocus())
  })

  it('後端欄位錯誤顯示在選單並聚焦', async () => {
    const fetcher = proxyFetcher(() =>
      Response.json(
        {
          error: {
            code: 'inspection_result.invalid',
            message: 'invalid',
            fields: [
              {
                path: '/actual_inspector_project_member_id',
                code: 'field.invalid',
              },
            ],
          },
        },
        { status: 422 },
      ),
    )
    await openProxyForm(fetcher)
    const select = await screen.findByLabelText(/實際檢查人/)
    await screen.findByRole('option', { name: '王小明' })
    fireEvent.change(select, { target: { value: 'member-2' } })
    fireEvent.click(screen.getByRole('button', { name: '檢查並完成' }))
    fireEvent.click(
      within(
        await screen.findByRole('group', { name: '確認完成這張查驗單？' }),
      ).getByRole('button', { name: '確認完成查驗' }),
    )
    expect(
      await screen.findByText('這位成員目前無法代登，請重新選擇。'),
    ).toBeVisible()
    await waitForFocus(select)
  })

  it('成員清單讀取失敗時提示並仍可選外部人員', async () => {
    const fetcher = proxyFetcher(
      () => Response.json({}),
      () =>
        Response.json({ error: { code: 'x', message: 'x' } }, { status: 500 }),
    )
    await openProxyForm(fetcher)
    expect(
      await screen.findByText('無法取得成員名單，可改選「外部人員」。'),
    ).toBeVisible()
    fireEvent.change(screen.getByLabelText(/實際檢查人/), {
      target: { value: '__external__' },
    })
    expect(screen.getByLabelText(/外部人員姓名/)).toBeVisible()
  })

  it('依 Unicode 字元數驗證 100 字並去除前後空白', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/completion-check')) {
        return Response.json({
          ready: true,
          problems: [],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 0,
            fail_count: 0,
            na_count: 1,
          },
        })
      }
      if (url.endsWith(':complete')) return Response.json({})
      return Response.json({
        ...table,
        items: [
          {
            ...table.items[0]!,
            points: [
              {
                ...table.items[0]!.points[0]!,
                result: {
                  point_id: 'point-1',
                  outcome: 'NA',
                  severity: null,
                  comment: null,
                  na_reason: '示範原因',
                  measurements: [],
                  revision: 1,
                  recorded_by: { name_zh: '示範人員', is_me: true },
                  updated_at: '2026-12-01T00:00:00Z',
                },
              },
            ],
          },
        ],
      })
    })
    renderResults(task, fetcher)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    await screen.findByRole('heading', { name: '完成前檢查' })
    fireEvent.click(screen.getByRole('checkbox', { name: /我替別人登錄/ }))
    fireEvent.change(screen.getByLabelText(/實際檢查人/), {
      target: { value: '__external__' },
    })
    const inspector = screen.getByLabelText(/外部人員姓名/)
    fireEvent.change(inspector, { target: { value: '😀'.repeat(101) } })
    fireEvent.click(screen.getByRole('button', { name: '檢查並完成' }))
    expect(
      await screen.findByText('實際檢查人姓名最多 100 個字元。'),
    ).toBeVisible()
    await waitForFocus(inspector)
    expect(fetcher).not.toHaveBeenCalledWith(
      expect.stringContaining(':complete'),
      expect.anything(),
    )
    fireEvent.change(inspector, { target: { value: `${'😀'.repeat(100)} ` } })
    fireEvent.click(screen.getByRole('button', { name: '檢查並完成' }))
    expect(
      await screen.findByRole('heading', { name: '確認完成這張查驗單？' }),
    ).toBeVisible()
    fireEvent.click(
      within(
        await screen.findByRole('group', { name: '確認完成這張查驗單？' }),
      ).getByRole('button', { name: '確認完成查驗' }),
    )
    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining(':complete'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            proxy_entry: true,
            actual_inspector_identity_type: 'EXTERNAL',
            actual_inspector: '😀'.repeat(100),
          }),
        }),
      ),
    )
  })

  it('無更正讀取權限時隱藏紀錄並以 PATCH 回應更新結果', async () => {
    const completed = { ...task, status: 'COMPLETED' } as FieldTaskDetail
    const saved: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0]!,
          points: [
            {
              ...table.items[0]!.points[0]!,
              result: {
                point_id: 'point-1',
                outcome: 'NA',
                severity: null,
                comment: null,
                na_reason: '原本原因',
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: true },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/workflow-summary')) {
          return Response.json({
            viewer_permission_codes: ['inspection_task.correct'],
          })
        }
        if (url.endsWith('/corrections')) {
          throw new Error('無權限時不應讀取更正紀錄')
        }
        if (init?.method === 'PATCH') {
          return Response.json({
            ...saved.items[0]!.points[0]!.result!,
            na_reason: '更正後原因',
            revision: 2,
          })
        }
        return Response.json(saved)
      },
    )
    renderResults(completed, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '更正紀錄' })).toBeNull(),
    )
    expect(
      fetcher.mock.calls.some(([url]) => String(url).endsWith('/corrections')),
    ).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '更正這一項' }))
    expect(
      await screen.findByText('更正會留下紀錄，且不會重新查核。'),
    ).toBeVisible()
    fireEvent.change(screen.getByLabelText(/^不適用原因/), {
      target: { value: '更正後原因' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '補充更正說明' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText('已儲存更正。')).toBeVisible()
    expect(screen.getByText(/不適用原因：更正後原因/)).toBeVisible()
    expect(screen.queryByText(/無法儲存/)).toBeNull()
    expect(
      fetcher.mock.calls.some(([url]) => String(url).endsWith('/corrections')),
    ).toBe(false)
  })

  it('有更正讀取權限時才載入並顯示更正紀錄', async () => {
    const completed = { ...task, status: 'COMPLETED' } as FieldTaskDetail
    const saved: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0]!,
          points: [
            {
              ...table.items[0]!.points[0]!,
              result: {
                point_id: 'point-1',
                outcome: 'PASS',
                severity: null,
                comment: null,
                na_reason: null,
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: true },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/workflow-summary')) {
        return Response.json({
          viewer_permission_codes: [
            'inspection_task.correct',
            'inspection_result.read',
          ],
        })
      }
      if (url.endsWith('/corrections')) {
        return Response.json({
          items: [
            {
              id: 'correction-1',
              target_type: 'INSPECTION_RESULT',
              target_id: 'point-1',
              after: {
                comment: '更新註解',
                na_reason: '示範仍不適用',
              },
              before: {
                comment: '舊註解',
                na_reason: '本次示範不適用',
              },
              reason: '補充現場資訊',
              corrected_by: { name_zh: '示範主管' },
              is_original_inspector: false,
              corrected_at: '2026-12-01T00:00:00Z',
            },
          ],
        })
      }
      return Response.json(saved)
    })
    renderResults(completed, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    expect(
      await screen.findByRole('heading', { name: '更正紀錄' }),
    ).toBeVisible()
    expect(await screen.findByText(/更正者：示範主管/)).toBeVisible()
    expect(
      await screen.findByText('不適用原因：本次示範不適用 → 示範仍不適用'),
    ).toBeVisible()
    expect(screen.getByText('時間：2026/12/01 08:00')).toBeVisible()
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([url]) =>
          String(url).endsWith('/corrections'),
        ),
      ).toBe(true),
    )
  })

  it('沒有更正權限時隱藏更正入口', async () => {
    const completed = { ...task, status: 'COMPLETED' } as FieldTaskDetail
    const saved: FieldResultTable = {
      ...table,
      items: [
        {
          ...table.items[0]!,
          points: [
            {
              ...table.items[0]!.points[0]!,
              result: {
                point_id: 'point-1',
                outcome: 'PASS',
                severity: null,
                comment: null,
                na_reason: null,
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: true },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/workflow-summary')) {
          return Response.json({
            viewer_permission_codes: ['inspection_result.read'],
          })
        }
        if (init?.method === 'PATCH') {
          return Response.json(
            { error: { code: 'permission.denied' } },
            { status: 403 },
          )
        }
        if (url.endsWith('/corrections')) return Response.json({ items: [] })
        return Response.json(saved)
      },
    )
    renderResults(completed, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    expect(
      await screen.findByRole('heading', { name: '更正紀錄' }),
    ).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '更正這一項' })).toBeNull(),
    )
    expect(
      fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false)
  })

  it('舊已完成任務沒有逐項結果時提供說明', async () => {
    const oldTask = { ...task, status: 'COMPLETED' } as FieldTaskDetail
    const oldResults: FieldResultTable = table
    renderResults(
      oldTask,
      vi.fn(async () => Response.json(oldResults)),
    )

    expect(
      await screen.findByText(
        /這張舊查驗單在逐項結果功能上線前已完成，沒有逐項結果可供查看。/,
      ),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: '查核結果' })).toBeNull()
  })

  it('以共用 statusBadge 顯示有缺失狀態', async () => {
    const completed = { ...task, status: 'COMPLETED' } as FieldTaskDetail
    const withDefect: FieldResultTable = {
      ...table,
      has_defects: true,
      items: [
        {
          ...table.items[0]!,
          points: [
            {
              ...table.items[0]!.points[0]!,
              result: {
                point_id: 'point-1',
                outcome: 'FAIL',
                severity: 'SEVERE',
                comment: '示範缺失',
                na_reason: null,
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '示範人員', is_me: false },
                updated_at: '2026-12-01T00:00:00Z',
              },
            },
          ],
        },
      ],
    }
    renderResults(
      completed,
      vi.fn(async () => Response.json(withDefect)),
    )
    expect(await screen.findByText('有缺失')).toBeVisible()
    expect(screen.getByText('嚴重度：嚴重')).toBeVisible()
    expect(screen.queryByText(/完成時間與完成者資訊|目前無法顯示/)).toBeNull()
  })
})

/** 第 2 輪：以實際後端 envelope 與分頁結構驗證欄位契約。 */
function validationError(path: string, code = 'required') {
  return Response.json(
    {
      error: {
        code: 'inspection_result.invalid',
        fields: [{ path, code: `field.${code}` }],
      },
    },
    { status: 422 },
  )
}

const completedTable: FieldResultTable = {
  ...table,
  items: [
    {
      ...table.items[0],
      points: [
        {
          ...table.items[0].points[0],
          result: {
            point_id: 'point-1',
            outcome: 'FAIL',
            severity: 'MINOR',
            comment: '原註解',
            na_reason: null,
            measurements: [{ field_id: 'field-1', value: '10', unit: 'mm' }],
            revision: 1,
            recorded_by: { name_zh: '示範人員', is_me: true },
            updated_at: '2026-12-01T00:00:00Z',
          },
        },
      ],
    },
  ],
}

function correctionFetcher(
  patch: (init: RequestInit) => Response,
  history: (url: string) => Response = () =>
    Response.json({ items: [], next_cursor: null }),
  resultTable: FieldResultTable = completedTable,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/workflow-summary'))
      return Response.json({
        viewer_permission_codes: [
          'inspection_task.correct',
          'inspection_result.read',
        ],
      })
    if (url.includes('/corrections')) return history(url)
    if (init?.method === 'PATCH') return patch(init)
    return Response.json(resultTable)
  })
}

async function beginCorrection(
  fetcher: typeof fetch,
  currentTask = task,
  photos: Parameters<typeof FieldResults>[0]['photos'] = [],
) {
  const view = renderResults(
    { ...currentTask, status: 'COMPLETED' } as FieldTaskDetail,
    fetcher,
    undefined,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    photos,
  )
  fireEvent.click(
    await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
  )
  fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
  return view
}

describe('第 2 輪欄位與導覽契約', () => {
  it('逐項更正只呈現本項照片一次並可更新照片註記', async () => {
    const requests: string[] = []
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        requests.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.endsWith('/workflow-summary')) {
          return Response.json({
            viewer_permission_codes: [
              'inspection_task.correct',
              'inspection_result.read',
            ],
          })
        }
        if (url.endsWith('/corrections')) {
          return Response.json({ items: [], next_cursor: null })
        }
        if (url.endsWith('/caption')) {
          return Response.json({ id: 'photo-1', caption: '更新後註記' })
        }
        return Response.json(completedTable)
      },
    )
    const original = fieldPhoto({
      id: 'photo-1',
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '原註記',
      uploaded_by: { name_zh: '其他人', is_me: false },
    })
    renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      fetcher,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      [original],
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))

    expect(screen.getAllByRole('img', { name: '原註記' })).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('照片註記'), {
      target: { value: '更新後註記' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))

    expect(await screen.findByText('已儲存更正。')).toBeVisible()
    expect(requests).toContain(
      'PUT /api/v1/inspection-tasks/task-1/photos/photo-1/caption',
    )
    expect(
      requests.filter((entry) => entry.endsWith('/caption')),
    ).toHaveLength(1)
  })

  it('返回結果清單前發布已成功的照片更正', async () => {
    let captionCalls = 0
    const onPhotoCorrected = vi.fn()
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/workflow-summary')) {
        return Response.json({
          viewer_permission_codes: [
            'inspection_task.correct',
            'inspection_result.read',
          ],
        })
      }
      if (url.endsWith('/corrections')) {
        return Response.json({ items: [], next_cursor: null })
      }
      if (url.endsWith('/caption')) {
        captionCalls += 1
        return captionCalls === 1
          ? Response.json({ id: 'photo-1', caption: '第一張新註記' })
          : Response.json(
              { error: { code: 'network.error' } },
              { status: 503 },
            )
      }
      return Response.json(completedTable)
    })
    const firstPhoto = fieldPhoto({
      id: 'photo-1',
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '第一張原註記',
    })
    const secondPhoto = fieldPhoto({
      id: 'photo-2',
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '第二張原註記',
    })
    renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      fetcher,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      [firstPhoto, secondPhoto],
      onPhotoCorrected,
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^查看結果，檢查項目 \d+：/,
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
    const captions = screen.getAllByLabelText('照片註記')
    fireEvent.change(captions[0]!, { target: { value: '第一張新註記' } })
    fireEvent.change(captions[1]!, { target: { value: '第二張新註記' } })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText(/部分更正已儲存（1 項）/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '返回查核結果' }))
    fireEvent.click(
      within(
        await screen.findByRole('group', { name: '捨棄這些更正？' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    expect(
      await screen.findByRole('heading', { name: '查核結果' }),
    ).toBeVisible()
    expect(onPhotoCorrected).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'photo-1', caption: '第一張新註記' }),
    )
    expect(captionCalls).toBe(2)
  })

  it('照片註記收到422時標示並聚焦該照片欄，修正後清除欄位錯誤', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/workflow-summary')) {
        return Response.json({
          viewer_permission_codes: ['inspection_task.correct'],
        })
      }
      if (url.endsWith('/corrections')) {
        return Response.json({ items: [], next_cursor: null })
      }
      if (url.endsWith('/caption')) {
        return Response.json(
          {
            error: {
              code: 'request.validation_error',
              fields: [{ path: '/caption', code: 'field.too_long' }],
            },
          },
          { status: 422 },
        )
      }
      return Response.json(completedTable)
    })
    const original = fieldPhoto({
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '原註記',
    })
    await beginCorrection(fetcher, { ...task, status: 'COMPLETED' }, [
      original,
    ])
    fireEvent.change(screen.getByLabelText('照片註記'), {
      target: { value: '新註記' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    const caption = await screen.findByLabelText('照片註記')
    await waitFor(() => expect(caption).toHaveFocus())
    expect(caption).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('輸入內容太長。')).toBeVisible()
    fireEvent.change(caption, { target: { value: '可用註記' } })
    expect(caption).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText('輸入內容太長。')).toBeNull()
    expect(original.caption).toBe('原註記')
  })

  it('替換照片完成編修後顯示主儲存並送出FIELD更正', async () => {
    const replacementForms: FormData[] = []
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/workflow-summary')) {
          return Response.json({
            viewer_permission_codes: ['inspection_task.correct'],
          })
        }
        if (url.endsWith('/corrections')) {
          return Response.json({ items: [], next_cursor: null })
        }
        if (url.endsWith('/field-version')) {
          replacementForms.push(init?.body as FormData)
          return Response.json(
            uploadedPhoto({
              id: 'photo-1',
              item_id: 'item-1',
              point_ids: ['point-1'],
              caption: '原註記',
              capture_source: 'library',
              captured_at: null,
            }),
          )
        }
        return Response.json(completedTable)
      },
    )
    const original = fieldPhoto({
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '原註記',
      uploaded_by: { name_zh: '其他人', is_me: false },
    })
    await beginCorrection(fetcher, { ...task, status: 'COMPLETED' }, [
      original,
    ])
    fireEvent.click(screen.getByRole('button', { name: '替換現場版' }))
    expect(screen.queryByRole('button', { name: '儲存更正' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '完成替換照片編修' }))
    expect(
      await screen.findByRole('button', { name: '儲存更正' }),
    ).toBeEnabled()
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '更換模糊照片' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText('已儲存更正。')).toBeVisible()
    expect(replacementForms).toHaveLength(1)
    expect(replacementForms[0]?.get('capture_source')).toBe('library')
    expect(replacementForms[0]?.get('expected_sha256')).toBe('b'.repeat(64))
    expect(replacementForms[0]?.get('reason')).toBe('更換模糊照片')
    expect(original.caption).toBe('原註記')
  })

  it('完成後檢查項目照片 host 可聚焦，維持更正與重試入口', async () => {
    await beginCorrection(correctionFetcher(() => Response.json({})))
    expect(
      screen.getByRole('region', { name: '檢查項目照片' }),
    ).toHaveAttribute('tabindex', '-1')
  })

  it('取消未儲存的照片更正會先確認且不送出API', async () => {
    const requests: string[] = []
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        requests.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.endsWith('/workflow-summary')) {
          return Response.json({
            viewer_permission_codes: [
              'inspection_task.correct',
              'inspection_result.read',
            ],
          })
        }
        if (url.endsWith('/corrections')) {
          return Response.json({ items: [], next_cursor: null })
        }
        return Response.json(completedTable)
      },
    )
    const original = fieldPhoto({
      id: 'photo-1',
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '原註記',
    })
    renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      fetcher,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      [original],
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
    fireEvent.change(screen.getByLabelText('照片註記'), {
      target: { value: '不要送出的註記' },
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    // 先在頁內確認，不用瀏覽器對話框（UDS-R26）；選「繼續編輯」保留草稿。
    const box = await screen.findByRole('group', { name: '捨棄這些更正？' })
    fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
    expect(screen.queryByRole('group', { name: '捨棄這些更正？' })).toBeNull()
    expect(screen.getByLabelText('照片註記')).toHaveValue('不要送出的註記')
    const leave = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leave)
    expect(leave.defaultPrevented).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(
      within(
        await screen.findByRole('group', { name: '捨棄這些更正？' }),
      ).getByRole('button', { name: '捨棄變更' }),
    )
    expect(
      await screen.findByRole('button', { name: '更正這一項' }),
    ).toBeVisible()
    expect(requests.some((request) => request.endsWith('/caption'))).toBe(
      false,
    )
  })

  it('部分更正成功後只重送未成功的照片註記', async () => {
    let captionAttempts = 0
    let resultPatches = 0
    const firstCaptionRequest: {
      resolve?: (response: Response) => void
    } = {}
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
        if (url.endsWith('/corrections')) {
          return Response.json({ items: [], next_cursor: null })
        }
        if (url.endsWith('/caption')) {
          captionAttempts += 1
          return captionAttempts === 1
            ? new Promise<Response>((resolve) => {
                firstCaptionRequest.resolve = resolve
              })
            : Response.json({ id: 'photo-1', caption: '更新後註記' })
        }
        if (init?.method === 'PATCH') {
          resultPatches += 1
          return Response.json({
            ...completedTable.items[0]!.points[0]!.result!,
            comment: '修正後註解',
            measurements: [{ field_id: 'field-1', value: '11', unit: 'mm' }],
            revision: 2,
          })
        }
        return Response.json(completedTable)
      },
    )
    const original = fieldPhoto({
      id: 'photo-1',
      item_id: 'item-1',
      point_ids: ['point-1'],
      caption: '原註記',
    })
    renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      fetcher,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      [original],
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
    fireEvent.change(screen.getByLabelText(/長度/), {
      target: { value: '11' },
    })
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '  修正後註解  ' },
    })
    fireEvent.change(screen.getByLabelText('照片註記'), {
      target: { value: '更新後註記' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依現場記錄更正' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    await waitFor(() =>
      expect(screen.getByLabelText('照片註記')).toBeDisabled(),
    )
    expect(screen.getByLabelText(/更正原因/)).toBeDisabled()
    expect(screen.getByRole('button', { name: '儲存中…' })).toBeDisabled()
    firstCaptionRequest.resolve?.(
      Response.json({ error: { code: 'network.error' } }, { status: 503 }),
    )
    expect(await screen.findByText(/部分更正已儲存（1 項）/)).toBeVisible()
    expect(screen.getByLabelText(/^註解/)).toHaveValue('修正後註解')

    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText('已儲存更正。')).toBeVisible()
    expect(resultPatches).toBe(1)
    expect(captionAttempts).toBe(2)
  })

  it('只填更正原因不算內容變更，也不送出 PATCH', async () => {
    const patch = vi.fn(() => Response.json(completedTable.items[0].points[0]))
    const fetcher = correctionFetcher(patch)
    await beginCorrection(fetcher)
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '單獨填寫原因' },
    })
    expect(screen.getByText('內容沒有變動，不需要儲存。')).toBeVisible()
    expect(screen.getByRole('button', { name: '儲存更正' })).toBeDisabled()
    expect(patch).not.toHaveBeenCalled()
  })

  it('真實實測值 JSON Pointer 顯示錯誤並聚焦', async () => {
    renderResults(
      task,
      vi.fn(async (_input, init) =>
        init?.method === 'PUT'
          ? validationError('/measurements/0/value', 'invalid')
          : Response.json(table),
      ),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '符合' }))
    fireEvent.change(screen.getByLabelText(/長度/), {
      target: { value: 'abc' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    await waitFor(() => expect(screen.getByLabelText(/長度/)).toHaveFocus())
    expect(screen.getByLabelText(/長度/)).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(screen.getByLabelText(/長度/)).toHaveAccessibleDescription()
  })

  it('CMV-AC27：多欄出錯時聚焦畫面順序的第一欄，不看伺服器順序', async () => {
    // 伺服器把「嚴重度」排在「實測值」前面；畫面上實測值在最上方。
    renderResults(
      task,
      vi.fn(async (_input, init) =>
        init?.method === 'PUT'
          ? Response.json(
              {
                error: {
                  code: 'inspection_result.invalid',
                  fields: [
                    { path: '/severity', code: 'field.required' },
                    { path: '/measurements', code: 'field.required' },
                    { path: '/measurements/0/value', code: 'field.required' },
                  ],
                },
              },
              { status: 422 },
            )
          : Response.json(table),
      ),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不符合' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    await waitFor(() =>
      // UDS-R34：嚴重度只有 3 個選項，用選項按鈕組；錯誤標在每個按鈕上。
      expect(screen.getByRole('button', { name: '輕微' })).toHaveAttribute(
        'aria-invalid',
        'true',
      ),
    )
    expect(screen.getByLabelText(/長度/)).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await waitForFocus(() => screen.getByLabelText(/長度/))
  })

  it('欄位逐一合法後才清除對應錯誤與頁頂提示', async () => {
    renderResults(
      task,
      vi.fn(async (_input, init) =>
        init?.method === 'PUT'
          ? Response.json(
              {
                error: {
                  code: 'inspection_result.invalid',
                  fields: [
                    { path: '/severity', code: 'field.required' },
                    { path: '/measurements', code: 'field.required' },
                    { path: '/measurements/0/value', code: 'field.required' },
                  ],
                },
              },
              { status: 422 },
            )
          : Response.json(table),
      ),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不符合' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    await screen.findByText('請檢查標示的欄位。')

    fireEvent.change(screen.getByLabelText(/長度/), {
      target: { value: '10' },
    })
    expect(screen.queryByText('請填寫實測值。')).toBeNull()
    expect(screen.getByText('請檢查標示的欄位。')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '一般' }))
    expect(screen.queryByText('請選擇嚴重度。')).toBeNull()
    expect(screen.queryByText('請檢查標示的欄位。')).toBeNull()
  })

  it.each([
    ['/reason', /更正原因/, 'required'],
    ['/comment', /^註解/, 'required'],
    ['/measurements/0/value', /長度/, 'invalid'],
  ] as const)('更正 %s 錯誤顯示並聚焦', async (path, label, code) => {
    await beginCorrection(correctionFetcher(() => validationError(path, code)))
    fireEvent.change(screen.getByLabelText(/長度/), {
      target: { value: '11' },
    })
    if (path !== '/reason') {
      fireEvent.change(screen.getByLabelText(/更正原因/), {
        target: { value: '依量測紀錄修正' },
      })
    }
    expect(screen.getByLabelText(/更正原因/)).toHaveValue(
      path === '/reason' ? '' : '依量測紀錄修正',
    )
    expect(
      screen.getByLabelText(/更正原因/).closest('label'),
    ).toHaveTextContent('必填')
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    await waitFor(() => expect(screen.getByLabelText(label)).toHaveFocus())
    expect(screen.getByLabelText(label)).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription()
  })

  it('只改第二個數字欄位時以 PATCH 子集合索引顯示錯誤並聚焦', async () => {
    const firstField =
      task.items[0]!.inspection_points[0]!.measurement_fields[0]!
    const secondField = {
      id: 'field-2',
      name: '寬度',
      field_type: 'number' as const,
      unit: 'mm',
    }
    const multiTask = {
      ...task,
      items: [
        {
          ...task.items[0]!,
          inspection_points: [
            {
              ...task.items[0]!.inspection_points[0]!,
              measurement_fields: [firstField, secondField],
            },
          ],
        },
      ],
    } as FieldTaskDetail
    const original = completedTable.items[0]!.points[0]!.result!
    const multiTable: FieldResultTable = {
      ...completedTable,
      items: [
        {
          ...completedTable.items[0]!,
          points: [
            {
              ...completedTable.items[0]!.points[0]!,
              measurement_fields: [firstField, secondField],
              result: {
                ...original,
                measurements: [
                  { field_id: 'field-1', value: '10', unit: 'mm' },
                  { field_id: 'field-2', value: '20', unit: 'mm' },
                ],
              },
            },
          ],
        },
      ],
    }
    const patch = vi.fn((init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({
        measurements: [{ field_id: 'field-2', value: 'bad' }],
      })
      return validationError('/measurements/0/value', 'invalid')
    })
    await beginCorrection(
      correctionFetcher(patch, undefined, multiTable),
      multiTask,
    )
    fireEvent.change(screen.getByLabelText(/寬度/), {
      target: { value: 'bad' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依現場紀錄修正' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    await waitFor(() =>
      expect(screen.getByLabelText(/寬度/)).toHaveAttribute(
        'aria-invalid',
        'true',
      ),
    )
    await waitForFocus(() => screen.getByLabelText(/寬度/))
    expect(screen.getByLabelText(/長度/)).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('只改註解也必填原因，PATCH 不夾帶未改數字', async () => {
    const fetcher = correctionFetcher((init) => {
      expect(JSON.parse(String(init.body))).toEqual({
        expected_revision: 1,
        comment: '新註解',
        reason: '依紀錄複核',
        measurements: [],
      })
      return Response.json({
        ...completedTable.items[0].points[0].result!,
        comment: '新註解',
        revision: 2,
      })
    })
    await beginCorrection(fetcher)
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '新註解' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText('已儲存更正。')).toBeVisible()
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it.each(['answer', 'correction'])(
    '%s 草稿攔返回連結及瀏覽器返回',
    async (mode) => {
      const view =
        mode === 'answer'
          ? renderResults()
          : await beginCorrection(correctionFetcher(() => Response.json({})))
      if (mode === 'answer')
        fireEvent.click(
          await screen.findByRole('button', {
            name: /^開始作答，檢查項目 \d+：/,
          }),
        )
      fireEvent.change(screen.getByLabelText(/長度/), {
        target: { value: '11' },
      })
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      fireEvent.click(screen.getByRole('link', { name: '返回任務' }))
      expect(
        await screen.findByRole('heading', {
          name: '有尚未儲存的變更',
        }),
      ).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
      expect(screen.getByLabelText(/長度/)).toHaveValue('11')
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      await act(async () => {
        await view.router.navigate(-1)
      })
      await waitFor(() => expect(confirm).toHaveBeenCalled())
      expect(screen.getByLabelText(/長度/)).toHaveValue('11')
      confirm.mockReturnValue(true)
      await act(async () => {
        await view.router.navigate(-1)
      })
      expect(await screen.findByText('任務清單')).toBeVisible()
      confirm.mockRestore()
    },
  )

  it('更正紀錄讀到次頁並以中文欄名呈現前後值', async () => {
    const fetcher = correctionFetcher(
      () => Response.json({}),
      (url) =>
        Response.json(
          url.includes('?cursor=')
            ? {
                items: [
                  {
                    id: 'new',
                    target_type: 'RESULT',
                    target_id: 'point-1',
                    before: { 'measurement:field-1': '10' },
                    after: { 'measurement:field-1': '12' },
                    reason: '重讀刻度',
                    corrected_by: { name_zh: '示範主管' },
                    is_original_inspector: false,
                    corrected_at: '2026-12-02T00:00:00Z',
                  },
                ],
                next_cursor: null,
              }
            : { items: [], next_cursor: 'next/page' },
        ),
    )
    renderResults({ ...task, status: 'COMPLETED' } as FieldTaskDetail, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    expect(await screen.findByText('長度：10 → 12')).toBeVisible()
    expect(screen.getByText('原因：重讀刻度')).toBeVisible()
    expect(screen.queryByText(/measurement:field-1/)).toBeNull()
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('?cursor=next%2Fpage'),
      expect.anything(),
    )
  })

  it('不適用實測值選填，數字欄提供單位換算提示', async () => {
    renderResults()
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    expect(screen.getByLabelText(/長度/).closest('label')).toHaveTextContent(
      '必填',
    )
    expect(screen.getByText('請換算成此單位：mm')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    expect(screen.getByLabelText(/長度/).closest('label')).toHaveTextContent(
      '選填',
    )
    expect(
      screen.getByLabelText(/長度/).closest('label'),
    ).not.toHaveTextContent('必填')
  })
})

it('不適用原因更正的後端錯誤顯示於欄旁並聚焦', async () => {
  const naTable: FieldResultTable = {
    ...completedTable,
    items: [
      {
        ...completedTable.items[0],
        points: [
          {
            ...completedTable.items[0].points[0],
            result: {
              ...completedTable.items[0].points[0].result!,
              outcome: 'NA',
              severity: null,
              comment: null,
              na_reason: '無法量測',
            },
          },
        ],
      },
    ],
  }
  const fetcher = correctionFetcher(() => validationError('/na_reason'))
  await beginCorrection(
    vi.fn(async (input, init) =>
      String(input).endsWith('/results') &&
      (!init?.method || init.method === 'GET')
        ? Response.json(naTable)
        : fetcher(input, init),
    ),
  )
  expect(screen.getByLabelText(/長度/).closest('label')).toHaveTextContent(
    '選填',
  )
  fireEvent.change(screen.getByLabelText(/^不適用原因/), {
    target: { value: '' },
  })
  fireEvent.change(screen.getByLabelText(/更正原因/), {
    target: { value: '依紀錄複核' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
  await waitFor(() =>
    expect(screen.getByLabelText(/^不適用原因/)).toHaveFocus(),
  )
  expect(screen.getByLabelText(/^不適用原因/)).toHaveAccessibleDescription()
})

describe('#1000 現場表單即時修正', () => {
  it.each([false, true])(
    '更正原因超長後清空仍必填（數字變動：%s）',
    async (numeric) => {
      await beginCorrection(
        correctionFetcher(() => validationError('/reason', 'too_long')),
      )
      fireEvent.change(screen.getByLabelText(numeric ? /長度/ : /^註解/), {
        target: { value: numeric ? '11' : '新註解' },
      })
      const reason = screen.getByLabelText(/更正原因/)
      fireEvent.change(reason, { target: { value: '字'.repeat(201) } })
      fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
      await waitFor(() =>
        expect(reason).toHaveAttribute('aria-invalid', 'true'),
      )
      fireEvent.change(reason, { target: { value: '' } })
      expect(reason).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByText('請檢查標示的欄位。')).toBeVisible()
    },
  )

  it.each(['符合', '不適用'])(
    '作答離開不符合改為%s時清除隱藏註解錯誤與摘要',
    async (outcome) => {
      renderResults(
        task,
        vi.fn(async (_input, init) =>
          init?.method === 'PUT'
            ? validationError('/comment', 'too_long')
            : Response.json(table),
        ),
      )
      fireEvent.click(
        await screen.findByRole('button', {
          name: /^開始作答，檢查項目 \d+：/,
        }),
      )
      fireEvent.click(screen.getByRole('button', { name: '不符合' }))
      fireEvent.change(screen.getByLabelText(/^註解/), {
        target: { value: '字'.repeat(1001) },
      })
      fireEvent.click(
        screen.getByRole('button', {
          name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
        }),
      )
      await waitFor(() =>
        expect(screen.getByLabelText(/^註解/)).toHaveAttribute(
          'aria-invalid',
          'true',
        ),
      )
      fireEvent.click(screen.getByRole('button', { name: outcome }))
      expect(screen.queryByLabelText(/^註解/)).toBeNull()
      expect(screen.queryByText('請檢查標示的欄位。')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '不符合' }))
      expect(screen.getByLabelText(/^註解/)).toHaveAttribute(
        'aria-invalid',
        'false',
      )
    },
  )

  it('更正模式保留仍會送出的超長註解錯誤', async () => {
    await beginCorrection(
      correctionFetcher(() => validationError('/comment', 'too_long')),
    )
    const comment = screen.getByLabelText(/^註解/)
    fireEvent.change(comment, { target: { value: '字'.repeat(1001) } })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    await waitFor(() =>
      expect(comment).toHaveAttribute('aria-invalid', 'true'),
    )
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '補充原因' },
    })
    expect(comment).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('請檢查標示的欄位。')).toBeVisible()
    fireEvent.change(comment, { target: { value: '修正註解' } })
    expect(comment).toHaveAttribute('aria-invalid', 'false')
    expect(screen.queryByText('請檢查標示的欄位。')).toBeNull()
  })

  it('合法值清除欄旁錯誤與摘要，不合法值仍保留且不跳焦', async () => {
    renderResults(
      task,
      vi.fn(async (_input, init) =>
        init?.method === 'PUT'
          ? Response.json(
              {
                error: {
                  code: 'inspection_result.invalid',
                  fields: [
                    { path: '/measurements/0/value', code: 'field.required' },
                    { path: '/comment', code: 'field.required' },
                    { path: '/measurements', code: 'field.required' },
                  ],
                },
              },
              { status: 422 },
            )
          : Response.json(table),
      ),
    )
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^開始作答，檢查項目 \d+：/,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不符合' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    const length = screen.getByLabelText(/長度/)
    await waitFor(() => expect(length).toHaveAttribute('aria-invalid', 'true'))
    for (const value of [' ', 'abc', '1.', '.5']) {
      fireEvent.change(length, { target: { value } })
      expect(length).toHaveAttribute('aria-invalid', 'true')
    }
    length.focus()
    fireEvent.change(length, { target: { value: '12.5' } })
    expect(length).toHaveAttribute('aria-invalid', 'false')
    expect(length).toHaveFocus()
    expect(screen.getByText('請檢查標示的欄位。')).toBeVisible()
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '補上說明' },
    })
    expect(screen.queryByText('請檢查標示的欄位。')).toBeNull()
    expect(screen.queryByText('請填寫此欄位。')).toBeNull()
  })

  it('必填標記與欄名同行，並保留輔助技術文字', async () => {
    renderResults()
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^開始作答，檢查項目 \d+：/,
      }),
    )
    const label = screen.getByLabelText(/長度/).closest('label')!
    expect(
      label.querySelector('.required-mark')?.parentElement,
    ).toHaveTextContent('長度（mm）（必填）')
    expect(label.querySelector('.visually-hidden')).toHaveTextContent('必填')
  })

  it('未更改內容或只填原因不能儲存；還原後也停用', async () => {
    const fetcher = correctionFetcher(() => Response.json({}))
    await beginCorrection(fetcher)
    const save = screen.getByRole('button', { name: '儲存更正' })
    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription('內容沒有變動，不需要儲存。')
    const hint = screen.getByText('內容沒有變動，不需要儲存。')
    expect(hint).toBeVisible()
    // UDS-R27：停用原因在底部列上方，底部列只有兩顆按鈕。
    const actions = save.closest('.field-correction-actions')
    expect(actions?.children).toHaveLength(2)
    expect(actions?.children[0]).toHaveClass('field-correction-cancel')
    expect(actions?.children[1]).toBe(save)
    expect(
      hint.compareDocumentPosition(actions!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    vi.useFakeTimers()
    act(() => vi.advanceTimersByTime(60_000))
    vi.useRealTimers()
    expect(hint).toBeVisible()
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '只有原因' },
    })
    expect(save).toBeDisabled()
    expect(hint).toBeVisible()
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '新註解' },
    })
    expect(save).toBeEnabled()
    expect(screen.queryByText('內容沒有變動，不需要儲存。')).toBeNull()
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '原註解' },
    })
    expect(save).toBeDisabled()
    expect(screen.getByText('內容沒有變動，不需要儲存。')).toBeVisible()
    expect(
      fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false)
  })

  it('照片流程隱藏更正底列與停用原因', async () => {
    const fetcher = correctionFetcher(() => Response.json({}))
    const { container } = renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      fetcher,
      undefined,
      undefined,
      true,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '更正這一項' }))
    const actions = container.querySelector('.field-correction-actions')
    expect(actions).toHaveAttribute('hidden')
    expect(screen.getByText('內容沒有變動，不需要儲存。')).not.toBeVisible()
  })

  it('後端更正無變動顯示明確訊息並保留草稿', async () => {
    await beginCorrection(
      correctionFetcher(() =>
        Response.json(
          {
            error: {
              code: 'inspection_result.correction_unchanged',
            },
          },
          { status: 422 },
        ),
      ),
    )
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: ' 原註解 ' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    expect(await screen.findByText('內容沒有變動，不需要儲存。')).toBeVisible()
    expect(screen.queryByText(/無法儲存，請稍後再試/)).toBeNull()
    expect(screen.getByLabelText(/^註解/)).toHaveValue(' 原註解 ')
  })
})

it('#1000 更正子集合改變時，錯誤仍綁定原量測欄位', async () => {
  const multiple = structuredClone(completedTable)
  const point = multiple.items[0].points[0]
  point.measurement_fields.push({
    id: 'field-2',
    name: '寬度',
    field_type: 'number',
    unit: 'mm',
  })
  point.result!.measurements.push({
    field_id: 'field-2',
    value: '20',
    unit: 'mm',
  })
  const base = correctionFetcher(() =>
    validationError('/measurements/1/value', 'invalid'),
  )
  await beginCorrection(
    vi.fn(async (input, init) => {
      if (
        String(input).endsWith('/results') &&
        (!init?.method || init.method === 'GET')
      )
        return Response.json(multiple)
      return base(input, init)
    }),
  )
  fireEvent.change(screen.getByLabelText(/長度/), {
    target: { value: '11' },
  })
  fireEvent.change(screen.getByLabelText(/寬度/), {
    target: { value: 'abc' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
  await waitFor(() =>
    expect(screen.getByLabelText(/寬度/)).toHaveAttribute(
      'aria-invalid',
      'true',
    ),
  )
  fireEvent.change(screen.getByLabelText(/長度/), {
    target: { value: '10' },
  })
  expect(screen.getByLabelText(/寬度/)).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(screen.getByLabelText(/寬度/), {
    target: { value: '21' },
  })
  expect(screen.getByLabelText(/寬度/)).toHaveAttribute(
    'aria-invalid',
    'false',
  )
})

it('無變動更正時返回與取消仍可按，不隨儲存鈕停用', async () => {
  await beginCorrection(correctionFetcher(() => Response.json({})))
  const back = screen.getByRole('button', { name: '返回查核結果' })
  const cancel = screen.getByRole('button', { name: '取消' })
  expect(screen.getByRole('button', { name: '儲存更正' })).toBeDisabled()
  expect(back).toBeEnabled()
  expect(cancel).toBeEnabled()
  fireEvent.click(cancel)
  fireEvent.click(screen.getByRole('button', { name: '更正這一項' }))
  expect(screen.getByRole('button', { name: '取消' })).toBeEnabled()
  fireEvent.click(back)
  expect(
    screen.getByRole('button', { name: /^查看結果，檢查項目 \d+：/ }),
  ).toBeVisible()
})

it.each([
  { deferred: false, checkFails: false, refreshFails: false },
  { deferred: true, checkFails: false, refreshFails: false },
  { deferred: false, checkFails: true, refreshFails: false },
  { deferred: false, checkFails: false, refreshFails: true },
  { deferred: false, checkFails: true, refreshFails: true },
])(
  'T24：回預檢，延遲=$deferred，預檢失敗=$checkFails，清單失敗=$refreshFails',
  async ({ deferred, checkFails, refreshFails }) => {
    const origin = { itemId: 'item-1', pointIds: ['point-2'], overview: false }
    const capture = vi.fn()
    const successTable = structuredClone(twoPointTable)
    successTable.items[0].points[1].result = {
      point_id: 'point-2',
      outcome: 'PASS',
      severity: null,
      comment: null,
      na_reason: null,
      measurements: [],
      revision: 1,
      recorded_by: { name_zh: '現場人員', is_me: true },
      updated_at: '2026-12-10T01:00:00Z',
    }
    let saved = false
    let failCheck = checkFails
    let failRefresh = refreshFails
    let releaseRetry: (() => void) | undefined
    let releaseRead: (() => void) | undefined
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/completion-check')) {
          if (saved && failCheck) return Response.json({}, { status: 503 })
          return Response.json({
            ready: saved,
            summary: {
              point_count: 2,
              answered_count: 2,
              pass_count: 2,
              fail_count: 0,
              na_count: 0,
            },
            problems: saved
              ? []
              : [
                  {
                    item_id: 'item-1',
                    point_id: 'point-2',
                    kind: 'photos_insufficient',
                    required: 2,
                    covered: 0,
                  },
                ],
          })
        }
        if (init?.method === 'PUT') {
          saved = true
          return Response.json(successTable.items[0].points[1].result)
        }
        if (saved && failRefresh) return Response.json({}, { status: 503 })
        if (saved && refreshFails)
          await new Promise<void>((resolve) => {
            releaseRetry = resolve
          })
        if (saved && deferred)
          await new Promise<void>((resolve) => {
            releaseRead = resolve
          })
        return Response.json(saved ? successTable : twoPointTable)
      },
    )
    vi.stubGlobal('fetch', wireFieldResultsFetcher(fetcher))
    const coverageAt = (count: number) => ({
      all_points_satisfied: count === 2,
      items: [
        {
          item_id: 'item-1',
          title: '項目',
          overview_count: 0,
          points: [
            {
              id: 'point-2',
              sequence: 2,
              title: '第二項查核',
              min_count: 2,
              photo_count: count,
              missing_count: 2 - count,
              satisfied: count === 2,
            },
          ],
        },
      ],
    })
    const props = {
      task: twoPointTask,
      tableSource: loadResultsTable,
      onCompleted: vi.fn(),
      onUnsavedChange: vi.fn(),
      onCapture: capture,
    }
    const view = render(<FieldResults {...props} coverage={coverageAt(0)} />)
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    fireEvent.click(
      await screen.findByRole('button', { name: '補拍這個檢查項目的照片' }),
    )
    const notice = {
      target: origin,
      originTarget: origin,
      text: '照片已上傳。',
    }
    view.rerender(
      <FieldResults
        {...props}
        coverage={coverageAt(1)}
        photoNotice={notice}
        photos={[fieldPhoto({ point_ids: ['point-2'] })]}
      />,
    )
    expect(screen.queryByRole('button', { name: '再拍一張' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: '拍照' }))
    expect(capture).toHaveBeenCalledTimes(2)
    view.rerender(
      <FieldResults
        {...props}
        coverage={coverageAt(2)}
        photoNotice={{ ...notice }}
        photos={[
          fieldPhoto({ point_ids: ['point-2'] }),
          fieldPhoto({ id: 'photo-2', point_ids: ['point-2'] }),
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '符合' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: '儲存並回完成前檢查',
      }),
    )
    if (deferred) {
      await waitFor(() => expect(releaseRead).toBeDefined())
      await act(async () => releaseRead?.())
    }
    await screen.findByRole('heading', { name: '完成前檢查' })
    if (refreshFails) {
      expect(
        screen.getByText(
          '無法更新結果清單，請重新載入；已儲存的答案不受影響。',
        ),
      ).toBeVisible()
    }
    if (checkFails) {
      expect(
        await screen.findByText('無法取得完成前檢查，請重新載入。'),
      ).toBeVisible()
      expect(screen.getByRole('button', { name: '檢查並完成' })).toBeDisabled()
      expect(screen.queryByText('還有 0 個問題未完成')).toBeNull()
      failCheck = false
      fireEvent.click(
        screen.getByRole('button', { name: '重新載入完成前檢查' }),
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: '檢查並完成' }),
        ).toBeEnabled(),
      )
    }
    if (refreshFails) {
      failRefresh = false
      fireEvent.click(screen.getByRole('button', { name: '重新載入結果清單' }))
      await waitFor(() => expect(releaseRetry).toBeDefined())
      expect(screen.getByRole('heading', { name: '完成前檢查' })).toBeVisible()
      expect(
        screen.getByRole('button', { name: '重新載入結果清單' }),
      ).toBeDisabled()
      await act(async () => releaseRetry?.())
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: '重新載入結果清單' }),
        ).toBeNull(),
      )
      expect(screen.getByRole('heading', { name: '完成前檢查' })).toBeVisible()
      expect(screen.queryByText('尚未填寫')).toBeNull()
    }
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT'),
    ).toHaveLength(1)
    expect(screen.getByRole('button', { name: '檢查並完成' })).toBeEnabled()
  },
)

it('T31：只更正照片註記也要原因，缺漏時不送出', async () => {
  const patch = vi.fn(() => Response.json({}))
  await beginCorrection(correctionFetcher(patch), task, [
    fieldPhoto({ item_id: 'item-1', point_ids: ['point-1'] }),
  ])
  fireEvent.change(screen.getByLabelText('照片註記', { exact: true }), {
    target: { value: '補充照片說明' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
  await waitFor(() => expect(screen.getByLabelText(/更正原因/)).toHaveFocus())
  expect(patch).not.toHaveBeenCalled()
})

describe('#1006 預檢與同文錯誤', () => {
  it.each([true, false])(
    '預檢不同序欄位以 id 定位，缺 id 才退群組：%s',
    async (hasId) => {
      const reordered = structuredClone(table)
      const point = reordered.items[0].points[0]
      point.measurement_fields = [
        {
          id: 'later-id',
          name: '畫面第一欄',
          field_type: 'number',
          unit: 'm',
        },
        {
          id: 'earlier-id',
          name: '已存第一列',
          field_type: 'number',
          unit: 'm',
        },
      ]
      const fetcher = vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/completion-check')
          ? Response.json({
              ready: false,
              problems: [
                {
                  item_id: 'item-1',
                  point_id: 'point-1',
                  kind: 'result_invalid',
                  field: '/measurements/0/value',
                  ...(hasId ? { measurement_field_id: 'earlier-id' } : {}),
                },
              ],
              summary: {},
            })
          : Response.json(reordered),
      )
      renderResults(task, fetcher)
      fireEvent.click(
        await screen.findByRole('button', {
          name: /檢查並完成/,
        }),
      )
      expect(
        await screen.findByText(
          hasId ? /已存第一列需要修正/ : /實測值需要修正/,
        ),
      ).toBeVisible()
      expect(screen.queryByText(/畫面第一欄.*需要修正/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '填寫這個檢查項目' }))
      const group = await screen.findByRole('group', { name: '實測值' })
      await waitFor(() =>
        expect(
          hasId ? within(group).getByLabelText(/已存第一列/) : group,
        ).toHaveFocus(),
      )
      expect(within(group).getByLabelText(/畫面第一欄/)).not.toHaveFocus()
    },
  )

  it('連續同文非欄位錯誤每次都重新捲入並聚焦', async () => {
    const scroll = vi.fn()
    const previousScroll = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    renderResults()
    fireEvent.click(await screen.findByRole('button', { name: /開始作答/ }))
    fireEvent.change(screen.getByLabelText(/長度/), {
      target: { value: '123' },
    })
    const back = screen.getByRole('button', { name: '返回檢查項目清單' })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      back.focus()
      scroll.mockClear()
      fireEvent.click(back)
      const alert = await screen.findByRole('alert')
      await waitFor(() => expect(alert).toHaveFocus())
      expect(scroll.mock.contexts).toContain(alert)
    }
    if (previousScroll) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        previousScroll,
      )
    } else {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    }
  })
})

/** B8（#1042）：現場手機頁套用全系統視覺規則後新增的行為驗收。 */
describe('B8 現場視覺改版（UDS-R23～R39）', () => {
  const failResult = {
    point_id: 'point-1',
    outcome: 'FAIL' as const,
    severity: 'MODERATE' as const,
    comment: '縫隙過大',
    na_reason: null,
    measurements: [{ field_id: 'field-1', value: '3', unit: 'mm' }],
    revision: 1,
    recorded_by: { name_zh: '王小明', is_me: true },
    updated_at: '2026-12-01T00:00:00Z',
  }
  const answeredTable: FieldResultTable = {
    ...table,
    items: [
      {
        ...table.items[0]!,
        points: [{ ...table.items[0]!.points[0]!, result: failResult }],
      },
    ],
  }
  const coverageOf = (count: number) => ({
    all_points_satisfied: count >= 2,
    items: [
      {
        item_id: 'item-1',
        title: '示範檢查表',
        overview_count: 0,
        points: [
          {
            id: 'point-1',
            sequence: 1,
            title: '防火填塞',
            min_count: 2,
            photo_count: count,
            missing_count: Math.max(0, 2 - count),
            satisfied: count >= 2,
          },
        ],
      },
    ],
  })

  it('T29-1：判定標籤在檢查項目標題下方同一列，判定有 ✗ 前綴、嚴重度是中性標籤', async () => {
    renderResults(
      task,
      vi.fn(async () => Response.json(answeredTable)),
      undefined,
      coverageOf(1),
    )
    const heading = await screen.findByRole('heading', { name: '防火填塞' })
    const badges = heading.nextElementSibling as HTMLElement
    expect(badges).toHaveClass('field-result-badges')
    expect(within(badges).getByText('✗ 不符合')).toHaveClass('badge-danger')
    expect(within(badges).getByText('嚴重度：一般')).toHaveClass(
      'badge-neutral',
    )
  })

  it.each([
    [1, '已拍 1 張，需至少 2 張，還差 1 張'],
    [2, '已拍 2 張，需至少 2 張 ✓'],
  ])(
    'T27-1：檢查項目清單的照片張數說法（已拍 %i 張）',
    async (count, text) => {
      renderResults(
        task,
        vi.fn(async () => Response.json(answeredTable)),
        undefined,
        coverageOf(count),
      )
      expect(await screen.findByText(text)).toBeVisible()
      expect(screen.queryByText(/照片 \d+[／/]\d+/)).toBeNull()
    },
  )

  it('T23-1、T24-1：選拍總覽在清單下方且預設收合；總覽頁只有一組拍照｜從相簿選擇', async () => {
    const onCapture = vi.fn()
    renderResults(
      task,
      vi.fn(async () => Response.json(answeredTable)),
      onCapture,
      coverageOf(1),
    )
    const toggle = await screen.findByRole('button', {
      name: /照片總覽（選拍）/,
    })
    const list = screen.getByRole('list')
    expect(
      list.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /整體照片/ })).toBeNull()
    fireEvent.click(toggle)
    // 清單列只留「查看」，拍照入口收到總覽頁，不在清單重複出現。
    expect(screen.queryByRole('button', { name: '拍照' })).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: '查看整體照片，示範檢查表' }),
    )
    await screen.findByRole('heading', { name: /整體照片/ })
    expect(screen.getAllByRole('button', { name: '拍照' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: '從相簿選擇' })).toHaveLength(
      1,
    )
    fireEvent.click(screen.getByRole('button', { name: '從相簿選擇' }))
    expect(onCapture).toHaveBeenCalledWith(
      { itemId: 'item-1', pointIds: [], overview: true },
      'library',
    )
  })

  it('T25-1、UDS-R24：完成確認一句話說完；確認展開時底部列停用並說明原因', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/completion-check')) {
        return Response.json({
          ready: true,
          problems: [],
          summary: {
            point_count: 1,
            answered_count: 1,
            pass_count: 0,
            fail_count: 0,
            na_count: 0,
          },
        })
      }
      return Response.json(answeredTable)
    })
    renderResults(task, fetcher, undefined, coverageOf(2))
    fireEvent.click(await screen.findByRole('button', { name: /檢查並完成/ }))
    await screen.findByRole('heading', { name: '完成前檢查' })
    const finish = screen.getByRole('button', { name: '檢查並完成' })
    expect(finish).toBeEnabled()
    fireEvent.click(finish)
    const box = await screen.findByRole('group', {
      name: '確認完成這張查驗單？',
    })
    expect(box).toHaveTextContent(
      '完成後不能重開，之後只能逐項更正，並會留下紀錄。',
    )
    expect(within(box).getByRole('button', { name: '取消' })).toBeVisible()
    // 底部列留在原處但停用，原因寫在列的上方並以 aria-describedby 關聯。
    const bar = screen.getByRole('group', { name: '完成操作' })
    const barFinish = within(bar).getByRole('button', {
      name: '檢查並完成',
    })
    expect(barFinish).toBeDisabled()
    expect(
      within(bar).getByRole('button', { name: '返回檢查項目清單' }),
    ).toBeDisabled()
    const reason = screen.getByText('請先回答上方的確認')
    expect(barFinish).toHaveAccessibleDescription('請先回答上方的確認')
    expect(
      reason.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(barFinish).toBeEnabled())
  })

  it('UDS-R27：預檢缺項時入口仍可點，最終確認停用並在列上方說明原因', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/completion-check')
        ? Response.json({
            ready: false,
            problems: [
              {
                item_id: 'item-1',
                point_id: 'point-1',
                kind: 'photos_insufficient',
                field: null,
                required: 2,
                covered: 1,
              },
            ],
            summary: {
              point_count: 1,
              answered_count: 1,
              pass_count: 0,
              fail_count: 1,
              na_count: 0,
            },
          })
        : Response.json(answeredTable),
    )
    renderResults(task, fetcher, vi.fn(), coverageOf(1))
    const entry = await screen.findByRole('button', { name: /檢查並完成/ })
    expect(entry).toBeEnabled()
    fireEvent.click(entry)
    await screen.findByRole('heading', { name: '完成前檢查' })
    const finish = screen.getByRole('button', { name: '檢查並完成' })
    expect(finish).toBeDisabled()
    expect(finish).toHaveAccessibleDescription(
      '還有項目沒完成，請先處理上方的缺項。',
    )
    expect(
      screen.getByRole('button', { name: '補拍這個檢查項目的照片' }),
    ).toBeEnabled()
  })

  it('UDS-R34：嚴重度只有三個選項，用選項按鈕組並標示選中', async () => {
    renderResults(
      task,
      vi.fn(async () => Response.json(table)),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不符合' }))
    const group = screen.getByRole('group', { name: /嚴重度/ })
    const options = within(group).getAllByRole('button')
    expect(options.map((option) => option.textContent)).toEqual([
      '輕微',
      '一般',
      '嚴重',
    ])
    expect(
      options.every((o) => o.getAttribute('aria-pressed') === 'false'),
    ).toBe(true)
    fireEvent.click(within(group).getByRole('button', { name: '嚴重' }))
    expect(
      within(group).getByRole('button', { name: '嚴重' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      within(group).getByRole('button', { name: '輕微' }),
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('UDS-R34：完成後的排序是分段篩選，不是下拉', async () => {
    renderResults(
      { ...task, status: 'COMPLETED' } as FieldTaskDetail,
      vi.fn(async () => Response.json(answeredTable)),
    )
    const sort = await screen.findByRole('group', { name: '排序' })
    expect(
      within(sort).getByRole('button', { name: /依檢查項目/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(sort).getByRole('button', { name: '不符合優先' }))
    expect(
      within(sort).getByRole('button', { name: /不符合優先/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('combobox', { name: '排序' })).toBeNull()
  })
})

describe('B8 更正頁捨棄確認（UDS-R24、R27）', () => {
  async function dirtyCorrection() {
    await beginCorrection(correctionFetcher(() => Response.json({})))
    fireEvent.change(screen.getByLabelText(/^註解/), {
      target: { value: '尚未儲存的新註解' },
    })
    const bar = screen.getByRole('group', { name: '更正操作' })
    return {
      bar,
      save: within(bar).getByRole('button', { name: '儲存更正' }),
      cancel: within(bar).getByRole('button', { name: '取消' }),
    }
  }

  it.each([
    ['底部「取消」', () => screen.getByRole('group', { name: '更正操作' })],
    ['頁首「返回查核結果」', () => document.body],
  ])(
    '由%s展開捨棄確認：底部列停用並說明原因，取消後恢復',
    async (_n, root) => {
      const { bar, save, cancel } = await dirtyCorrection()
      expect(save).toBeEnabled()
      fireEvent.click(
        _n === '底部「取消」'
          ? within(root() as HTMLElement).getByRole('button', { name: '取消' })
          : screen.getByRole('button', { name: '返回查核結果' }),
      )
      const box = await screen.findByRole('group', { name: '捨棄這些更正？' })
      expect(bar).toBeVisible()
      expect(save).toBeDisabled()
      expect(cancel).toBeDisabled()
      const reason = screen.getByText('請先回答上方的確認')
      expect(save).toHaveAccessibleDescription('請先回答上方的確認')
      expect(cancel).toHaveAccessibleDescription('請先回答上方的確認')
      expect(
        reason.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
      expect(screen.queryByText('請先回答上方的確認')).toBeNull()
      expect(
        screen.queryByRole('group', { name: '捨棄這些更正？' }),
      ).toBeNull()
      expect(save).toBeEnabled()
      expect(cancel).toBeEnabled()
      expect(screen.getByLabelText(/^註解/)).toHaveValue('尚未儲存的新註解')
    },
  )
})

it.each([
  ['project.closed', '專案已結案'],
  ['project.archived', '專案已封存'],
] as const)(
  '頁面開著時專案被改為 %s：儲存說明狀態與下一步，不說成被別人修改（FEV-R08）',
  async (code, label) => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          return Response.json({ error: { code } }, { status: 409 })
        }
        return Response.json(table)
      },
    )
    renderResults(task, fetcher)
    fireEvent.click(
      await screen.findByRole('button', { name: /^開始作答，檢查項目 \d+：/ }),
    )
    fireEvent.click(screen.getByRole('button', { name: '不適用' }))
    fireEvent.click(screen.getByRole('button', { name: '應查但無法量測' }))
    fireEvent.change(screen.getByLabelText(/不適用原因/), {
      target: { value: '保留我的草稿' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: /儲存並(?:到下一項|檢查完成|回完成前檢查)/,
      }),
    )
    const message = await screen.findByText(new RegExp(`^${label}`))
    expect(message).toHaveTextContent('仍保留在畫面上')
    expect(message).toHaveTextContent('專案經理')
    expect(screen.queryByText(/已被其他人修改/)).toBeNull()
    expect(screen.getByLabelText(/不適用原因/)).toHaveValue('保留我的草稿')
  },
)

it.each(['CLOSED', 'ARCHIVED'] as const)(
  '專案 %s 只能查看進行中任務結果，不提供作答與完成',
  async (state) => {
    renderResults({ ...task, project_lifecycle_state: state })
    await screen.findAllByRole('button', { name: /查看結果/ })
    expect(
      screen.queryByRole('button', {
        name: /開始作答|修改作答|檢查並完成/,
      }),
    ).not.toBeInTheDocument()
  },
)

it.each([true, false])('完成後依報告權限顯示入口：%s', async (allowed) => {
  const saved: FieldResultTable = structuredClone(table)
  saved.items[0]!.points[0]!.result = {
    point_id: 'point-1',
    outcome: 'NA',
    severity: null,
    comment: null,
    na_reason: '示範不適用',
    measurements: [],
    revision: 1,
    recorded_by: { name_zh: '示範人員', is_me: true },
    updated_at: '2026-12-01T00:00:00Z',
  }
  renderResults(
    { ...task, status: 'COMPLETED' } as FieldTaskDetail,
    vi.fn(async (input) =>
      String(input).endsWith('/workflow-summary')
        ? Response.json({
            viewer_permission_codes: allowed ? ['report.generate'] : [],
          })
        : Response.json(saved),
    ),
  )
  await screen.findByRole('heading', { name: '查核結果' })
  if (allowed) {
    expect(
      await screen.findByRole('link', { name: '前往報告' }),
    ).toHaveAttribute('href', '/projects/project-1/reports')
  } else {
    expect(screen.queryByRole('link', { name: '前往報告' })).toBeNull()
  }
})
