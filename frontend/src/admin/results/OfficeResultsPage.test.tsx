import { ProjectLifecycleContext } from '../projectHome/ProjectSectionShell'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { useUnsavedNavigationGuard } from '../../ui/navigation'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { HttpError } from '../../http'
import { deferred } from '../../testing/submitGuard'
import type { InspectionTask } from '../planning/api'
import { OfficeResultsPage } from './OfficeResultsPage'
import { CorrectionHistory, ResultPhotos } from './ResultHistory'
import * as api from './api'
import { listOfficePhotos } from '../evidence/api'
import { STATUS_BADGES } from '../../ui/statusBadge'
import { ResultBadges, TaskResultSummary } from './ResultBadges'

vi.mock('./api', () => ({
  getResults: vi.fn(),
  readHistory: vi.fn(),
  correctResult: vi.fn(),
  registerFollowUp: vi.fn(),
  uploadFollowUpPhoto: vi.fn(),
  FollowUpPhotoError: class extends Error {},
}))
vi.mock('../evidence/api', () => ({ listOfficePhotos: vi.fn() }))

const fail: api.Result = {
  point_id: 'fail',
  outcome: 'FAIL',
  severity: 'MODERATE',
  comment: '固定不完整',
  na_reason: null,
  measurements: [],
  revision: 1,
  recorded_by: { name_zh: '檢查員', is_me: false },
  updated_at: '2026-12-01T01:00:00Z',
  voided_at: null,
  void_reason: null,
  follow_up: { status: 'OPEN', count: 0, latest: null },
}
const pass: api.Result = {
  ...fail,
  point_id: 'pass',
  outcome: 'PASS',
  severity: null,
  comment: null,
  follow_up: null,
}
const sheet: api.ResultSheet = {
  has_defects: true,
  items: [
    {
      item_id: 'item',
      title: '吊架',
      item_status: 'COMPLETED',
      needs_reinspection: false,
      points: [
        {
          point_id: 'pass',
          sequence: 1,
          title: '位置',
          measurement_fields: [],
          result: pass,
        },
        {
          point_id: 'fail',
          sequence: 2,
          title: '固定',
          measurement_fields: [],
          result: fail,
        },
      ],
    },
  ],
}
const task = {
  id: 'task',
  name: '機電查核',
  status: 'COMPLETED',
  items: [],
} as unknown as InspectionTask

function ResultsHarness(
  props: Omit<
    Parameters<typeof OfficeResultsPage>[0],
    'navigationGuard' | 'onDirtyChange'
  >,
) {
  const [dirty, setDirty] = useState(false)
  const guard = useUnsavedNavigationGuard(dirty)
  return (
    <OfficeResultsPage
      {...props}
      navigationGuard={guard}
      onDirtyChange={setDirty}
    />
  )
}

function show(
  options: Partial<Parameters<typeof OfficeResultsPage>[0]> = {},
  lifecycle: 'ACTIVE' | 'CLOSED' | 'ARCHIVED' = 'ACTIVE',
) {
  return render(
    <DataMemoryRouter>
      <ProjectLifecycleContext.Provider value={lifecycle}>
        <ResultsHarness
          task={task}
          projectName="示範工程"
          taskPath="/task"
          canRead
          canFollowUp
          canCorrect
          canReadHistory
          canReadPhotos={false}
          {...options}
        />
      </ProjectLifecycleContext.Provider>
    </DataMemoryRouter>,
  )
}
async function openFail() {
  fireEvent.click(await screen.findByRole('button', { name: /項次 2：固定/ }))
}
async function openFollowUp() {
  await openFail()
  fireEvent.click(screen.getByRole('button', { name: '登記改善複查' }))
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  vi.mocked(api.getResults).mockResolvedValue(structuredClone(sheet))
  vi.mocked(api.readHistory).mockResolvedValue([])
  vi.mocked(api.registerFollowUp).mockResolvedValue({})
  vi.mocked(api.uploadFollowUpPhoto).mockResolvedValue({ id: 'photo' })
  vi.mocked(listOfficePhotos).mockResolvedValue({
    items: [],
    next_cursor: null,
  })
})

