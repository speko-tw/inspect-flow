import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { waitForFocus } from '../../testing/focus'
import { ManagementApiError } from '../api'
import type { TaskStatus } from '../projectItems/api'
import {
  deletePhoto,
  editOfficePhoto,
  getOfficePhoto,
  listOfficePhotos,
} from './api'
import type { OfficePhoto } from './api'
import { OfficeEvidencePage } from './OfficeEvidencePage'

vi.mock('./api', () => ({
  deletePhoto: vi.fn(),
  editOfficePhoto: vi.fn(),
  getOfficePhoto: vi.fn(),
  listOfficePhotos: vi.fn(),
  officeImageUrl: (task: string, photo: string, version: string) =>
    `/api/v1/inspection-tasks/${task}/photos/${photo}` +
    `/image?variant=${version}`,
}))

const photo: OfficePhoto = {
  id: 'photo-1',
  task_id: 'task-1',
  item_id: 'item-1',
  is_overview: false,
  point_ids: [],
  point_sequences: [],
  caption: null,
  captured_at: null,
  uploaded_at: '2026-10-01T02:00:00Z',
  uploaded_by: { name_zh: '林檢查員', is_me: false },
  capture_source: 'library',
  layer: {
    enabled: true,
    corner: 'bottom_left',
    offset_x: 0,
    offset_y: 0,
    size: 'small',
    style: 'dark',
    border: true,
    overrides: {},
  },
  label_timezone: 'Asia/Taipei',
  labels: {
    project_name: '工程',
    item_title: '表面',
    location: '一樓',
    uploader_name: '林檢查員',
    uploaded_at: '2026-10-01T02:00:00Z',
  },
  layer_render: { render_state: null, effective_size: 'small' },
  voided_at: null,
  void_reason: null,
  deleted_at: null,
  is_non_realtime_capture: true,
  has_layer_overrides: false,
  variants: {
    field: { sha256: 'field', width: 1200, height: 800, byte_size: 1000 },
    office: {
      sha256: 'office',
      width: 1200,
      height: 800,
      byte_size: 1000,
      edit_params: {},
      edited_by: null,
      edited_at: null,
    },
  },
}

const items = [
  {
    id: 'item-1',
    current_snapshot: { title: '表面檢查', inspection_points: [] },
  },
]
const voidedPhoto = {
  ...photo,
  id: 'photo-voided',
  voided_at: '2026-10-03T02:00:00Z',
}
const deletedPhoto = {
  ...photo,
  id: 'photo-deleted',
  deleted_at: '2026-10-04T02:00:00Z',
  capture_source: null,
}

function renderPage(
  canEdit: boolean,
  canDelete = canEdit,
  taskId = 'task-1',
  taskStatus: TaskStatus = 'IN_PROGRESS',
  planArchived = false,
  canReadHistory = true,
) {
  return render(
    <DataMemoryRouter
      initialEntries={[
        '/projects/project-1/planning/plan-1/tasks/task-1?tab=photos',
      ]}
    >
      <OfficeEvidencePage
        canDelete={canDelete}
        canEdit={canEdit}
        canReadHistory={canReadHistory}
        items={items}
        planId="plan-1"
        projectId="project-1"
        taskId={taskId}
        taskName="現場檢查"
        taskStatus={taskStatus}
        planArchived={planArchived}
      />
    </DataMemoryRouter>,
  )
}

