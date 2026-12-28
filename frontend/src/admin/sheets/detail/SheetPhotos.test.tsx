import { useState } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { useUnsavedNavigationGuard } from '../../../ui/navigation'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { OfficePhoto } from '../../evidence/api'
import { getOfficePhoto, listOfficePhotos } from '../../evidence/api'
import { DataMemoryRouter } from '../../../testing/DataMemoryRouter'
import { SheetPhotos } from './SheetPhotos'

vi.mock('../../evidence/api', () => ({
  deletePhoto: vi.fn(),
  editOfficePhoto: vi.fn(),
  getOfficePhoto: vi.fn(),
  listOfficePhotos: vi.fn(),
  officeImageUrl: (task: string, photo: string, version: string) =>
    `/api/v1/inspection-tasks/${task}/photos/${photo}/image?variant=${version}`,
}))

const photo = {
  id: 'photo-1',
  task_id: 'sheet-1',
  item_id: 'item-1',
  is_overview: false,
  point_ids: [],
  point_sequences: [1],
  caption: 'DEMO 接頭',
  captured_at: null,
  uploaded_at: '2026-12-20T02:00:00Z',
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
    project_name: 'DEMO 工程',
    item_title: '給水管試壓',
    location: '一樓',
    uploader_name: '林檢查員',
    uploaded_at: '2026-12-20T02:00:00Z',
  },
  layer_render: { render_state: null, effective_size: 'small' },
  voided_at: null,
  void_reason: null,
  deleted_at: null,
  is_non_realtime_capture: false,
  has_layer_overrides: false,
  variants: {
    field: { sha256: 'f', width: 1200, height: 800, byte_size: 1000 },
    office: {
      sha256: 'o',
      width: 1200,
      height: 800,
      byte_size: 1000,
      edit_params: {},
      edited_by: null,
      edited_at: null,
    },
  },
} as unknown as OfficePhoto

const sheet = {
  id: 'sheet-1',
  project_id: 'project-1',
  name: 'DEMO 給水試壓',
  status: 'COMPLETED' as const,
}

function show(
  permissions: string[],
  extra: {
    status?: 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
    lifecycle?: 'ACTIVE' | 'CLOSED' | 'ARCHIVED'
  } = {},
) {
  return render(
    <DataMemoryRouter initialEntries={['/projects/project-1/sheets/sheet-1']}>
      <SheetPhotos
        sheet={{ ...sheet, status: extra.status ?? sheet.status }}
        lifecycle={extra.lifecycle ?? 'ACTIVE'}
        permissions={permissions}
      />
    </DataMemoryRouter>,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(listOfficePhotos).mockResolvedValue({
    items: [photo],
    next_cursor: null,
  } as Awaited<ReturnType<typeof listOfficePhotos>>)
})

describe('查驗單照片分頁（查閱人員也看得到，P05）', () => {
  it('只有 evidence.read 的查閱人員：看得到照片，沒有編修與刪除', async () => {
    show(['evidence.read'])
    expect(await screen.findByText('給水管試壓')).toBeVisible()
    expect(listOfficePhotos).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /編修內業版/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /刪除照片/ })).toBeNull()
  })

  it('沒有 evidence.read：說明沒有權限，也不去讀照片', () => {
    show(['inspection_task.read'])
    expect(screen.getByText('你沒有查看照片的權限。')).toBeVisible()
    expect(listOfficePhotos).not.toHaveBeenCalled()
  })

  it('有 evidence.manage 且單已完成：可以編修，不能刪除', async () => {
    show(['evidence.read', 'evidence.manage'])
    expect(
      await screen.findByRole('button', { name: /編修內業版/ }),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: /刪除照片/ })).toBeNull()
  })

  it('進行中：可編修也可刪除', async () => {
    show(['evidence.read', 'evidence.manage'], { status: 'IN_PROGRESS' })
    expect(
      await screen.findByRole('button', { name: /刪除照片/ }),
    ).toBeVisible()
  })

  it.each(['CLOSED', 'ARCHIVED'] as const)(
    '專案%s：一律唯讀',
    async (lifecycle) => {
      show(['evidence.read', 'evidence.manage'], { lifecycle })
      await screen.findByText('給水管試壓')
      expect(screen.queryByRole('button', { name: /編修內業版/ })).toBeNull()
    },
  )

  it('作廢與已刪除照片的篩選只給有 evidence.read_history 的人', async () => {
    const first = show(['evidence.read'])
    await screen.findByText('給水管試壓')
    expect(screen.queryByRole('option', { name: '已刪除' })).toBeNull()
    first.unmount()
    show(['evidence.read', 'evidence.read_history'])
    await screen.findByText('給水管試壓')
    expect(screen.getByRole('option', { name: '已刪除' })).toBeInTheDocument()
  })
})