describe('內業結果 CMV-AC24、AC30、AC31、AC33', () => {
  it.each(['PASS', 'FAIL', 'NA'] as const)(
    '項次 %s 判定沿用唯一徽章表',
    (outcome) => {
      render(<ResultBadges result={{ ...pass, outcome }} />)
      const badge = screen.getByText(STATUS_BADGES[outcome].label)
      expect(badge).toHaveClass(`badge-${STATUS_BADGES[outcome].variant}`)
    },
  )

  it('照片標籤顯示真實拍攝時間與註記，不以後上傳時間代替', () => {
    const captured = '2026-11-29T01:00:00Z'
    const uploaded = '2026-12-01T01:00:00Z'
    const { rerender } = render(
      <ResultPhotos
        taskId="task-1"
        title="現場照片"
        photos={[
          {
            id: 'photo-1',
            caption: '合成註記',
            captured_at: captured,
            uploaded_at: uploaded,
          },
        ]}
      />,
    )
    expect(screen.getByText(/拍攝時間：/)).toHaveTextContent(
      new Date(captured)
        .toLocaleString('zh-TW', { hour12: false })
        .replace(/\s+/g, ' '),
    )
    expect(screen.getByText('註記：合成註記')).toBeVisible()
    rerender(
      <ResultPhotos
        taskId="task-1"
        title="現場照片"
        photos={[
          {
            id: 'photo-1',
            caption: null,
            uploaded_at: uploaded,
          },
        ]}
      />,
    )
    expect(screen.getByText(/拍攝時間：/)).toHaveTextContent('未提供拍攝時間')
    expect(screen.getByText('註記：未填寫')).toBeVisible()
    expect(screen.getByText(/拍攝時間：/)).not.toHaveTextContent(
      new Date(uploaded)
        .toLocaleString('zh-TW', { hour12: false })
        .replace(/\s+/g, ' '),
    )
  })

  it('照片與原圖連結遵循非空部署前綴（DPL-R09）', () => {
    const basePath = document.createElement('meta')
    basePath.name = 'inspectflow-base-path'
    basePath.content = '/inspectflow'
    document.head.append(basePath)

    try {
      render(
        <ResultPhotos
          taskId="task-1"
          title="現場照片"
          photos={[
            {
              id: 'photo-1',
              caption: null,
              uploaded_at: '2026-12-01T01:00:00Z',
            },
          ]}
        />,
      )

      const image = screen.getByRole('img', { name: '現場照片 1' })
      expect(image).toHaveAttribute(
        'src',
        '/inspectflow/api/v1/inspection-tasks/task-1/' +
          'photos/photo-1/image?variant=field' +
          '&v=2026-12-01T01%3A00%3A00Z&max_edge=1000',
      )
      expect(image.closest('a')).toHaveAttribute(
        'href',
        '/inspectflow/api/v1/inspection-tasks/task-1/' +
          'photos/photo-1/image?variant=field&v=2026-12-01T01%3A00%3A00Z',
      )
    } finally {
      basePath.remove()
    }
  })

  it('沒有讀取權時不發結果、歷程或照片請求', () => {
    show({ canRead: false, canReadPhotos: true })
    expect(screen.getByText('無權限查看結果')).toBeInTheDocument()
    expect(api.getResults).not.toHaveBeenCalled()
    expect(api.readHistory).not.toHaveBeenCalled()
    expect(listOfficePhotos).not.toHaveBeenCalled()
  })

  it('CMV-R16：讀不到歷史的人仍看得到結果，且不請求也不顯示歷史', async () => {
    // 後端對查閱人員回 403；畫面若仍發請求，結果會被拖累。
    vi.mocked(api.readHistory).mockRejectedValue(
      new HttpError(403, '沒有權限'),
    )
    show({ canReadHistory: false, canFollowUp: false, canCorrect: false })
    await screen.findByRole('button', { name: /項次 2：固定/ })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(api.readHistory).not.toHaveBeenCalled()
    expect(screen.queryByText('更正紀錄')).toBeNull()
    expect(screen.queryByText('作廢的舊結果（已作廢）')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /項次 1：位置/ }))
    expect(screen.getByRole('heading', { name: /項次 1/ })).toBeVisible()
    expect(screen.queryByText('更正紀錄')).toBeNull()
    expect(screen.queryByRole('button', { name: '更正結果' })).toBeNull()
    expect(api.readHistory).not.toHaveBeenCalled()
  })

  it('讀不到歷史的人開舊任務，仍說明沒有逐項結果', async () => {
    const legacy = structuredClone(sheet)
    legacy.has_defects = false
    for (const item of legacy.items) {
      for (const point of item.points) point.result = null
    }
    vi.mocked(api.getResults).mockResolvedValue(legacy)
    show({ canReadHistory: false })
    expect(await screen.findByText(/此任務於逐項結果上線前完成/)).toBeVisible()
  })

  it('標準變更待補查時，不叫讀不到歷史的人去看舊結果', async () => {
    const current = structuredClone(sheet)
    current.items[0].needs_reinspection = true
    current.items[0].points[1].result = null
    vi.mocked(api.getResults).mockResolvedValue(current)
    show({
      canReadHistory: false,
      task: { ...task, status: 'IN_PROGRESS' },
    })
    await openFail()
    expect(screen.getByText(/標準已變更，等待現場補查/)).toBeVisible()
    expect(screen.queryByText(/作廢的舊結果/)).toBeNull()
  })

  it.each(['/voided-results', '/corrections'])(
    '%s 載入失敗只影響歷史區塊，重新載入後恢復',
    async (failing) => {
      let broken = true
      vi.mocked(api.readHistory).mockImplementation(async (path) => {
        if (broken && path.endsWith(failing)) throw new Error('offline')
        return []
      })
      show()
      expect(
        await screen.findByText(/作廢與更正紀錄載入失敗/),
      ).toBeInTheDocument()
      // 結果與操作不受歷史影響。
      expect(screen.queryByText(/結果載入失敗/)).toBeNull()
      expect(screen.getByRole('button', { name: /項次 1/ })).toBeVisible()
      // 讀不到時不能說「尚無更正紀錄」。
      expect(screen.queryByText('尚無更正紀錄。')).toBeNull()
      // 背景載入失敗不搶焦點（UDS-R18）。
      expect(screen.getByRole('alert')).not.toHaveFocus()

      await openFail()
      expect(screen.getByText(/作廢與更正紀錄載入失敗/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '更正結果' })).toBeVisible()

      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
      // 主動重試又失敗，要讓人知道剛才那次有結果。
      await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())

      broken = false
      fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
      expect(await screen.findByText('更正紀錄')).toBeInTheDocument()
      expect(screen.queryByText(/作廢與更正紀錄載入失敗/)).toBeNull()
      // 只重讀歷史，不重讀結果。
      expect(api.getResults).toHaveBeenCalledTimes(1)
    },
  )

  it('歷史還在載入時先顯示結果，不說沒有更正紀錄', async () => {
    vi.mocked(api.readHistory).mockReturnValue(new Promise(() => {}))
    show()
    await screen.findByRole('button', { name: /項次 2：固定/ })
    expect(screen.getByText('載入作廢與更正紀錄中…')).toBeVisible()
    expect(screen.queryByText('尚無更正紀錄。')).toBeNull()
  })

  it('舊任務顯示說明，不顯示空篩選表', async () => {
    // 舊任務仍有快照項次，真 API 只讓每個 result 保持 null。
    const legacy = structuredClone(sheet)
    legacy.has_defects = false
    for (const item of legacy.items) {
      for (const point of item.points) point.result = null
    }
    vi.mocked(api.getResults).mockResolvedValue(legacy)
    show()
    expect(
      await screen.findByText(/此任務於逐項結果上線前完成/),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('結果篩選')).not.toBeInTheDocument()
  })

  it('依項目分組，篩選與排序只處理有效結果並記憶選擇', async () => {
    show()
    await screen.findByLabelText('排序')
    fireEvent.change(screen.getByLabelText('排序'), {
      target: { value: 'issues' },
    })
    const group = screen.getByRole('heading', { name: '吊架' }).parentElement!
    expect(within(group).getAllByRole('button')[0]).toHaveTextContent('固定')
    expect(localStorage.getItem('admin-results-sort')).toBe('issues')
    fireEvent.change(screen.getByLabelText('結果篩選'), {
      target: { value: 'issues' },
    })
    expect(screen.queryByRole('button', { name: /項次 1/ })).toBeNull()
    expect(screen.getByRole('button', { name: /項次 2/ })).toBeInTheDocument()
    expect(listOfficePhotos).not.toHaveBeenCalled()
  })

  it('複查缺說明就近顯示錯誤並聚焦，已改善未附照片也被擋', async () => {
    show()
    await openFollowUp()
    fireEvent.change(screen.getByLabelText('複查結果（必填）'), {
      target: { value: 'IMPROVED' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存複查' }))
    await waitFor(() =>
      expect(screen.getByLabelText('說明（必填）')).toHaveFocus(),
    )
    expect(
      screen.getByText('已改善必須附至少一張改善照片。'),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('說明（必填）'), {
      target: { value: '已補強' },
    })
    // 輸入清除說明錯誤時，不能因另一個照片錯誤而移走焦點。
    expect(screen.getByLabelText('說明（必填）')).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: '儲存複查' }))
    await waitFor(() =>
      expect(screen.getByLabelText(/改善照片（已改善/)).toHaveFocus(),
    )
    expect(api.registerFollowUp).not.toHaveBeenCalled()
  })

  it('離開草稿先確認且隱藏原操作列，留在登記頁為主要按鈕', async () => {
    show()
    await openFollowUp()
    fireEvent.change(screen.getByLabelText('說明（必填）'), {
      target: { value: '草稿' },
    })
    fireEvent.click(screen.getByRole('button', { name: '放棄登記' }))
    expect(screen.queryByRole('button', { name: '儲存複查' })).toBeNull()
    const stay = screen.getByRole('button', { name: '留在登記頁' })
    await waitFor(() => expect(stay).toHaveFocus())
    fireEvent.click(stay)
    expect(screen.getByLabelText('說明（必填）')).toHaveValue('草稿')
    expect(screen.getByRole('button', { name: '儲存複查' })).toBeVisible()
  })

  it('照片先上傳後登記，失敗重試沿用已上傳識別並成功讀回', async () => {
    const pending =
      deferred<Awaited<ReturnType<typeof api.registerFollowUp>>>()
    vi.mocked(api.registerFollowUp).mockReturnValueOnce(pending.promise)
    show()
    await openFollowUp()
    fireEvent.change(screen.getByLabelText('複查結果（必填）'), {
      target: { value: 'IMPROVED' },
    })
    fireEvent.change(screen.getByLabelText('說明（必填）'), {
      target: { value: '已補強' },
    })
    fireEvent.change(screen.getByLabelText(/改善照片（已改善/), {
      target: { files: [new File(['photo'], 'repair.jpg')] },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存複查' }))
    await waitFor(() => expect(api.registerFollowUp).toHaveBeenCalled())
    const note = screen.getByLabelText('說明（必填）')
    await act(async () => pending.reject(new Error('network')))
    await screen.findByText(/儲存失敗/)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    expect(note).toHaveValue('已補強')
    expect(api.registerFollowUp).toHaveBeenCalledWith('task', 'fail', {
      outcome: 'IMPROVED',
      note: '已補強',
      photo_ids: ['photo'],
    })
    const updated = structuredClone(sheet)
    updated.items[0].points[1].result!.follow_up!.status = 'IMPROVED'
    vi.mocked(api.getResults).mockResolvedValue(updated)
    fireEvent.click(screen.getByRole('button', { name: '儲存複查' }))
    expect(await screen.findByText('已儲存複查。')).toBeInTheDocument()
    expect(
      await screen.findByText('不符合 1 項，已改善 1／1'),
    ).toBeInTheDocument()
    expect(api.uploadFollowUpPhoto).toHaveBeenCalledTimes(1)
  })

  it('後端 422 note 欄位錯誤對應說明並聚焦', async () => {
    const error = new HttpError(422)
    error.fields = [{ path: '/note', code: 'field.too_long' }]
    vi.mocked(api.registerFollowUp).mockRejectedValue(error)
    show()
    await openFollowUp()
    fireEvent.change(screen.getByLabelText('複查結果（必填）'), {
      target: { value: 'NOT_IMPROVED' },
    })
    fireEvent.change(screen.getByLabelText('說明（必填）'), {
      target: { value: '尚未完成' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存複查' }))
    await screen.findByText('輸入內容太長。')
    await waitFor(() =>
      expect(screen.getByLabelText('說明（必填）')).toHaveFocus(),
    )
  })

  it.each([
    ['follow', { canFollowUp: false }, '登記改善複查'],
    ['correct', { canCorrect: false }, '更正結果'],
    [
      'closed-permissions',
      { canFollowUp: false, canCorrect: false },
      '登記改善複查',
    ],
    [
      'in-progress',
      { task: { ...task, status: 'IN_PROGRESS' as const } },
      '登記改善複查',
    ],
  ])('%s 權限或狀態不允許時隱藏寫入入口', async (_, props, label) => {
    show(props)
    await openFail()
    expect(screen.queryByRole('button', { name: label })).toBeNull()
  })

  it('更正與登記為分開入口，僅帶版本與允許的更正欄位', async () => {
    show()
    await openFail()
    fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
    fireEvent.change(screen.getByLabelText('註解'), {
      target: { value: '更新說明' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依紀錄複核' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    await screen.findByText('已儲存更正。')
    expect(api.correctResult).toHaveBeenCalledWith('task', 'fail', {
      expected_revision: 1,
      comment: '更新說明',
      measurements: [],
      reason: '依紀錄複核',
    })
    expect(api.registerFollowUp).not.toHaveBeenCalled()
  })

  it('更正紀錄採後端原檢查人旗標與更正者快照', async () => {
    vi.mocked(api.readHistory).mockImplementation(async (path) =>
      path.endsWith('/corrections')
        ? [
            {
              id: 'correction',
              target_id: 'fail',
              target_type: 'RESULT',
              before: { comment: '原說明' },
              after: { comment: '更新說明' },
              corrected_by: { name_zh: '檢查員', company_name: '示範公司' },
              is_original_inspector: false,
              reason: '補充',
              corrected_at: '2026-12-01T02:00:00Z',
            },
          ]
        : [],
    )
    show()
    await openFail()
    fireEvent.click(screen.getByText('更正紀錄'))
    expect(screen.getByText('是否為原檢查人：否')).toBeVisible()
    expect(screen.getByText('更正者：檢查員／示範公司')).toBeVisible()
    expect(screen.getByText('註解：原說明 → 更新說明')).toBeVisible()
  })

  it('作廢不符合不參與計數或排序，待補查不顯示舊嚴重度', async () => {
    const current = structuredClone(sheet)
    current.items[0].needs_reinspection = true
    current.items[0].points[1].result = null
    current.has_defects = false
    vi.mocked(api.getResults).mockResolvedValue(current)
    vi.mocked(api.readHistory).mockImplementation(async (path) =>
      path.endsWith('/voided-results')
        ? [
            {
              ...fail,
              voided_at: '2026-12-01T03:00:00Z',
              void_reason: 'STANDARD_CHANGED',
            },
          ]
        : [],
    )
    show({ task: { ...task, status: 'IN_PROGRESS' } })
    await openFail()
    expect(screen.queryByText('有缺失')).toBeNull()
    expect(screen.getByText('待補查／未填')).toBeVisible()
    const details = screen
      .getByText('作廢的舊結果（已作廢）')
      .closest('details')!
    expect(within(details).getByText('嚴重度：一般')).not.toBeVisible()
    fireEvent.click(within(details).getByText('作廢的舊結果（已作廢）'))
    expect(within(details).getByText('嚴重度：一般')).toBeVisible()
  })

  it('作廢時間顯示本地格式而不是 UTC 原始字串', async () => {
    const voidedAt = '2026-12-09T01:37:49Z'
    vi.mocked(api.readHistory).mockImplementation(async (path) =>
      path.endsWith('/voided-results')
        ? [
            {
              ...fail,
              voided_at: voidedAt,
              void_reason: 'STANDARD_CHANGED',
            },
          ]
        : [],
    )
    const local = new Date(voidedAt).toLocaleString('zh-TW', {
      hour12: false,
    })
    show({ task: { ...task, status: 'IN_PROGRESS' } })
    // 結果清單底部的作廢清單。
    const listDetails = (
      await screen.findByText('作廢的舊結果（已作廢）')
    ).closest('details')!
    expect(listDetails).not.toHaveTextContent(voidedAt)
    expect(listDetails.textContent).toContain(`已作廢｜${local}`)
    // 單一項次詳情裡的作廢清單。
    await openFail()
    const pointDetails = screen
      .getAllByText('作廢的舊結果（已作廢）')
      .map((node) => node.closest('details')!)
      .find((node) => node !== listDetails)!
    expect(pointDetails).not.toHaveTextContent(voidedAt)
    expect(pointDetails.textContent).toContain(`標準變更作廢｜${local}`)
  })

  it('背景載入失敗保留目前輸入焦點', async () => {
    vi.mocked(api.getResults).mockRejectedValue(new Error('offline'))
    show()
    expect(
      await screen.findByText('結果載入失敗，請重新載入。'),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).not.toHaveFocus()
  })

  it('Plan 摘要保留有缺失與改善計數，作廢後不顯示紅標籤', () => {
    const counts = {
      ...task,
      has_defects: true,
      defect_count: 2,
      improved_count: 2,
    }
    const { rerender } = render(<TaskResultSummary task={counts} />)
    expect(screen.getByText('有缺失')).toHaveClass('badge-danger')
    expect(screen.getByText(/已改善 2／2/)).toBeInTheDocument()
    const cleared = { ...counts, has_defects: false }
    rerender(<TaskResultSummary task={cleared} />)
    expect(screen.queryByText('有缺失')).toBeNull()
  })

  it('CMV-AC33：內業結果頁與 Plan 摘要用共用「有缺失」標示，且不同於已完成', async () => {
    const done = { ...task, status: 'COMPLETED' as const }
    const { container } = show({ task: done })
    await screen.findByRole('button', { name: /項次 2：固定/ })
    const header = container.querySelector('header')!
    const results = within(header).getByText(STATUS_BADGES.HAS_DEFECTS.label)
    expect(results).toHaveClass('badge', 'badge-danger')
    const completed = within(header).getByText(STATUS_BADGES.COMPLETED.label)
    expect(completed).toHaveClass('badge-success')
    expect(completed).not.toBe(results)
    const counts = {
      ...done,
      has_defects: true,
      defect_count: 1,
      improved_count: 0,
    }
    render(<TaskResultSummary task={counts} />)
    const plan = screen.getAllByText('有缺失').at(-1)!
    expect(plan.className).toBe(results.className)
    expect(plan.textContent).toBe(results.textContent)
  })

  it('任務換頁時忽略舊請求回應', async () => {
    let resolve!: (value: api.ResultSheet) => void
    vi.mocked(api.getResults).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    const { rerender } = show()
    rerender(
      <DataMemoryRouter>
        <ResultsHarness
          task={{ ...task, id: 'other' }}
          projectName="另一專案"
          taskPath="/task"
          canRead
          canFollowUp={false}
          canCorrect={false}
          canReadHistory
          canReadPhotos={false}
        />
      </DataMemoryRouter>,
    )
    await screen.findByLabelText('排序')
    await act(async () => resolve({ items: [], has_defects: false }))
    expect(screen.queryByText(/此任務於逐項結果上線前完成/)).toBeNull()
  })
})

it('#1000 內業更正無變動時停用儲存，後端無變動碼就地提示', async () => {
  show()
  await openFail()
  fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
  const save = screen.getByRole('button', { name: '儲存更正' })
  expect(save).toBeDisabled()
  expect(save).toHaveAccessibleDescription('內容沒有變動，不需要儲存。')
  const hint = within(save.parentElement!).getByText(
    '內容沒有變動，不需要儲存。',
  )
  expect(hint).toBeVisible()
  vi.useFakeTimers()
  act(() => vi.advanceTimersByTime(60_000))
  vi.useRealTimers()
  expect(hint).toBeVisible()
  fireEvent.change(screen.getByLabelText(/更正原因/), {
    target: { value: '只有原因' },
  })
  expect(save).toBeDisabled()
  expect(hint).toBeVisible()
  fireEvent.change(screen.getByLabelText('註解'), {
    target: { value: '更正內容' },
  })
  expect(save).toBeEnabled()
  expect(screen.queryByText('內容沒有變動，不需要儲存。')).toBeNull()
  fireEvent.change(screen.getByLabelText('註解'), {
    target: { value: '固定不完整' },
  })
  expect(save).toBeDisabled()
  expect(screen.getByText('內容沒有變動，不需要儲存。')).toBeVisible()
  vi.mocked(api.correctResult).mockRejectedValueOnce(
    new HttpError(422, 'inspection_result.correction_unchanged', 'unchanged'),
  )
  fireEvent.change(screen.getByLabelText('註解'), {
    target: { value: ' 固定不完整 ' },
  })
  fireEvent.click(save)
  expect(await screen.findByText('內容沒有變動，不需要儲存。')).toBeVisible()
  expect(screen.getByLabelText('註解')).toHaveValue(' 固定不完整 ')
})

it('T31：只更正註解也必填原因', async () => {
  show()
  await openFail()
  fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
  fireEvent.change(screen.getByLabelText('註解'), {
    target: { value: '新的說明' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
  await waitFor(() => expect(screen.getByLabelText(/更正原因/)).toHaveFocus())
  expect(api.correctResult).not.toHaveBeenCalled()
})

it('T16：改善照片的422顯示格式或內容問題', async () => {
  vi.mocked(api.uploadFollowUpPhoto).mockRejectedValueOnce(
    new HttpError(422, 'evidence.invalid_image', 'invalid image'),
  )
  show()
  await openFollowUp()
  fireEvent.change(screen.getByLabelText('複查結果（必填）'), {
    target: { value: 'IMPROVED' },
  })
  fireEvent.change(screen.getByLabelText('說明（必填）'), {
    target: { value: '已更換零件' },
  })
  const input = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement
  expect(input.accept).toBe('image/jpeg,image/png,image/webp')
  fireEvent.change(input, {
    target: { files: [new File(['png'], 'photo.png', { type: 'image/png' })] },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存複查' }))
  expect(await screen.findByText(/照片格式或內容不符合規則/)).toBeVisible()
  expect(api.registerFollowUp).not.toHaveBeenCalled()
})

it('T26：更正成功就地揭露，標題不能搶回最後捲動', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  )
  const targets: HTMLElement[] = []
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: HTMLElement) {
      targets.push(this)
    },
  })
  try {
    show()
    await openFail()
    fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
    fireEvent.change(screen.getByLabelText('註解'), {
      target: { value: '複核說明' },
    })
    fireEvent.change(screen.getByLabelText(/更正原因/), {
      target: { value: '依現場紀錄補正' },
    })
    targets.length = 0
    fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
    const notice = await screen.findByText('已儲存更正。')
    const action = await screen.findByRole('button', { name: '更正結果' })
    await waitFor(() => expect(targets.at(-1)).toBe(notice))
    expect(notice.nextElementSibling).toContainElement(action)
  } finally {
    if (descriptor)
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        descriptor,
      )
    else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
  }
})

it('T31：舊更正缺原因明說未記錄，不假裝新規則允許空白', () => {
  render(
    <CorrectionHistory
      entries={[
        {
          id: 'old',
          target_type: 'RESULT',
          target_id: 'fail',
          before: { comment: '原值' },
          after: { comment: '舊更正值' },
          reason: null,
          corrected_by: { name_zh: '舊更正者' },
          is_original_inspector: false,
          corrected_at: '2026-12-01T01:00:00Z',
        },
      ]}
    />,
  )
  expect(
    screen.getByText(/原因：.*（舊紀錄，未記錄原因）/),
  ).toBeInTheDocument()
})

it('T18：有效與作廢卡片只顯示原填寫者，更正者留在歷史', async () => {
  const original = structuredClone(sheet)
  original.items[0].points[1].result!.recorded_by = {
    name_zh: '原填寫人',
    is_me: false,
  }
  vi.mocked(api.getResults).mockResolvedValue(original)
  vi.mocked(api.readHistory).mockImplementation(async (path) =>
    path.includes('/voided-results')
      ? [
          {
            ...fail,
            recorded_by: { name_zh: '原填寫人', is_me: false },
            voided_at: '2026-12-01T02:00:00Z',
            void_reason: 'STANDARD_CHANGED',
          },
        ]
      : [],
  )
  show()
  await openFail()
  fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
  fireEvent.change(screen.getByLabelText('註解'), {
    target: { value: '內業修正' },
  })
  fireEvent.change(screen.getByLabelText(/更正原因/), {
    target: { value: '依原始資料補正' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
  await screen.findByText('已儲存更正。')
  expect(screen.getAllByText(/填寫者：原填寫人/)).toHaveLength(2)
})

it('AC27：內業兩欄與已存列不同序，只改第二欄仍聚焦該輸入框', async () => {
  const reordered = structuredClone(sheet)
  const point = reordered.items[0].points[1]
  point.measurement_fields = [
    { id: 'later-id', name: '畫面第一欄', field_type: 'number', unit: 'm' },
    { id: 'earlier-id', name: '畫面第二欄', field_type: 'number', unit: 'm' },
  ]
  point.result!.measurements = [
    { field_id: 'earlier-id', value: '2', unit: 'm' },
    { field_id: 'later-id', value: '1', unit: 'm' },
  ]
  vi.mocked(api.getResults).mockResolvedValue(reordered)
  const error = new HttpError(422)
  error.fields = [{ path: '/measurements/0/value', code: 'field.invalid' }]
  vi.mocked(api.correctResult).mockRejectedValueOnce(error)
  show()
  await openFail()
  fireEvent.click(screen.getByRole('button', { name: '更正結果' }))
  const first = screen.getByLabelText(/畫面第一欄/)
  const second = screen.getByLabelText(/畫面第二欄/)
  fireEvent.change(second, { target: { value: 'bad' } })
  fireEvent.change(screen.getByLabelText(/更正原因/), {
    target: { value: '複核第二欄' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存更正' }))
  await waitFor(() => expect(second).toHaveFocus())
  expect(first).not.toHaveFocus()
  expect(second).toHaveAttribute('aria-invalid', 'true')
  expect(api.correctResult).toHaveBeenCalledWith(
    'task',
    'fail',
    expect.objectContaining({
      measurements: [{ field_id: 'earlier-id', value: 'bad' }],
    }),
  )
})

it.each(['CLOSED', 'ARCHIVED'] as const)(
  '無計畫資料的結果在 %s 專案維持唯讀',
  async (lifecycle) => {
    show({}, lifecycle)
    await openFail()
    expect(screen.queryByRole('button', { name: '登記改善複查' })).toBeNull()
    expect(screen.queryByRole('button', { name: '更正結果' })).toBeNull()
  },
)