function deferredList() {
  type Page = Awaited<ReturnType<typeof listOfficePhotos>>
  let resolve!: (page: Page) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Page>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

describe('OfficeEvidencePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo, voidedPhoto, deletedPhoto],
      next_cursor: null,
    })
    vi.mocked(getOfficePhoto).mockResolvedValue({
      ...photo,
      layer_history: {
        items: [
          {
            id: 'event-1',
            actor: { id: null, snapshot: '林檢查員．示範公司' },
            occurred_at: '2026-10-02T03:00:00Z',
            before: { layer: photo.layer, labels: photo.labels },
            after: {
              layer: { ...photo.layer, size: 'medium' },
              labels: photo.labels,
            },
          },
        ],
        next_cursor: null,
      },
    })
    vi.mocked(deletePhoto).mockResolvedValue(undefined)
  })

  it.each([
    ['UTC', '2026/10/01 02:00（UTC）'],
    ['Asia/Taipei', '2026/10/01 10:00（Asia/Taipei）'],
  ])('清單時間採用照片保存的 %s 時區', async (timezone, expected) => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [{ ...photo, label_timezone: timezone }],
      next_cursor: null,
    })
    renderPage(false)
    const card = (await screen.findAllByRole('article'))[0]
    expect(card.getAttribute('aria-label')).toContain(expected)
  })

  it('FEV-R12、R24：查閱人員只看有效照片，不提供讀不到的篩選與歷程', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    renderPage(false, false, 'task-1', 'COMPLETED', false, false)
    const card = await screen.findByRole('article')
    expect(
      within(card).getByRole('button', { name: /^查看大圖，/ }),
    ).toBeVisible()
    expect(
      within(card).getByRole('link', { name: '下載內業版' }),
    ).toBeVisible()
    expect(screen.queryByLabelText('照片狀態')).toBeNull()
    expect(
      within(card).queryByRole('button', { name: /^查看歷程，/ }),
    ).toBeNull()
    expect(screen.getByRole('button', { name: '重新載入' })).toBeVisible()
  })

  it('沒有篩選可用的人，空清單不說「符合條件」', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [],
      next_cursor: null,
    })
    renderPage(false, false, 'task-1', 'IN_PROGRESS', false, false)
    expect(await screen.findByText('目前沒有有效照片。')).toBeVisible()
  })

  it('compares variants and shows badges to read-only staff', async () => {
    renderPage(false)
    const viewerButtons = await screen.findAllByRole('button', {
      name: /查看大圖，林檢查員，2026\/10\/01 10:00/,
    })
    expect(viewerButtons).toHaveLength(3)
    expect(
      (await screen.findAllByAltText(/現場版，林檢查員/))[0],
    ).toHaveAttribute('src', expect.stringContaining('variant=field'))
    expect(screen.getAllByAltText(/內業版，林檢查員/)[0]).toHaveAttribute(
      'src',
      expect.stringContaining('variant=office'),
    )
    expect(screen.getAllByText('相簿匯入')).toHaveLength(2)
    expect(screen.getAllByRole('group', { name: '照片標示' })).toHaveLength(3)
    expect(screen.getByText('非即時拍攝')).toBeInTheDocument()
    expect(screen.getAllByText('標準變更作廢').length).toBeGreaterThan(1)
    expect(screen.getAllByText('已刪除').length).toBeGreaterThan(1)
    expect(
      screen.queryByRole('button', { name: '刪除照片' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: '編修內業版' }),
    ).not.toBeInTheDocument()
  })

  it.each([
    ['cancelled or archived', false, false],
    ['completed', true, false],
  ])(
    '%s task exposes only permitted photo actions',
    async (_, canEdit, canDelete) => {
      vi.mocked(listOfficePhotos).mockResolvedValue({
        items: [photo],
        next_cursor: null,
      })
      renderPage(canEdit, canDelete)
      const card = await screen.findByRole('article')

      if (canEdit) {
        expect(
          within(card).getByRole('button', { name: /^編修內業版，/ }),
        ).toBeVisible()
      } else {
        expect(
          within(card).queryByRole('button', { name: /^編修內業版，/ }),
        ).toBeNull()
      }
      if (canDelete) {
        expect(
          within(card).getByRole('button', { name: /^刪除照片，/ }),
        ).toBeVisible()
      } else {
        expect(
          within(card).queryByRole('button', { name: /^刪除照片，/ }),
        ).toBeNull()
      }
    },
  )

  it.each([
    [
      'in progress',
      'IN_PROGRESS',
      false,
      true,
      true,
      '依查核項目查看現場版與內業版；編修後直接更新內業版。',
    ],
    [
      'completed with edit access',
      'COMPLETED',
      false,
      true,
      false,
      '任務已完成：可以編修內業版，不能刪除照片。',
    ],
    [
      'completed without edit access',
      'COMPLETED',
      false,
      false,
      false,
      '照片只能查看。',
    ],
    [
      'cancelled',
      'CANCELLED',
      false,
      false,
      false,
      '任務已取消，照片只能查看。',
    ],
    [
      'archived',
      'IN_PROGRESS',
      true,
      false,
      false,
      '計畫已封存，照片只能查看。',
    ],
  ])(
    'shows correct instructions for %s tasks',
    async (_, status, archived, canEdit, canDelete, text) => {
      renderPage(canEdit, canDelete, 'task-1', status as TaskStatus, archived)
      expect(await screen.findByText(text)).toBeVisible()
    },
  )

  it('opens saved variants for deleted photos without mutations', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [deletedPhoto],
      next_cursor: null,
    })
    renderPage(false)
    const card = await screen.findByRole('article')
    expect(
      within(card).getByRole('link', { name: '下載內業版' }),
    ).toHaveAttribute(
      'download',
      '工程_表面_未對應項次_20261001-1000_photo-de_內業版.jpg',
    )
    fireEvent.click(
      within(card).getByRole('button', {
        name: /^查看大圖，林檢查員/,
      }),
    )
    const viewer = await screen.findByRole('dialog', {
      name: /查看大圖｜林檢查員，2026\/10\/01 10:00/,
    })
    expect(within(viewer).getByAltText(/現場版原尺寸/)).toHaveAttribute(
      'src',
      expect.stringContaining('variant=field'),
    )
    expect(within(viewer).getByAltText(/內業版原尺寸/)).toHaveAttribute(
      'src',
      expect.stringContaining('variant=office'),
    )
    expect(
      within(viewer).getByRole('link', { name: '下載現場版原尺寸' }),
    ).toHaveAttribute('download')
    expect(
      within(viewer).getByRole('link', { name: '下載內業版原尺寸' }),
    ).toHaveAttribute('download')
    expect(
      within(viewer).queryByRole('button', { name: /編修|刪除/ }),
    ).not.toBeInTheDocument()
    expect(editOfficePhoto).not.toHaveBeenCalled()
    expect(deletePhoto).not.toHaveBeenCalled()
  })

  it('names a system account upload as system administrator (#946)', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [
        {
          ...photo,
          uploaded_by: { name_zh: '系統管理員', is_me: false },
          labels: { ...photo.labels, uploader_name: '系統管理員' },
        },
      ],
      next_cursor: null,
    })
    renderPage(false)
    const card = await screen.findByRole('article', {
      name: /^系統管理員，/,
    })
    expect(card).not.toHaveAccessibleName(/未記錄拍照者/)
  })

  it('uses the label inspection time when capture time differs', async () => {
    const labelTime = new Date('2026-10-01T02:00:00Z')
    const expectedIdentity = '林檢查員，2026/10/01 02:00（UTC）'
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [
        {
          ...photo,
          captured_at: '2026-10-04T02:00:00Z',
          label_timezone: 'UTC',
          labels: { ...photo.labels, uploaded_at: labelTime.toISOString() },
        },
      ],
      next_cursor: null,
    })
    renderPage(false)
    const card = await screen.findByRole('article', {
      name: expectedIdentity,
    })
    expect(
      within(card).getByAltText(`現場版，${expectedIdentity}`),
    ).toBeInTheDocument()
    expect(
      within(card).getByAltText(`內業版，${expectedIdentity}`),
    ).toBeInTheDocument()
    const viewButton = within(card).getByRole('button', {
      name: `查看大圖，${expectedIdentity}`,
    })
    fireEvent.click(viewButton)
    expect(
      await screen.findByRole('dialog', {
        name: `查看大圖｜${expectedIdentity}`,
      }),
    ).toBeInTheDocument()
  })

  it('uses the saved item label when ids differ', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [
        {
          ...photo,
          item_id: 'task-item-association-id',
          label_timezone: 'Asia/Taipei',
          labels: { ...photo.labels, item_title: '表面檢查' },
        },
        {
          ...photo,
          id: 'overview-first',
          item_id: 'task-item-association-id',
          is_overview: true,
          label_timezone: 'Asia/Taipei',
          labels: { ...photo.labels, item_title: '表面檢查' },
        },
      ],
      next_cursor: null,
    })
    renderPage(false)
    expect(
      await screen.findByRole('region', { name: '表面檢查' }),
    ).toBeInTheDocument()
    const cards = await screen.findAllByRole('article')
    expect(cards[0]).toHaveAccessibleName(/林檢查員/)
    expect(cards[0].querySelector('h4')).toHaveTextContent('總覽照片')
    expect(cards[1]).toHaveAccessibleName(/林檢查員/)
    expect(cards[1].querySelector('h4')).toBeNull()
  })

  it('loads per-photo history using the normal detail API', async () => {
    renderPage(false)
    const card = (await screen.findAllByRole('article'))[0]
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    expect(
      await screen.findByRole('region', { name: /圖層修改歷程｜/ }),
    ).toBeInTheDocument()
    expect(getOfficePhoto).toHaveBeenCalledWith('task-1', 'photo-1')
    expect(
      screen.getByText('林檢查員．示範公司・2026/10/02 11:00（Asia/Taipei）'),
    ).toBeInTheDocument()
  })

  it('keeps histories independent and restores focus on Escape', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo, voidedPhoto],
      next_cursor: null,
    })
    vi.mocked(getOfficePhoto).mockImplementation(async (_taskId, photoId) => ({
      ...photo,
      id: photoId,
      layer_history: {
        items: [
          {
            id: `event-${photoId}`,
            actor: { id: null, snapshot: `actor-${photoId}` },
            occurred_at: '2026-10-02T03:00:00Z',
            before: { layer: photo.layer, labels: photo.labels },
            after: { layer: photo.layer, labels: photo.labels },
          },
        ],
        next_cursor: null,
      },
    }))
    renderPage(false)
    const cards = await screen.findAllByRole('article')
    const firstTrigger = within(cards[0]).getByRole('button', {
      name: /^查看歷程，/,
    })
    fireEvent.click(firstTrigger)
    const firstHistory = await within(cards[0]).findByRole('region', {
      name: /圖層修改歷程｜/,
    })
    await waitFor(() => expect(firstHistory.querySelector('h3')).toHaveFocus())
    expect(firstTrigger).toHaveAttribute('aria-expanded', 'true')
    expect(firstTrigger).toHaveAttribute('aria-controls', 'history-photo-1')

    fireEvent.click(
      within(cards[1]).getByRole('button', { name: /^查看歷程，/ }),
    )
    const secondHistory = await within(cards[1]).findByRole('region', {
      name: /圖層修改歷程｜/,
    })
    expect(
      within(firstHistory).getByText(
        'actor-photo-1・2026/10/02 11:00（Asia/Taipei）',
      ),
    ).toBeVisible()
    expect(
      within(secondHistory).getByText(
        'actor-photo-voided・2026/10/02 11:00（Asia/Taipei）',
      ),
    ).toBeVisible()
    fireEvent.keyDown(firstHistory.querySelector('h3')!, { key: 'Escape' })
    await waitFor(() => expect(firstHistory).not.toBeInTheDocument())
    await waitFor(() => expect(firstTrigger).toHaveFocus())
    expect(secondHistory).toBeInTheDocument()
  })

  it('shows per-photo loading, empty, failure and retry states', async () => {
    let finish!: (value: OfficePhoto) => void
    vi.mocked(getOfficePhoto).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    renderPage(false)
    const card = await screen.findByRole('article')
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    expect(await screen.findByText('正在讀取歷程…')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: '載入更多歷程' }),
    ).not.toBeInTheDocument()
    await waitForFocus(() =>
      screen.getByRole('heading', { name: /圖層修改歷程｜/ }),
    )
    finish({
      ...photo,
      layer_history: { items: [], next_cursor: 'next-cursor' },
    })
    expect(
      await screen.findByText('這張照片還沒有修改過工程標示。'),
    ).toBeVisible()

    vi.mocked(getOfficePhoto).mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(within(card).getByRole('button', { name: /^收起歷程，/ }))
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: /圖層修改歷程｜/ }),
      ).not.toBeInTheDocument(),
    )
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    expect(await screen.findByText('歷程讀取失敗，請再試一次。')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: '載入更多歷程' }),
    ).not.toBeInTheDocument()
    await waitFor(() => expect(within(card).getByRole('alert')).toHaveFocus())
    vi.mocked(getOfficePhoto).mockResolvedValueOnce({
      ...photo,
      layer_history: { items: [], next_cursor: null },
    })
    fireEvent.click(within(card).getByRole('button', { name: '重新載入' }))
    await waitForFocus(() =>
      screen.getByRole('heading', { name: /圖層修改歷程｜/ }),
    )
    expect(
      await screen.findByText('這張照片還沒有修改過工程標示。'),
    ).toBeVisible()
  })

  it('drops an old history response after reopening', async () => {
    let resolveOld!: (value: OfficePhoto) => void
    let resolveNew!: (value: OfficePhoto) => void
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    vi.mocked(getOfficePhoto)
      .mockReturnValueOnce(new Promise((resolve) => (resolveOld = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveNew = resolve)))
    renderPage(false)
    const card = await screen.findByRole('article')
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    const close = await within(card).findByRole('button', {
      name: /^收起歷程，/,
    })
    fireEvent.click(close)
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: /圖層修改歷程｜/ }),
      ).not.toBeInTheDocument(),
    )
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    resolveNew({
      ...photo,
      layer_history: {
        items: [],
        next_cursor: null,
      },
    })
    expect(
      await screen.findByText('這張照片還沒有修改過工程標示。'),
    ).toBeVisible()
    resolveOld({
      ...photo,
      layer_history: {
        items: [
          {
            id: 'stale-event',
            actor: { id: null, snapshot: '過期資料' },
            occurred_at: '2026-10-02T03:00:00Z',
            before: { layer: photo.layer, labels: photo.labels },
            after: { layer: photo.layer, labels: photo.labels },
          },
        ],
        next_cursor: null,
      },
    })
    await waitFor(() =>
      expect(screen.queryByText(/過期資料/)).not.toBeInTheDocument(),
    )
  })

  it('drops stale more results after reopening history', async () => {
    let resolveMore!: (value: OfficePhoto) => void
    const entry = (id: string, actor: string) => ({
      id,
      actor: { id: null, snapshot: actor },
      occurred_at: '2026-10-02T03:00:00Z',
      before: { layer: photo.layer, labels: photo.labels },
      after: { layer: photo.layer, labels: photo.labels },
    })
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    vi.mocked(getOfficePhoto)
      .mockResolvedValueOnce({
        ...photo,
        layer_history: {
          items: [entry('base-event', '目前資料')],
          next_cursor: 'next-cursor',
        },
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveMore = resolve
        }),
      )
      .mockResolvedValueOnce({
        ...photo,
        layer_history: {
          items: [entry('fresh-event', '新資料')],
          next_cursor: null,
        },
      })
    renderPage(false)
    const card = await screen.findByRole('article')
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    expect(await screen.findByText(/目前資料・/)).toBeVisible()
    fireEvent.click(within(card).getByRole('button', { name: '載入更多歷程' }))
    expect(await screen.findByText('正在讀取更多歷程…')).toBeVisible()
    fireEvent.click(within(card).getByRole('button', { name: /^收起歷程，/ }))
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: /圖層修改歷程｜/ }),
      ).not.toBeInTheDocument(),
    )
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    expect(await screen.findByText(/新資料・/)).toBeVisible()
    resolveMore({
      ...photo,
      layer_history: {
        items: [entry('stale-more-event', '過期更多資料')],
        next_cursor: null,
      },
    })
    await waitFor(() =>
      expect(screen.queryByText(/過期更多資料/)).not.toBeInTheDocument(),
    )
    expect(screen.getByText(/新資料・/)).toBeVisible()
  })

  it('keeps a failed more request retryable for its photo', async () => {
    const entry = (id: string, actor: string) => ({
      id,
      actor: { id: null, snapshot: actor },
      occurred_at: '2026-10-02T03:00:00Z',
      before: { layer: photo.layer, labels: photo.labels },
      after: { layer: photo.layer, labels: photo.labels },
    })
    const withHistory = (items: ReturnType<typeof entry>[]) => ({
      ...photo,
      layer_history: { items, next_cursor: 'next-cursor' },
    })
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    vi.mocked(getOfficePhoto)
      .mockResolvedValueOnce(withHistory([entry('base', '原有紀錄')]))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        ...photo,
        layer_history: {
          items: [entry('more', '新增紀錄')],
          next_cursor: null,
        },
      })
    renderPage(false)
    const card = await screen.findByRole('article')
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    expect(await screen.findByText(/原有紀錄・/)).toBeVisible()
    fireEvent.click(within(card).getByRole('button', { name: '載入更多歷程' }))
    expect(
      await screen.findByText('更多歷程讀取失敗，請再試一次。'),
    ).toBeVisible()
    fireEvent.click(within(card).getByRole('button', { name: '載入更多歷程' }))
    expect(await screen.findByText(/新增紀錄・/)).toBeVisible()
    expect(
      screen.queryByText('更多歷程讀取失敗，請再試一次。'),
    ).not.toBeInTheDocument()
  })

  it('keeps apply refresh errors scoped to each photo', async () => {
    const calls: Record<string, number> = {}
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo, voidedPhoto],
      next_cursor: null,
    })
    vi.mocked(getOfficePhoto).mockImplementation(async (_taskId, photoId) => {
      calls[photoId] = (calls[photoId] ?? 0) + 1
      if (photoId === photo.id && calls[photoId] === 4)
        throw new Error('history refresh unavailable')
      return {
        ...photo,
        id: photoId,
        layer_history: {
          items: [
            {
              id: `event-${photoId}`,
              actor: { id: null, snapshot: `actor-${photoId}` },
              occurred_at: '2026-10-02T03:00:00Z',
              before: { layer: photo.layer, labels: photo.labels },
              after: { layer: photo.layer, labels: photo.labels },
            },
          ],
          next_cursor: null,
        },
      }
    })
    vi.mocked(editOfficePhoto).mockResolvedValue(photo)
    renderPage(true)
    const cards = await screen.findAllByRole('article')
    fireEvent.click(
      within(cards[0]).getByRole('button', { name: /^查看歷程，/ }),
    )
    fireEvent.click(
      within(cards[1]).getByRole('button', { name: /^查看歷程，/ }),
    )
    await within(cards[1]).findByText(
      'actor-photo-voided・2026/10/02 11:00（Asia/Taipei）',
    )
    fireEvent.click(
      within(cards[0]).getByRole('button', { name: /^編修內業版，/ }),
    )
    await screen.findByRole('heading', { name: '編修內業版' })
    fireEvent.click(screen.getByRole('button', { name: '確認' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認套用' }))

    const updatedCards = await screen.findAllByRole('article')
    expect(
      await within(updatedCards[0]).findByText('歷程讀取失敗，請再試一次。'),
    ).toBeVisible()
    expect(
      within(updatedCards[1]).getByText(
        'actor-photo-voided・2026/10/02 11:00（Asia/Taipei）',
      ),
    ).toBeVisible()
    expect(within(updatedCards[1]).queryByRole('alert')).toBeNull()
  })

  it.each([
    [
      'verbatim',
      '林檢查員．外部協作人員．示範公司',
      '林檢查員．外部協作人員．示範公司',
    ],
    ['empty', '', '未記錄'],
    ['missing', '', '未記錄'],
  ])(
    'renders %s actor snapshot with Taipei next-day time',
    async (kind, snapshot, expected) => {
      const actor = { id: null, snapshot }
      // 舊回應漏欄位的容錯，不放寬正式 API 的字串型別。
      if (kind === 'missing') Reflect.deleteProperty(actor, 'snapshot')
      vi.mocked(getOfficePhoto).mockResolvedValue({
        ...photo,
        layer_history: {
          items: [
            {
              id: 'snapshot-time',
              actor,
              occurred_at: '2026-11-06T16:04:00Z',
              before: { layer: photo.layer, labels: photo.labels },
              after: { layer: photo.layer, labels: photo.labels },
            },
          ],
          next_cursor: null,
        },
      })
      renderPage(false)
      const card = (await screen.findAllByRole('article'))[0]
      fireEvent.click(
        within(card).getByRole('button', { name: /^查看歷程，/ }),
      )
      const history = await screen.findByRole('region', {
        name: /圖層修改歷程｜/,
      })
      expect(
        within(history).getByText(
          `${expected}・2026/11/07 00:04（Asia/Taipei）`,
        ),
      ).toBeVisible()
    },
  )

  it.each([
    ['UTC', '2026/11/06 18:43（UTC）', '2026/11/07 04:00（UTC）'],
    [
      'Asia/Taipei',
      '2026/11/07 02:43（Asia/Taipei）',
      '2026/11/07 12:00（Asia/Taipei）',
    ],
  ])(
    'uses rendered labels and %s time in detail history',
    async (timezone, labelTime, historyTime) => {
      const labels = {
        ...photo.labels,
        uploaded_at: '2026-11-06T18:43:37.141490Z',
      }
      vi.mocked(getOfficePhoto).mockResolvedValue({
        ...photo,
        label_timezone: timezone,
        layer_history: {
          items: [
            {
              id: 'label-time',
              actor: { id: null, snapshot: '林檢查員．示範公司' },
              occurred_at: '2026-11-07T04:00:00Z',
              before: { layer: photo.layer, labels },
              after: { layer: photo.layer, labels },
            },
          ],
          next_cursor: null,
        },
      })
      renderPage(false)
      const card = (await screen.findAllByRole('article'))[0]
      fireEvent.click(
        within(card).getByRole('button', { name: /^查看歷程，/ }),
      )
      const history = await screen.findByRole('region', {
        name: /圖層修改歷程｜/,
      })
      fireEvent.click(within(history).getByText('查看修改前後'))
      const values = history.querySelectorAll('.office-history-values')
      expect(values).toHaveLength(2)
      for (const value of values) {
        for (const label of [
          '工程名稱',
          '檢驗項目',
          '檢驗位置',
          '檢驗人員',
          '檢驗時間',
        ]) {
          expect(
            within(value as HTMLElement).getByText(label, {
              selector: 'dt',
            }),
          ).toBeVisible()
        }
        expect(within(value as HTMLElement).getByText(labelTime)).toBeVisible()
      }
      expect(
        within(history).getByText(`林檢查員．示範公司・${historyTime}`),
      ).toBeVisible()
    },
  )

  it.each([
    [0.19937694704049844, 0.125, '往右 19.9%', '往下 12.5%'],
    [-0.19937694704049844, -0.125, '往左 19.9%', '往上 12.5%'],
    [0.1995, -0.1995, '往右 20.0%', '往上 20.0%'],
    [-0.0005, 0.0005, '往左 0.1%', '往下 0.1%'],
    [0, 0, '水平不變', '垂直不變'],
    [0.00049, -0.00049, '水平不變', '垂直不變'],
  ])(
    'formats history offsets %s / %s in both columns',
    async (x, y, horizontal, vertical) => {
      const value = {
        layer: { ...photo.layer, offset_x: x, offset_y: y },
        labels: photo.labels,
      }
      vi.mocked(getOfficePhoto).mockResolvedValue({
        ...photo,
        layer_history: {
          items: [
            {
              id: 'offset-history',
              actor: { id: null, snapshot: '林檢查員' },
              occurred_at: '2026-11-17T04:00:00Z',
              before: value,
              after: value,
            },
          ],
          next_cursor: null,
        },
      })
      renderPage(false)
      const card = (await screen.findAllByRole('article'))[0]
      fireEvent.click(
        within(card).getByRole('button', { name: /^查看歷程，/ }),
      )
      const history = await screen.findByRole('region', {
        name: /圖層修改歷程｜/,
      })
      fireEvent.click(within(history).getByText('查看修改前後'))
      const columns = history.querySelectorAll('.office-history-values')
      expect(columns).toHaveLength(2)
      for (const column of columns) {
        expect(
          within(column as HTMLElement).getByText(
            `左下・${horizontal}・${vertical}`,
          ),
        ).toBeVisible()
      }
    },
  )

  it('shows label override states across history', async () => {
    const inherited = { ...photo.layer, overrides: {} }
    const explicit = {
      ...photo.layer,
      overrides: {
        project_name: '',
        item_name: '自訂項目',
        inspection_location: '北側',
      },
    }
    const afterRemoval = {
      ...photo.layer,
      overrides: { item_name: '自訂項目', inspection_location: '' },
    }
    vi.mocked(getOfficePhoto).mockResolvedValue({
      ...photo,
      layer_history: {
        items: [
          {
            id: 'added',
            actor: { id: null, snapshot: '林檢查員．示範公司' },
            occurred_at: '2026-10-02T03:00:00Z',
            before: { layer: inherited, labels: photo.labels },
            after: { layer: explicit, labels: photo.labels },
          },
          {
            id: 'removed',
            actor: { id: null, snapshot: '林檢查員．示範公司' },
            occurred_at: '2026-10-03T03:00:00Z',
            before: { layer: explicit, labels: photo.labels },
            after: { layer: afterRemoval, labels: photo.labels },
          },
        ],
        next_cursor: null,
      },
    })
    renderPage(false)
    const card = (await screen.findAllByRole('article'))[0]
    fireEvent.click(within(card).getByRole('button', { name: /^查看歷程，/ }))
    const history = await screen.findByRole('region', {
      name: /圖層修改歷程｜/,
    })
    const records = within(history).getAllByRole('listitem')
    expect(records).toHaveLength(2)

    const expectRecord = (record: HTMLElement, date: string) => {
      expect(
        within(record).getByText(`林檢查員．示範公司・${date}`),
      ).toBeInTheDocument()
      fireEvent.click(within(record).getByText('查看修改前後'))
    }
    const valuesIn = (record: HTMLElement, title: string) => {
      const heading = within(record).getByRole('heading', { name: title })
      const values = heading.closest('.office-history-values')
      expect(values).not.toBeNull()
      return within(values as HTMLElement)
    }

    expectRecord(records[0], '2026/10/02 11:00（Asia/Taipei）')
    const addedBefore = valuesIn(records[0], '修改前')
    const addedAfter = valuesIn(records[0], '修改後')
    expect(addedBefore.getByText('沿用來源：工程')).toBeVisible()
    expect(addedBefore.getByText('沿用來源：表面')).toBeVisible()
    expect(addedBefore.getByText('沿用來源：一樓')).toBeVisible()
    expect(addedAfter.getByText('明示空字串')).toBeVisible()
    expect(addedAfter.getByText('自訂文字：自訂項目')).toBeVisible()
    expect(addedAfter.getByText('自訂文字：北側')).toBeVisible()

    expectRecord(records[1], '2026/10/03 11:00（Asia/Taipei）')
    const removedBefore = valuesIn(records[1], '修改前')
    const removedAfter = valuesIn(records[1], '修改後')
    expect(removedBefore.getByText('明示空字串')).toBeVisible()
    expect(removedBefore.getByText('自訂文字：自訂項目')).toBeVisible()
    expect(removedBefore.getByText('自訂文字：北側')).toBeVisible()
    expect(removedAfter.getByText('沿用來源：工程')).toBeVisible()
    expect(removedAfter.getByText('自訂文字：自訂項目')).toBeVisible()
    expect(removedAfter.getByText('明示空字串')).toBeVisible()
  })

  it.each(['success', 'error'] as const)(
    'keeps the new filter when the old list finishes with %s',
    async (ending) => {
      const old = deferredList()
      const current = deferredList()
      vi.mocked(listOfficePhotos)
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise)
      renderPage(false)
      await waitFor(() => expect(listOfficePhotos).toHaveBeenCalledTimes(1))
      fireEvent.change(screen.getByLabelText('照片狀態'), {
        target: { value: 'active' },
      })
      await waitFor(() => expect(listOfficePhotos).toHaveBeenCalledTimes(2))
      await act(async () => {
        current.resolve({ items: [photo], next_cursor: null })
      })
      expect(await screen.findByRole('article')).toBeVisible()
      await act(async () => {
        if (ending === 'error') old.reject(new Error('old list failed'))
        else old.resolve({ items: [voidedPhoto], next_cursor: 'old-next' })
      })
      expect(screen.getByLabelText('照片狀態')).toHaveValue('active')
      expect(screen.getAllByRole('article')).toHaveLength(1)
      expect(screen.getByAltText(/^現場版，/)).toHaveAttribute(
        'src',
        expect.stringContaining('/photo-1/image'),
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(listOfficePhotos).toHaveBeenCalledTimes(2)
    },
  )

  it.each(['success', 'error'] as const)(
    'keeps the new list loading when the old list finishes with %s',
    async (ending) => {
      const old = deferredList()
      const current = deferredList()
      vi.mocked(listOfficePhotos)
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise)
      renderPage(false)
      await waitFor(() => expect(listOfficePhotos).toHaveBeenCalledTimes(1))
      fireEvent.change(screen.getByLabelText('照片狀態'), {
        target: { value: 'active' },
      })
      await waitFor(() => expect(listOfficePhotos).toHaveBeenCalledTimes(2))
      await act(async () => {
        if (ending === 'error') old.reject(new Error('old list failed'))
        else old.resolve({ items: [voidedPhoto], next_cursor: null })
      })
      expect(screen.getByText('正在載入照片…')).toBeVisible()
      expect(screen.getByRole('button', { name: '重新載入' })).toBeDisabled()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await act(async () => {
        current.resolve({ items: [photo], next_cursor: null })
      })
      expect(await screen.findByRole('article')).toBeVisible()
      expect(screen.getByRole('button', { name: '重新載入' })).toBeEnabled()
    },
  )

  it('reloads with explicit voided filters', async () => {
    renderPage(false)
    await screen.findAllByRole('article')
    fireEvent.change(screen.getByLabelText('照片狀態'), {
      target: { value: 'voided' },
    })
    await waitFor(() =>
      expect(listOfficePhotos).toHaveBeenLastCalledWith(
        'task-1',
        { voided: true, deleted: false },
        undefined,
      ),
    )
  })

  it.each(['success', 'error'] as const)(
    'reloads the current filter when a pending deletion ends with %s',
    async (ending) => {
      let resolve!: () => void
      let reject!: (error: Error) => void
      vi.mocked(deletePhoto).mockReturnValueOnce(
        new Promise<void>((done, fail) => {
          resolve = done
          reject = fail
        }),
      )
      vi.mocked(listOfficePhotos).mockImplementation(async (_, filters) => ({
        items: filters.voided === false ? [photo] : [photo, voidedPhoto],
        next_cursor: null,
      }))
      renderPage(true)
      const cards = await screen.findAllByRole('article')
      fireEvent.click(
        within(cards[0]).getByRole('button', {
          name: /^刪除照片，/,
        }),
      )
      fireEvent.click(await screen.findByRole('button', { name: '確認刪除' }))
      await waitFor(() => expect(deletePhoto).toHaveBeenCalledTimes(1))
      fireEvent.change(screen.getByLabelText('照片狀態'), {
        target: { value: 'active' },
      })
      await waitFor(() =>
        expect(screen.getAllByRole('article')).toHaveLength(1),
      )
      await act(async () => {
        if (ending === 'success') resolve()
        else reject(new Error('delete failed'))
      })
      await waitFor(() => expect(listOfficePhotos).toHaveBeenCalledTimes(3))
      expect(listOfficePhotos).toHaveBeenLastCalledWith(
        'task-1',
        { voided: false, deleted: false },
        undefined,
      )
      expect(screen.getByLabelText('照片狀態')).toHaveValue('active')
      expect(screen.getAllByRole('article')).toHaveLength(1)
    },
  )

  it(
    'does not reload after a pending deletion finishes ' +
      'on an unmounted page',
    async () => {
      let resolve!: () => void
      vi.mocked(deletePhoto).mockReturnValueOnce(
        new Promise<void>((done) => {
          resolve = done
        }),
      )
      vi.mocked(listOfficePhotos).mockResolvedValue({
        items: [photo],
        next_cursor: null,
      })
      const page = renderPage(true)
      const card = await screen.findByRole('article')
      fireEvent.click(
        within(card).getByRole('button', { name: /^刪除照片，/ }),
      )
      fireEvent.click(await screen.findByRole('button', { name: '確認刪除' }))
      await waitFor(() => expect(deletePhoto).toHaveBeenCalledTimes(1))
      page.unmount()
      await act(async () => resolve())
      expect(listOfficePhotos).toHaveBeenCalledTimes(1)
    },
  )

  it('confirms one soft-delete and reloads the list', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    renderPage(true)
    const card = await screen.findByRole('article')
    fireEvent.click(within(card).getByRole('button', { name: /^刪除照片，/ }))
    fireEvent.click(await screen.findByRole('button', { name: '確認刪除' }))
    await waitFor(() => expect(deletePhoto).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(listOfficePhotos).toHaveBeenCalledTimes(2))
  })

  it('reloads after malformed OFFICE success without retrying', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    vi.mocked(editOfficePhoto).mockResolvedValue({
      id: photo.id,
    } as OfficePhoto)
    renderPage(true)
    const card = await screen.findByRole('article')
    fireEvent.click(
      within(card).getByRole('button', { name: /^編修內業版，/ }),
    )
    await screen.findByRole('heading', { name: '編修內業版' })
    fireEvent.click(screen.getByRole('button', { name: '確認' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認套用' }))
    const alerts = await within(
      screen.getByRole('main', { name: '編修內業版' }),
    ).findAllByRole('alert')
    expect(alerts.map((alert) => alert.textContent)).toContain(
      '照片操作失敗，請重新載入後再試。',
    )
    expect(editOfficePhoto).toHaveBeenCalledTimes(1)
    expect(listOfficePhotos).toHaveBeenCalledTimes(2)
  })

  it('maps crop validation errors to its field and focuses it', async () => {
    const error = new ManagementApiError(422, 'evidence.invalid_edit')
    error.fields = [{ path: '/crop/width', code: 'field.too_short' }]
    vi.mocked(editOfficePhoto).mockRejectedValueOnce(error)
    renderPage(true)
    const card = (await screen.findAllByRole('article'))[0]
    fireEvent.click(within(card).getByRole('button', { name: /編修內業版/ }))
    fireEvent.click(await screen.findByRole('button', { name: '確認' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認套用' }))

    const editTab = await screen.findByRole('tab', { name: '裁切' })
    await waitFor(() =>
      expect(editTab).toHaveAttribute('aria-selected', 'true'),
    )
    const panel = screen.getByRole('tabpanel')
    const alert = await within(panel).findByRole('alert')
    expect(alert.textContent).toBe('裁切寬度：輸入內容太短。')
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '裁切框右側中點控制點' }),
      ).toHaveFocus(),
    )
  })

  it('maps layer validation errors and focuses a layer control', async () => {
    const error = new ManagementApiError(422, 'request.validation_failed')
    error.fields = [{ path: '/layer/offset_x', code: 'field.out_of_range' }]
    vi.mocked(editOfficePhoto).mockRejectedValueOnce(error)
    renderPage(true)
    const card = (await screen.findAllByRole('article'))[0]
    fireEvent.click(within(card).getByRole('button', { name: /編修內業版/ }))
    fireEvent.click(await screen.findByRole('tab', { name: '圖層' }))
    fireEvent.change(screen.getByLabelText('樣式'), {
      target: { value: 'paper' },
    })
    fireEvent.click(screen.getByRole('button', { name: '確認' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認套用' }))

    const layerTab = await screen.findByRole('tab', { name: '圖層' })
    await waitFor(() =>
      expect(layerTab).toHaveAttribute('aria-selected', 'true'),
    )
    const panel = screen.getByRole('tabpanel')
    const alert = await within(panel).findByRole('alert')
    expect(alert.textContent).toBe('工程標示水平位移：數值超出允許範圍。')
    await waitFor(() =>
      expect(screen.getByLabelText('X 位置（%）')).toHaveFocus(),
    )
    expect(screen.getByLabelText('X 位置（%）')).toHaveAccessibleDescription(
      '工程標示水平位移：數值超出允許範圍。',
    )
  })

  it('keeps brightness errors on its pane after correction', async () => {
    const error = new ManagementApiError(422, 'request.validation_failed')
    error.fields = [{ path: '/brightness', code: 'field.out_of_range' }]
    vi.mocked(editOfficePhoto).mockRejectedValueOnce(error)
    renderPage(true)
    const card = (await screen.findAllByRole('article'))[0]
    fireEvent.click(within(card).getByRole('button', { name: /編修內業版/ }))
    fireEvent.click(await screen.findByRole('button', { name: '確認' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認套用' }))

    const adjustTab = await screen.findByRole('tab', { name: '調整' })
    await waitFor(() =>
      expect(adjustTab).toHaveAttribute('aria-selected', 'true'),
    )
    const panel = screen.getByRole('tabpanel')
    const alert = await within(panel).findByRole('alert')
    const brightness = screen.getByRole('slider', { name: /亮度/ })
    expect(alert.textContent).toBe('亮度：數值超出允許範圍。')
    await waitFor(() => expect(brightness).toHaveFocus())
    expect(brightness).toHaveAccessibleDescription('亮度：數值超出允許範圍。')

    fireEvent.change(brightness, { target: { value: '12' } })
    expect(screen.getByRole('tab', { name: '調整' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(brightness).toHaveFocus()
    expect(
      within(screen.getByRole('tabpanel')).queryByRole('alert'),
    ).toBeNull()
  })

  it.each([
    ['evidence.invalid_edit', '裁切', '比例'],
    ['evidence.invalid_layer', '圖層', '位置'],
  ])(
    'uses a pane fallback for %s without field details',
    async (code, tabName, controlName) => {
      vi.mocked(editOfficePhoto).mockRejectedValueOnce(
        new ManagementApiError(422, code),
      )
      renderPage(true)
      const card = (await screen.findAllByRole('article'))[0]
      fireEvent.click(within(card).getByRole('button', { name: /編修內業版/ }))
      fireEvent.click(await screen.findByRole('button', { name: '確認' }))
      fireEvent.click(await screen.findByRole('button', { name: '確認套用' }))

      expect(
        await screen.findByRole('tab', { name: tabName }),
      ).toHaveAttribute('aria-selected', 'true')
      await waitFor(() =>
        expect(screen.getByLabelText(controlName)).toHaveFocus(),
      )
      const panel = screen.getByRole('tabpanel')
      const alert = await within(panel).findByRole('alert')
      expect(alert.textContent).toBe(
        code === 'evidence.invalid_edit'
          ? '影像編修範圍不符合限制，請檢查裁切或亮度設定。'
          : '圖層設定無法放入這張照片，請調整工程標示。',
      )
    },
  )

  it('keeps an unsaved editor open when the user stays', async () => {
    vi.mocked(listOfficePhotos).mockResolvedValue({
      items: [photo],
      next_cursor: null,
    })
    renderPage(true)
    fireEvent.click(
      await screen.findByRole('button', { name: /^編修內業版，/ }),
    )
    await screen.findByRole('heading', { name: '編修內業版' })
    fireEvent.click(screen.getByRole('tab', { name: '調整' }))
    fireEvent.change(await screen.findByRole('slider', { name: /亮度/ }), {
      target: { value: '10' },
    })
    const cancelButton = screen.getByRole('button', { name: '取消' })
    cancelButton.focus()
    fireEvent.click(cancelButton)
    fireEvent.click(await screen.findByRole('button', { name: '繼續編修' }))
    expect(
      screen.getByRole('heading', { name: '編修內業版' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(cancelButton).toHaveFocus())
  })
  it('歷程缺值、API 時區與外框前後值對齊保存結果', async () => {
    const missing = {
      ...photo.labels,
      location: '',
      uploader_name: '',
      uploaded_at: null,
    }
    vi.mocked(getOfficePhoto).mockResolvedValue({
      ...photo,
      label_timezone: 'UTC',
      layer_history: {
        items: [
          {
            id: 'missing',
            actor: { id: null, snapshot: '測試人員' },
            occurred_at: '2026-10-02T03:00:00Z',
            before: { layer: photo.layer, labels: missing },
            after: {
              layer: { ...photo.layer, border: false },
              labels: missing,
            },
          },
        ],
        next_cursor: null,
      },
    })
    renderPage(false)
    fireEvent.click(
      (
        await screen.findAllByRole('button', {
          name: /^查看歷程，/,
        })
      )[0],
    )
    const region = await screen.findByRole('region', {
      name: /圖層修改歷程｜/,
    })
    expect(
      await within(region).findByText('測試人員・2026/10/02 03:00（UTC）'),
    ).toBeInTheDocument()
    fireEvent.click(within(region).getByText('查看修改前後'))
    expect(within(region).getAllByText('沿用來源：未填寫')).toHaveLength(2)
    expect(within(region).getAllByText('未記錄')).toHaveLength(4)
    expect(within(region).getByText('小・深色底・有外框')).toBeVisible()
    expect(within(region).getByText('小・深色底・無外框')).toBeVisible()
  })
})