describe('照片分頁的呈現（嵌入單頁，不是獨立頁）', () => {
  it('查閱者的下載連結叫「下載照片」，工程師以上維持「下載內業版」', async () => {
    const viewer = show(['evidence.read'])
    expect(await screen.findByRole('link', { name: '下載照片' })).toBeVisible()
    expect(screen.queryByRole('link', { name: '下載內業版' })).toBeNull()
    viewer.unmount()
    show(['evidence.read', 'evidence.manage'])
    expect(
      await screen.findByRole('link', { name: '下載內業版' }),
    ).toBeVisible()
  })

  it('沒有返回連結、標題卡與重新載入鈕；標題不搶焦點', async () => {
    show(['evidence.read'])
    await screen.findByText('給水管試壓')
    expect(screen.queryByRole('link', { name: /返回/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: /｜照片/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '重新載入' })).toBeNull()
    expect(document.activeElement?.tagName).not.toBe('H2')
  })

  it('讀取失敗才出現重新載入', async () => {
    vi.mocked(listOfficePhotos).mockRejectedValueOnce(new Error('down'))
    show(['evidence.read'])
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '照片清單載入失敗',
    )
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    expect(await screen.findByText('給水管試壓')).toBeVisible()
  })

  it('查閱者每張只看到一張主圖（內業版），沒有現場版也沒有對照鈕', async () => {
    show(['evidence.read'])
    await screen.findByText('給水管試壓')
    expect(screen.getAllByRole('img', { name: /^內業版/ })).toHaveLength(1)
    expect(screen.queryByRole('img', { name: /^現場版/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /現場版/ })).toBeNull()
  })

  it('有 evidence.manage 的人可按「看現場版」對照', async () => {
    show(['evidence.read', 'evidence.manage'])
    fireEvent.click(await screen.findByRole('button', { name: '看現場版' }))
    expect(screen.getByRole('img', { name: /^現場版/ })).toBeVisible()
    expect(screen.getByRole('img', { name: /^內業版/ })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '收起現場版' }))
    expect(screen.queryByRole('img', { name: /^現場版/ })).toBeNull()
  })

  it('說明用「檢查項目 1」，時間不附時區，相簿匯入只給查核人員以上', async () => {
    const viewer = show(['evidence.read'])
    await screen.findByText('給水管試壓')
    expect(screen.getByText('檢查項目 1')).toBeVisible()
    expect(screen.queryByText(/對應項次/)).toBeNull()
    expect(document.body).not.toHaveTextContent('Asia/Taipei')
    expect(screen.queryByText('相簿匯入')).toBeNull()
    viewer.unmount()
    show(['evidence.read', 'evidence.read_history'])
    expect(await screen.findByText('相簿匯入')).toBeVisible()
  })

  it('點縮圖開大圖', async () => {
    show(['evidence.read'])
    fireEvent.click(await screen.findByRole('button', { name: /^查看大圖/ }))
    expect(await screen.findByRole('dialog')).toBeVisible()
  })
})

it('嵌入的照片編修共用外層守門，取消離頁仍保留亮度', async () => {
  function Embedded() {
    const [dirty, setDirty] = useState(false)
    const guard = useUnsavedNavigationGuard(dirty)
    return (
      <SheetPhotos
        sheet={sheet}
        lifecycle="ACTIVE"
        permissions={['evidence.read', 'evidence.manage']}
        navigationGuard={guard}
        onPhotoDirtyChange={setDirty}
      />
    )
  }
  vi.mocked(getOfficePhoto).mockResolvedValue(photo)
  const warn = vi.spyOn(console, 'warn')
  const router = createMemoryRouter([
    { path: '/', element: <Embedded /> },
    { path: '/next', element: <h1>DEMO 下一頁</h1> },
  ])
  try {
    render(<RouterProvider router={router} />)
    fireEvent.click(
      await screen.findByRole('button', { name: /^編修內業版，/ }),
    )
    fireEvent.click(await screen.findByRole('tab', { name: '調整' }))
    fireEvent.change(screen.getByRole('slider', { name: /亮度/ }), {
      target: { value: '10' },
    })
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    await act(async () => {
      await router.navigate('/next')
    })
    fireEvent.click(await screen.findByRole('button', { name: '繼續編修' }))
    expect(screen.getByRole('slider', { name: /亮度/ })).toHaveValue('10')
    expect(router.state.location.pathname).toBe('/')
    expect(warn.mock.calls.flat().join(' ')).not.toContain(
      'A router only supports one blocker at a time',
    )
    await act(async () => {
      await router.navigate('/next')
    })
    fireEvent.click(
      await screen.findByRole('button', { name: '放棄編修並離開' }),
    )
    expect(
      await screen.findByRole('heading', { name: 'DEMO 下一頁' }),
    ).toBeInTheDocument()
  } finally {
    warn.mockRestore()
    router.dispose()
  }
})
