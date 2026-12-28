import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fieldApi, sheetsApi, SheetsApiError } from '../sheets'
import metadataFixture from '../sheets/fixtures/sheets.get.response.json'
import * as fieldWorkflowApi from './api'
import { COVERAGE } from './evidence/testFixtures'
import TaskDetail from './TaskDetail'
import { detail, mockApis, mountField } from './FieldPage.testSupport'

const uploadCounts = vi.hoisted(() => ({
  pending: 0,
  uploading: 0,
  failed: 0,
}))
vi.mock('./uploadQueue/UploadQueueProvider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('./uploadQueue/UploadQueueProvider')
  >()),
  useUploadCounts: () => uploadCounts,
}))

beforeEach(() => {
  mockApis()
  uploadCounts.pending = 0
  uploadCounts.uploading = 0
  uploadCounts.failed = 0
})
afterEach(() => vi.restoreAllMocks())

describe('SHT 現場單頁', () => {
  it.each([
    [['inspection_task.manage'], true],
    [['inspection_task.correct'], false],
    [[], false],
  ] as const)('內業入口只採用目前專案權限 %j', async (codes, visible) => {
    vi.spyOn(
      fieldWorkflowApi,
      'fetchFieldWorkflowPermissions',
    ).mockResolvedValue({ viewer_permission_codes: [...codes] })
    const task = detail()
    mountField(<TaskDetail taskId={task.id} />, '/sheets', {
      project_roles: ['engineer'],
    })
    await screen.findByRole('heading', { name: task.name })
    await waitFor(() =>
      expect(
        fieldWorkflowApi.fetchFieldWorkflowPermissions,
      ).toHaveBeenCalledWith(task.project_id),
    )
    if (visible) {
      expect(
        await screen.findByRole('link', {
          name: '在專案中開啟這張單',
        }),
      ).toHaveAttribute(
        'href',
        `/projects/${task.project_id}/sheets/${task.id}`,
      )
    } else {
      expect(
        screen.queryByRole('link', {
          name: '在專案中開啟這張單',
        }),
      ).not.toBeInTheDocument()
    }
  })

  it.each(['ACTIVE', 'CLOSED', 'ARCHIVED'] as const)(
    '%s 專案的內業入口符合生命週期',
    async (lifecycle) => {
      vi.spyOn(
        fieldWorkflowApi,
        'fetchFieldWorkflowPermissions',
      ).mockResolvedValue({
        viewer_permission_codes: ['inspection_task.manage'],
      })
      const task = detail({ project_lifecycle_state: lifecycle })
      vi.mocked(fieldApi.get).mockResolvedValue(task)
      mountField(<TaskDetail taskId={task.id} />, '/sheets', {
        project_roles: ['engineer'],
      })
      await screen.findByRole('heading', { name: task.name })
      await waitFor(() =>
        expect(
          fieldWorkflowApi.fetchFieldWorkflowPermissions,
        ).toHaveBeenCalled(),
      )
      if (lifecycle === 'ACTIVE') {
        expect(
          await screen.findByRole('link', {
            name: '在專案中開啟這張單',
          }),
        ).toBeInTheDocument()
      } else {
        await waitFor(() =>
          expect(
            screen.queryByRole('link', {
              name: '在專案中開啟這張單',
            }),
          ).not.toBeInTheDocument(),
        )
      }
    },
  )

  it('完成單重訪不再顯示剛完成通知，保留一次更正說明', async () => {
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'COMPLETED',
        allowed_actions: [],
      }),
    )
    mountField(<TaskDetail taskId={detail().id} />)
    await screen.findByText('弄錯了？')
    expect(
      screen.queryByText('查驗已完成，可以在這裡查看結果。'),
    ).not.toBeInTheDocument()
    expect(screen.getAllByText('弄錯了？')).toHaveLength(1)
    expect(screen.queryByText('這是')).not.toBeInTheDocument()
  })

  it('待填單只有 start 動作時也有開始入口', async () => {
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'PENDING',
        allowed_actions: ['start'],
      }),
    )
    mountField(<TaskDetail taskId={detail().id} />)
    expect(
      await screen.findByRole('button', { name: '開始填寫' }),
    ).toBeEnabled()
  })

  it('呈現新契約與快照順序，返回不遺失條件', async () => {
    const task = detail({
      inspection_type: 'BUILD',
      zone: {
        id: 'demo-zone',
        name: '4F 屋頂',
        kind: 'ZONE',
        floor: '4F',
        is_active: true,
      },
      progress: { ...detail().progress, fail_count: 0 },
      points: detail().points.map((point, index) => {
        if (index === 0 && point.result)
          return {
            ...point,
            result: { ...point.result, outcome: 'PASS', severity: null },
          }
        if (index !== 1) return point
        return {
          ...point,
          draft: {
            point_id: point.point_id,
            version: 1,
            outcome: 'FAIL',
            severity: null,
            comment: 'DEMO 尚缺嚴重度',
            na_kind: null,
            na_reason: null,
            measurements: [],
            saved_by: { id: 'demo-user', name_zh: 'DEMO 查核員' },
            updated_at: '2026-12-26T00:00:00Z',
          },
        }
      }),
    })
    const metadata = structuredClone(
      metadataFixture as Awaited<ReturnType<typeof sheetsApi.get>>,
    )
    metadata.inspection_type = 'BUILD'
    metadata.phase = 'DURING'
    vi.mocked(sheetsApi.get).mockResolvedValue(metadata)
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    const { router } = mountField(
      <TaskDetail taskId={task.id} />,
      `/sheets/${detail().id}?floor=3F&view=INCOMPLETE&q=DEMO`,
    )
    await screen.findByRole('heading', { name: 'DEMO 查驗單', level: 1 })
    expect(screen.getByText('現在：').parentElement).toHaveTextContent(
      '已填 2/5 項',
    )
    expect(screen.getByText('現在：').parentElement).toHaveTextContent(
      '1 項不符合',
    )
    expect(screen.getByText('派給')).toBeInTheDocument()
    expect(screen.getByText('檢查表')).toBeInTheDocument()
    expect(screen.getByText('查驗時機')).toBeInTheDocument()
    expect(screen.getByText('施工')).toBeInTheDocument()
    expect(screen.getByText('空調系統')).toBeInTheDocument()
    expect(screen.queryByText('詳細資料')).not.toBeInTheDocument()
    expect(screen.queryByText('進貨數量')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('更多資料'))
    expect(screen.getByText('預定完成日')).toBeVisible()
    fireEvent.click(screen.getByText('更多資料'))
    expect(screen.getByRole('list', { name: '檢查項目' })).toHaveTextContent(
      '標準：≤ 3 m',
    )
    expect(screen.getByText(/備註：吊架間距超過規定/)).toBeInTheDocument()
    expect(screen.queryByText('這是')).not.toBeInTheDocument()
    expect(screen.queryByText('弄錯了？')).not.toBeInTheDocument()
    const status = screen.getByText('現在：').closest('p')!
    const tabs = screen.getByRole('tablist', { name: '查驗單分頁' })
    expect(
      status.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      status.nextElementSibling?.classList.contains('sheet-detail-tabs'),
    ).toBe(true)
    expect(
      screen.getByRole('tablist', { name: '查驗單分頁' }),
    ).toHaveTextContent('項目（5）照片缺失與處置（0）紀錄')
    const items = screen.getByRole('list', { name: '檢查項目' })
    expect(items.querySelectorAll('a')[0].textContent).toContain('吊架間距')
    fireEvent.click(screen.getByRole('link', { name: '返回我的查驗單' }))
    expect(router.state.location.pathname).toBe('/sheets')
    expect(router.state.location.search).toBe(
      '?floor=3F&view=INCOMPLETE&q=DEMO',
    )
  })

  it('無位置補充不顯示空列並保留可讀位置', async () => {
    const task = detail({
      zone: null,
      location_text: null,
      status: 'IN_PROGRESS',
    })
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    mountField(<TaskDetail taskId={task.id} />)
    await screen.findByRole('heading', { name: task.name })
    expect(screen.getByText('未指定位置')).toBeInTheDocument()
    expect(screen.queryByText('位置補充')).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/null|undefined/)
  })

  it('沒有其他基本資料時不顯示更多資料標題', async () => {
    const task = detail({
      project_name: '',
      location_text: null,
      due_date: null,
      assignee: null,
      inspection_date: null,
      proxy_entry: false,
    })
    const metadata = structuredClone(
      metadataFixture as Awaited<ReturnType<typeof sheetsApi.get>>,
    )
    metadata.phase = null
    metadata.intake = null
    metadata.batch = null
    metadata.test = null
    metadata.completed_by_user = null
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    vi.mocked(sheetsApi.get).mockResolvedValue(metadata)
    mountField(<TaskDetail taskId={task.id} />)
    await screen.findByRole('heading', { name: task.name })
    expect(screen.queryByText('更多資料')).not.toBeInTheDocument()
  })

  it('空答案草稿不沿用舊 FAIL 結果作為單頁不符合數', async () => {
    const original = detail()
    const point = original.points[0]!
    const task = detail({
      points: [
        {
          ...point,
          result: { ...point.result!, outcome: 'FAIL', severity: 'MODERATE' },
          draft: {
            point_id: point.point_id,
            version: 2,
            outcome: null,
            severity: null,
            comment: '正在重填，尚未選判定',
            na_kind: null,
            na_reason: null,
            measurements: [],
            saved_by: { id: 'demo-user', name_zh: 'DEMO 查核員' },
            updated_at: '2026-12-26T00:00:00Z',
          },
        },
      ],
      progress: {
        ...original.progress,
        point_count: 1,
        complete_count: 0,
        fail_count: 1,
      },
    })
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    mountField(<TaskDetail taskId={task.id} />)

    const now = await screen.findByText('現在：')
    expect(now.parentElement).toHaveTextContent('已填 0/1 項')
    expect(now.parentElement).not.toHaveTextContent('不符合')
  })

  it('詳情錯誤可原地重抓並清除錯誤', async () => {
    const task = detail()
    vi.mocked(fieldApi.get)
      .mockRejectedValueOnce(new SheetsApiError(500))
      .mockResolvedValue(task)
    mountField(<TaskDetail taskId={task.id} />)
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    await screen.findByRole('heading', { name: task.name })
    expect(fieldApi.get).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByText('無法載入查驗單，請再試一次。'),
    ).not.toBeInTheDocument()
  })

  it('無標準快照不顯示標準標籤', async () => {
    const task = detail()
    task.points[0].numeric_standard = null
    task.points[0].text_standard = null
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    mountField(<TaskDetail taskId={task.id} />)
    const items = await screen.findByRole('list', { name: '檢查項目' })
    expect(
      within(items.querySelectorAll('li')[0]!).queryByText(/標準：/),
    ).not.toBeInTheDocument()
  })

  it.each([
    [['evidence.manage'], true],
    [[], false],
  ])('內業照片編修入口依權限顯示', async (codes, visible) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      return url.endsWith('/evidence')
        ? Response.json({ ...COVERAGE, all_points_satisfied: true })
        : Response.json({ items: [], next_cursor: null })
    })
    vi.spyOn(
      fieldWorkflowApi,
      'fetchFieldWorkflowPermissions',
    ).mockResolvedValue({ viewer_permission_codes: codes as string[] })
    mountField(<TaskDetail taskId={detail().id} />)

    fireEvent.click(await screen.findByRole('tab', { name: '照片' }))
    const linkName = '內業照片編修與原圖對照'
    if (visible) {
      expect(await screen.findByRole('link', { name: linkName })).toBeVisible()
    } else {
      await waitFor(() =>
        expect(screen.queryByRole('link', { name: linkName })).toBeNull(),
      )
    }
  })

  it.each([
    ['COMPLETED', 1, '已查完，缺失待處理'],
    ['COMPLETED', 0, '已完成'],
    ['IN_PROGRESS', 1, '進行中'],
  ] as const)(
    '狀態徽章 %s/open=%s 顯示 %s 並位於標題後',
    async (status, open, label) => {
      const task = detail({
        status,
        deficiency: { ...detail().deficiency, open },
      })
      vi.mocked(fieldApi.get).mockResolvedValue(task)
      mountField(<TaskDetail taskId={task.id} />)
      const heading = await screen.findByRole('heading', { name: task.name })
      const header = heading.parentElement!
      const badge = within(header).getByText(label)
      expect(
        heading.compareDocumentPosition(badge) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      if (status === 'IN_PROGRESS') {
        expect(within(header).queryByText('有缺失')).not.toBeInTheDocument()
      }
    },
  )

  it('完成紀錄只採用本單查核人，單側標準不輸出 null', async () => {
    const task = detail({
      status: 'COMPLETED',
      actual_inspector: 'DEMO 本單查核員',
    })
    vi.mocked(fieldApi.get).mockResolvedValue(task)
    const metadata = (
      await import('../sheets/fixtures/sheets.get.response.json')
    ).default
    const { sheetsApi } = await import('../sheets')
    vi.mocked(sheetsApi.get).mockResolvedValue({
      ...metadata,
      completed_by_user: { id: 'other', name_zh: 'DEMO 其他來源' },
    } as Awaited<ReturnType<typeof sheetsApi.get>>)
    mountField(<TaskDetail taskId={task.id} />)
    await screen.findByRole('heading', { name: task.name })
    expect(screen.getByText('DEMO 本單查核員')).toBeInTheDocument()
    expect(screen.queryByText('DEMO 其他來源')).not.toBeInTheDocument()
    expect(screen.getByText('標準：≤ 3 m')).not.toHaveTextContent('null')
  })

  it.each(['condition', 'range_form'] as const)(
    '未知數值標準 %s 顯示可讀提示',
    async (key) => {
      const task = detail()
      const numeric = task.points[0].numeric_standard!
      numeric[key] = 'unknown'
      vi.mocked(fieldApi.get).mockResolvedValue(task)
      mountField(<TaskDetail taskId={task.id} />)
      await screen.findByText('標準：標準資料格式無法顯示')
    },
  )

  it.each([
    ['PENDING', ['start'], 0, '從第一個沒填齊的項目接著填'],
    ['IN_PROGRESS', ['fill'], 0, '從第一個沒填齊的項目接著填'],
    ['COMPLETED', [], 2, '有 2 項缺失，先登記處理'],
    ['COMPLETED', [], 0, '查看檢查項目'],
    ['PENDING', [], 0, '查看檢查項目'],
    ['DRAFT', [], 0, '在專案中派出這張單'],
  ] as const)(
    '下一步依 %s 狀態與未改善數給出動作',
    async (status, actions, open, next) => {
      const task = detail({
        status,
        allowed_actions: [...actions],
        deficiency: { total: open, open },
      })
      vi.mocked(fieldApi.get).mockResolvedValue(task)
      mountField(<TaskDetail taskId={task.id} />)
      const label = await screen.findByText('下一步：')
      expect(label.parentElement).toHaveTextContent(next)
    },
  )

  it('作廢單說明原因，不提供填寫', async () => {
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'CANCELLED',
        allowed_actions: [],
        cancelled: {
          reason: 'DEMO 重複開單',
          from_status: 'PENDING',
          by: { id: 'demo-user', name_zh: 'DEMO 查核員' },
          at: '2026-12-25T00:00:00Z',
        },
      }),
    )
    mountField(<TaskDetail taskId={detail().id} />)
    await screen.findByText(/已作廢，不用填了/)
    expect(screen.getByText(/DEMO 重複開單/)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /填寫/ }),
    ).not.toBeInTheDocument()
  })

  it.each(['pending', 'uploading', 'failed'] as const)(
    '照片佇列 %s 非零時不顯示已暫存',
    async (state) => {
      uploadCounts[state] = 1
      vi.mocked(fieldApi.get).mockResolvedValue(
        detail({
          status: 'IN_PROGRESS',
          progress: { ...detail().progress, draft_count: 1 },
        }),
      )
      mountField(<TaskDetail taskId={detail().id} />)
      expect(
        await screen.findByText(/還有 1 張照片未上傳/),
      ).toBeInTheDocument()
      expect(screen.queryByText(/已暫存/)).not.toBeInTheDocument()
      expect(screen.getByText(/草稿還沒填齊，照片尚未傳完/)).toHaveTextContent(
        '待廠商補證明文件',
      )
    },
  )

  it('佇列清空後草稿仍在項目列，不重複顯示草稿通知', async () => {
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        progress: { ...detail().progress, draft_count: 1 },
      }),
    )
    mountField(<TaskDetail taskId={detail().id} />)
    await screen.findByText('現在：')
    expect(screen.getByText('現在：').parentElement).toHaveTextContent(
      '已填 2/5 項，2 項不符合',
    )
    expect(screen.queryByText(/已暫存，還要補/)).not.toBeInTheDocument()
    expect(screen.getByText(/已暫存，還沒填齊/)).toHaveTextContent(
      '待廠商補證明文件',
    )
    expect(screen.getAllByText(/待廠商補證明文件/)).toHaveLength(1)
    expect(screen.getByText(/已選判定：/)).toBeVisible()
    expect(screen.queryByText(/照片未上傳/)).not.toBeInTheDocument()
  })

  it.each(['CLOSED', 'ARCHIVED'] as const)(
    '完成與%s頁保留內容、沒有寫入操作',
    async (lifecycle) => {
      vi.mocked(fieldApi.get).mockResolvedValue(
        detail({
          status: 'COMPLETED',
          allowed_actions: [],
          project_lifecycle_state: lifecycle,
        }),
      )
      mountField(<TaskDetail taskId={detail().id} />)
      await screen.findByText(
        lifecycle === 'CLOSED' ? '專案已結案' : '專案已封存',
      )
      expect(
        screen.getByText(/專案經理、跨專案管理者或系統管理員可在專案概況恢復/),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('list', { name: '檢查項目' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /填寫/ }),
      ).not.toBeInTheDocument()
    },
  )

  it.each([401, 403, 404, 422, 500])(
    '詳情失敗 %s 有返回出路且不顯示舊內容',
    async (status) => {
      vi.mocked(fieldApi.get).mockRejectedValue(new SheetsApiError(status))
      const { router } = mountField(<TaskDetail taskId={detail().id} />)
      if (status === 401) {
        await waitFor(() =>
          expect(router.state.location.pathname).toBe('/login'),
        )
        return
      }
      await waitFor(() => expect(fieldApi.get).toHaveBeenCalled())
      expect(
        screen.getByRole('link', { name: '返回我的查驗單' }),
      ).toBeInTheDocument()
      await waitFor(() =>
        expect(screen.queryByText('正在載入查驗單…')).not.toBeInTheDocument(),
      )
      expect(
        screen.queryByRole('heading', { name: 'DEMO 查驗單' }),
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '重新載入' }) !== null).toBe(
        status === 500,
      )
      if (status === 404 || status === 422) {
        expect(
          screen.getByRole('heading', { name: '找不到這張單' }),
        ).toBeVisible()
        expect(
          screen.getByRole('link', { name: '前往我的首頁' }),
        ).toHaveAttribute('href', '/sheets')
      }
    },
  )
})
