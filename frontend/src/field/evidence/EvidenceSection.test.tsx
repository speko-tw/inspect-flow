import { markCameraIntent, readCameraIntent } from './cameraIntent'
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router'
import { Link } from 'react-router'
import { renderWithUploadQueue as render } from '../../testing/renderWithUploadQueue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { waitForFocus } from '../../testing/focus'
import { Notice } from '../../ui/Notice'
import { sha256Hex } from './imageEdit'
import EvidenceSection from './EvidenceSection'
import { formatFieldTime } from '../fieldTime'
import { LEAVE_MESSAGE, LeaveGuard } from './LeaveGuard'
import {
  COVERAGE,
  OVERVIEW,
  jpegWithExif,
  photo,
  uploadedPhoto,
} from './testFixtures'
import type { Coverage, FieldPhoto } from './types'

const webkitCanvasJpeg = new Uint8Array(
  readFileSync(
    resolve('src/field/evidence/fixtures/webkit-canvas-metadata.jpg'),
  ),
)
const cleanWebkitCanvasJpeg = new Uint8Array(
  readFileSync(resolve('src/field/evidence/fixtures/webkit-canvas-clean.jpg')),
)

vi.mock('./imageEdit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./imageEdit')>()),
  // jsdom 不會解碼影像；用 4000×3000 的假來源驗證壓縮尺寸。
  loadImageSource: vi.fn(async () => ({
    image: {} as CanvasImageSource,
    width: 4000,
    height: 3000,
    release: vi.fn(),
  })),
}))

interface CanvasCalls {
  toBlob: Array<{
    width: number
    height: number
    type?: string
    quality?: number
  }>
  puts: Uint8ClampedArray[]
  texts: string[]
}

/** jsdom 沒有畫布；用記錄呼叫的假 2D context 驗證輸出參數。 */
function stubCanvas(): CanvasCalls {
  const calls: CanvasCalls = { toBlob: [], puts: [], texts: [] }
  const context = {
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn((text: string) => calls.texts.push(text)),
    measureText: (text: string) => ({ width: text.length * 14 }),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    getImageData: () => ({
      data: new Uint8ClampedArray([100, 100, 100, 255]),
    }),
    putImageData: (image: { data: Uint8ClampedArray }) =>
      calls.puts.push(image.data),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => context) as never,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
    quality?: number,
  ) {
    calls.toBlob.push({
      width: this.width,
      height: this.height,
      type,
      quality,
    })
    callback(new Blob([webkitCanvasJpeg], { type: 'image/jpeg' }))
  })
  return calls
}

interface Server {
  coverage: Coverage
  photos: FieldPhoto[]
  /** 控制重讀回應順序，驗證並行上傳後不會退回舊覆蓋狀態。 */
  read?: (resource: 'coverage' | 'photos') => Response | Promise<Response>
  /** 回傳 Response 或丟錯；第 n 次（從 0 起）POST 呼叫。 */
  post: (attempt: number) => Response | Promise<Response>
}

/** 假的照片 API：依路徑回覆，並記錄每次 POST 的表單與標頭。 */
function stubApi(server: Server) {
  const posts: Array<{ form: FormData; key: string | null }> = []
  const requests: Array<{ method: string; url: string; body: unknown }> = []
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      requests.push({ method, url, body: init?.body })
      if (method === 'POST') {
        posts.push({
          form: init?.body as FormData,
          key: new Headers(init?.headers).get('Idempotency-Key'),
        })
        return server.post(posts.length - 1)
      }
      if (method === 'PATCH') return Response.json(photo())
      if (method === 'DELETE') return new Response(null, { status: 204 })
      if (server.read) {
        return server.read(url.includes('/evidence') ? 'coverage' : 'photos')
      }
      if (url.includes('/evidence')) return Response.json(server.coverage)
      return Response.json({ items: server.photos, next_cursor: null })
    },
  )
  vi.stubGlobal('fetch', fetcher)
  return { fetcher, posts, requests }
}

const created = () =>
  Response.json(uploadedPhoto({ id: 'photo-new' }), { status: 201 })
const offline = () => {
  throw new TypeError('Failed to fetch')
}

function renderSection(
  props: Partial<Parameters<typeof EvidenceSection>[0]> = {},
  userOverrides: Parameters<typeof currentUserFixture>[0] = {},
) {
  const renderElement = (
    nextProps: Partial<Parameters<typeof EvidenceSection>[0]> = {},
  ) => (
    <CurrentUserProvider
      value={{
        user: currentUserFixture({
          has_field_access: true,
          name_zh: '張先生',
          ...userOverrides,
        }),
        clear: vi.fn(),
      }}
    >
      <MemoryRouter>
        <EvidenceSection
          location={{ zone_name: '一樓', location_text: '東側' }}
          projectName="示範工程甲"
          sheetName="DEMO 分項"
          status="IN_PROGRESS"
          taskId="task-1"
          {...props}
          {...nextProps}
        />
      </MemoryRouter>
    </CurrentUserProvider>
  )
  const view = render(renderElement())
  return {
    ...view,
    rerenderSection: (
      nextProps: Partial<Parameters<typeof EvidenceSection>[0]>,
    ) => view.rerender(renderElement(nextProps)),
  }
}

/**
 * 刪除入口收在修改頁的危險操作區（UDS-R36）：先進修改頁，再按刪除鈕。
 * 已經在修改頁時直接按。
 */
async function openDeleteTrigger() {
  if (!screen.queryByRole('button', { name: /^刪除照片/ })) {
    const [open] = await screen.findAllByRole('button', {
      name: /^修改說明與檢查項目/,
    })
    fireEvent.click(open!)
  }
  fireEvent.click(await screen.findByRole('button', { name: /^刪除照片/ }))
}

const cameraInput = () =>
  screen.getByLabelText('使用相機拍照', { selector: 'input' })
const libraryInput = () =>
  screen.getByLabelText('從相簿選照片', { selector: 'input' })

async function choose(
  buttonName: string,
  input: () => HTMLElement = cameraInput,
  file = new File(['raw'], 'IMG_0001.jpg', { type: 'image/jpeg' }),
) {
  fireEvent.click(await screen.findByRole('button', { name: buttonName }))
  fireEvent.change(input(), { target: { files: [file] } })
  await screen.findByRole('heading', { name: '編修現場照片' })
}

async function confirmEdit() {
  fireEvent.click(screen.getByRole('button', { name: '下一步：歸屬與註記' }))
  await screen.findByRole('heading', { name: '編修完成，請選擇歸屬' })
}

let urlCount = 0

beforeEach(() => {
  urlCount = 0
  URL.createObjectURL = vi.fn(() => `blob:mock-${urlCount++}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const defaultServer = (overrides: Partial<Server> = {}): Server => ({
  coverage: COVERAGE,
  photos: [],
  post: created,
  ...overrides,
})

describe('照片區顯示', () => {
  it('把同一個照片管理器 portal 到檢查項目照片區並保持照片編修可用', async () => {
    const host = document.createElement('section')
    host.setAttribute('aria-label', '檢查項目照片')
    document.body.append(host)
    stubApi(
      defaultServer({
        photos: [photo({ id: 'inline-photo', point_ids: ['point-1'] })],
      }),
    )
    const { container } = renderSection({
      compact: true,
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: 'point-1' },
      photoHost: host,
    })

    const heading = await screen.findByRole('heading', {
      name: '本項照片（1 張）',
    })
    expect(host).toContainElement(heading)
    expect(heading.closest('.evidence-section')).toHaveAttribute(
      'data-presentation',
      'scoped',
    )
    expect(heading.closest('.evidence-section')).toHaveAttribute(
      'data-compact',
      'true',
    )
    expect(container.querySelector('.evidence-section')).toHaveAttribute(
      'data-portaled',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: /修改說明與檢查項目/ }))
    await screen.findByRole('heading', { name: '修改說明與檢查項目' })
    expect(container.querySelector('.evidence-section')).toHaveAttribute(
      'data-portaled',
      'false',
    )
    expect(screen.getByLabelText(/照片註記/)).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() =>
      expect(
        within(host).getByRole('heading', { name: /本項照片/ }),
      ).toHaveFocus(),
    )
    host.remove()
  })

  it('單項照片範圍顯示註記與多項標籤，並保留本人刪除確認取消', async () => {
    stubApi(
      defaultServer({
        photos: [
          photo({
            id: 'shared',
            point_ids: ['point-1', 'point-2'],
            caption: '兩項共用照片',
          }),
          photo({ id: 'other', caption: '另一項照片' }),
          photo({ id: 'overview', is_overview: true, point_ids: [] }),
        ],
      }),
    )
    renderSection({
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: 'point-1' },
    })

    expect(await screen.findByText('兩項共用照片')).toBeVisible()
    expect(
      screen.getByText('檢查項目 1：鋼筋間距、檢查項目 2：續接器鎖固'),
    ).toBeVisible()
    expect(screen.getByText('和第 2 項共用')).toBeVisible()
    expect(screen.queryByText('還沒有上傳照片。')).toBeNull()
    expect(screen.queryByText('另一項照片')).toBeNull()
    expect(screen.queryByText('整體照片（選拍）')).toBeNull()
    await openDeleteTrigger()
    expect(
      await screen.findByRole('heading', { name: '刪除這張照片？' }),
    ).toBeVisible()
    fireEvent.click(
      within(screen.getByRole('group', { name: '刪除這張照片？' })).getByRole(
        'button',
        { name: '取消' },
      ),
    )
    expect(
      screen.queryByRole('heading', { name: '刪除這張照片？' }),
    ).toBeNull()
    // 取消確認後仍在修改頁，不會刪除；離開修改頁後照片還在。
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByText('兩項共用照片')).toBeVisible()
  })

  it('總覽範圍只顯示整體照片，且非本人照片沒有異動操作', async () => {
    stubApi(
      defaultServer({
        photos: [
          photo({
            id: 'overview',
            is_overview: true,
            point_ids: [],
            caption: '整體照片',
            uploaded_by: { name_zh: '林小姐', is_me: false },
          }),
          photo({ id: 'point-photo', caption: '項次照' }),
        ],
      }),
    )
    renderSection({
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: null },
    })
    expect(await screen.findByText('整體照片')).toBeVisible()
    expect(screen.getByText('整體照片（選拍）')).toBeVisible()
    expect(screen.queryByText('項次照')).toBeNull()
    expect(
      screen.queryByRole('button', { name: /修改說明|刪除照片/ }),
    ).toBeNull()
  })

  it.each([
    ['完成任務', { status: 'COMPLETED' as const }],
    ['封存計畫', { planArchived: true }],
  ])('%s 的 scoped 照片仍可看但不可異動', async (_label, props) => {
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection({
      ...props,
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: 'point-2' },
    })
    expect(await screen.findByText('接頭近照')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /修改說明|刪除照片/ }),
    ).toBeNull()
  })

  it('依檢查項目顯示已有幾張、還缺幾張與拍照入口，不顯示識別碼', async () => {
    stubApi(defaultServer())
    const { container } = renderSection()
    const first = await screen.findByRole('group', {
      name: '檢查項目 1：鋼筋間距',
    })
    expect(first).toHaveTextContent('已拍 0 張，需至少 1 張，還差 1 張')
    expect(
      screen.getByRole('group', { name: '檢查項目 2：續接器鎖固' }),
    ).toHaveTextContent('已拍 1 張，需至少 2 張，還差 1 張')
    expect(
      screen.getByRole('button', { name: '拍整體照片（選拍），鋼筋工程' }),
    ).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/item-a|point-1|[0-9a-f]{64}/)
  })

  it('相機與相簿是兩個入口：只有相機帶 capture', async () => {
    stubApi(defaultServer())
    renderSection()
    await screen.findByRole('group', { name: '檢查項目 1：鋼筋間距' })
    expect(cameraInput()).toHaveAttribute('capture')
    expect(cameraInput()).toHaveAttribute('accept', 'image/*')
    expect(libraryInput()).not.toHaveAttribute('capture')
    expect(libraryInput()).toHaveAttribute('accept', 'image/*')
  })

  it('全部檢查項目達標時顯示齊全提示', async () => {
    stubApi(
      defaultServer({ coverage: { ...COVERAGE, all_points_satisfied: true } }),
    )
    renderSection()
    expect(
      await screen.findByText('每個檢查項目都已有足夠的照片。'),
    ).toBeInTheDocument()
  })

  it('任務未開始不讀照片 API、不顯示拍照', () => {
    const { fetcher } = stubApi(defaultServer())
    renderSection({ status: 'PENDING' })
    expect(
      screen.getByText('開始查核後，才能依檢查項目拍照上傳。'),
    ).toBeInTheDocument()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('完成後唯讀：看得到照片，沒有拍照與修改入口', async () => {
    stubApi(defaultServer({ photos: [photo()] }))
    stubCanvas()
    renderSection({ status: 'COMPLETED' })
    expect(await screen.findByText('接頭近照')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /拍照/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /修改說明/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /刪除照片/ })).toBeNull()
  })

  it('封存時即使修改能力已開通，仍保留讀取並停用寫入', async () => {
    const { requests } = stubApi(defaultServer({ photos: [photo()] }))
    renderSection({ planArchived: true })
    expect(await screen.findByText('接頭近照')).toBeVisible()
    expect(
      screen.getByRole('group', { name: '檢查項目 1：鋼筋間距' }),
    ).toHaveTextContent('已拍 0 張，需至少 1 張，還差 1 張')
    expect(
      screen.queryByRole('button', { name: /^拍照|^從相簿選|^拍總覽/ }),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: /修改說明|刪除照片/ }),
    ).toBeNull()
    expect(cameraInput()).toBeDisabled()
    expect(libraryInput()).toBeDisabled()
    fireEvent.change(cameraInput(), {
      target: { files: [new File(['raw'], 'photo.jpg')] },
    })
    expect(screen.queryByRole('heading', { name: '編修現場照片' })).toBeNull()
    expect(requests.every((request) => request.method === 'GET')).toBe(true)
  })

  it('載入失敗顯示說明與重試，不丟出例外', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: { code: 'x' } }, { status: 500 }),
      ),
    )
    renderSection()
    expect(
      await screen.findByRole('heading', { name: '無法載入照片資料' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新載入' })).toBeEnabled()
  })
})

describe('拍照、編修與上傳（FEV-AC03）', () => {
  it('第二步返回編修保留檢查項目、總覽選擇、註記與影像調整', async () => {
    stubCanvas()
    const { posts } = stubApi(defaultServer())
    const onUnsavedChange = vi.fn()
    renderSection({ onUnsavedChange })
    await choose('拍照，檢查項目 1：鋼筋間距')
    fireEvent.click(screen.getByRole('button', { name: '旋轉 90°' }))
    fireEvent.change(screen.getByRole('slider'), {
      target: { value: '35' },
    })
    await confirmEdit()
    fireEvent.click(
      screen.getByRole('checkbox', { name: '檢查項目 2：續接器鎖固' }),
    )
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '保留此段註記' },
    })
    expect(
      screen.getByRole('checkbox', { name: '檢查項目 1：鋼筋間距' }),
    ).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: '上一步' }))

    expect(
      await screen.findByRole('heading', { name: '編修現場照片' }),
    ).toBeVisible()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-0')
    expect(screen.getByRole('slider')).toHaveValue('35')
    await confirmEdit()
    expect(
      screen.getByRole('checkbox', { name: '檢查項目 1：鋼筋間距' }),
    ).toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: '檢查項目 2：續接器鎖固' }),
    ).toBeChecked()
    expect(screen.getByLabelText(/照片註記/)).toHaveValue('保留此段註記')
    expect(onUnsavedChange).toHaveBeenLastCalledWith('upload')
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    await screen.findByText('照片已上傳。')
    expect(posts).toHaveLength(1)
    await waitFor(() => expect(onUnsavedChange).toHaveBeenLastCalledWith(null))
  })

  it('第二步返回編修也保留總覽選擇與註記', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    const sourcePoint = screen
      .getAllByRole('checkbox')
      .find((checkbox) => (checkbox as HTMLInputElement).checked)
    expect(sourcePoint).toBeDefined()
    expect(sourcePoint).toBeChecked()
    const sourcePointName = sourcePoint?.closest('label')?.textContent?.trim()
    fireEvent.click(screen.getByRole('button', { name: '總覽' }))
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '保留總覽註記' },
    })
    fireEvent.click(screen.getByRole('button', { name: '上一步' }))
    await screen.findByRole('heading', { name: '編修現場照片' })
    await confirmEdit()
    expect(screen.getByRole('button', { name: '總覽' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText(/照片註記/)).toHaveValue('保留總覽註記')
    expect(
      screen.queryByRole('group', {
        name: '佐證檢查項目（非總覽必選，可複選）',
      }),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '檢查項目佐證' }))
    expect(
      screen.getByRole('group', {
        name: '佐證檢查項目（非總覽必選，可複選）',
      }),
    ).toBeVisible()
    expect(
      screen.getByRole('checkbox', {
        name: sourcePointName,
      }),
    ).toBeChecked()
  })

  it('旋轉與亮度烘進壓縮後的現場版；上傳欄位正確，原圖不傳', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const calls = stubCanvas()
    const { posts } = stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    // 現場編修只有旋轉、亮度、比較與圖層開關／四角。
    expect(
      screen.queryByRole('button', { name: /裁切|對比|標註|拉直|比例/ }),
    ).toBeNull()
    expect(screen.queryByLabelText(/裁切|對比|標註|拉直|比例/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '旋轉 90°' }))
    fireEvent.change(screen.getByRole('slider'), {
      target: { value: '50' },
    })
    fireEvent.change(screen.getByLabelText('位置'), {
      target: { value: 'top_right' },
    })
    await confirmEdit()
    // 4000×3000 旋轉 90 度後長邊縮到 2560；品質 0.85（FEV-R02、D2）。
    expect(calls.toBlob.at(-1)).toMatchObject({
      width: 1920,
      height: 2560,
      type: 'image/jpeg',
      quality: 0.85,
    })
    // 亮度 +50 的倍率是 1.25，100 變成 125；圖層不烘進像素。
    expect(calls.puts.some((data) => data[0] === 125)).toBe(true)
    expect(
      screen.getByRole('checkbox', { name: '檢查項目 1：鋼筋間距' }),
    ).toBeChecked()
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '接頭近照' },
    })
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    const successNotice = await screen.findByText('照片已上傳。')
    await waitFor(() =>
      expect(scrollIntoView.mock.contexts).toContain(successNotice),
    )

    expect(posts).toHaveLength(1)
    const { form, key } = posts[0]
    expect(key).toMatch(/^[0-9a-f-]{36}$/)
    expect(form.get('item_id')).toBe('item-a')
    expect(form.getAll('point_ids')).toEqual(['point-1'])
    expect(form.get('is_overview')).toBe('false')
    expect(form.get('caption')).toBe('接頭近照')
    expect(form.get('capture_source')).toBe('camera')
    expect(form.get('sha256')).toMatch(/^[0-9a-f]{64}$/)
    expect(form.get('captured_at')).toBeNull()
    expect(JSON.parse(String(form.get('field_edit')))).toEqual({
      rotation: 90,
      brightness: 50,
    })
    expect(JSON.parse(String(form.get('layer')))).toEqual({
      enabled: true,
      corner: 'top_right',
    })
    const file = form.get('file') as File
    expect(file.type).toBe('image/jpeg')
    expect(file.size).toBe(cleanWebkitCanvasJpeg.length)
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(
      cleanWebkitCanvasJpeg,
    )
    expect(form.get('sha256')).toBe(await sha256Hex(file))
  })

  it('從相簿選：capture_source 為 library，帶原檔 EXIF 的拍攝時間', async () => {
    stubCanvas()
    const { posts } = stubApi(defaultServer())
    renderSection()
    const exif = jpegWithExif({
      date: '2026:10:31 10:24:00',
      offset: '+08:00',
    })
    await choose(
      '從相簿選擇，檢查項目 1：鋼筋間距',
      libraryInput,
      new File([exif], 'a.jpg', { type: 'image/jpeg' }),
    )
    await confirmEdit()
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    await screen.findByText('照片已上傳。')
    const { form } = posts[0]
    expect(form.get('capture_source')).toBe('library')
    expect(form.get('captured_at')).toBe('2026-10-31T02:24:00.000Z')
    // 只送壓縮後的 JPEG，沒有原檔名或 EXIF。
    expect((form.get('file') as File).name).toBe('photo.jpg')
  })

  it('整體照片不帶檢查項目，且不要求選檢查項目', async () => {
    stubCanvas()
    const { posts } = stubApi(defaultServer())
    renderSection()
    await choose('拍整體照片（選拍），鋼筋工程')
    await confirmEdit()
    expect(screen.getByRole('button', { name: '總覽' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByRole('group', { name: /佐證檢查項目/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    await screen.findByText('照片已上傳。')
    expect(posts[0].form.get('is_overview')).toBe('true')
    expect(posts[0].form.has('point_ids')).toBe(false)
  })

  it('任務改為已完成後清掉過期的「照片已上傳」提示', async () => {
    stubCanvas()
    stubApi(defaultServer())
    const page = renderSection()
    await choose('拍整體照片（選拍），鋼筋工程')
    await confirmEdit()
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    await screen.findByText('照片已上傳。')
    page.rerender(
      <CurrentUserProvider
        value={{
          user: currentUserFixture({
            has_field_access: true,
            name_zh: '張先生',
          }),
          clear: vi.fn(),
        }}
      >
        <MemoryRouter>
          <EvidenceSection
            location={{ zone_name: '一樓', location_text: '東側' }}
            projectName="示範工程甲"
            sheetName="DEMO 分項"
            status="COMPLETED"
            taskId="task-1"
          />
        </MemoryRouter>
      </CurrentUserProvider>,
    )
    await waitFor(() =>
      expect(screen.queryByText('照片已上傳。')).not.toBeInTheDocument(),
    )
  })

  it('長按比較顯示編修前，放開返回；亮度可重設', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    const compare = screen.getByRole('button', { name: '按住比較編修前' })
    const capturePointer = vi.fn()
    compare.setPointerCapture = capturePointer
    fireEvent.pointerDown(compare, { pointerId: 7 })
    expect(capturePointer).toHaveBeenCalledOnce()
    expect(screen.getByText('編修前')).toBeInTheDocument()
    fireEvent.pointerUp(compare)
    expect(screen.queryByText('編修前')).toBeNull()
    fireEvent.keyDown(compare, { key: ' ' })
    expect(screen.getByText('編修前')).toBeInTheDocument()
    fireEvent.keyUp(compare, { key: ' ' })
    expect(screen.queryByText('編修前')).toBeNull()

    const reset = screen.getByRole('button', { name: '重設旋轉與亮度' })
    expect(reset).toBeDisabled()
    fireEvent.change(screen.getByRole('slider'), {
      target: { value: '-40' },
    })
    expect(reset).toBeEnabled()
    fireEvent.click(reset)
    expect(screen.getByRole('slider')).toHaveValue('0')
  })

  it('畫布捕捉指標，滿 450ms 才比較，外部放開回傳後還原', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    const canvas = screen.getByRole('img', { name: '現場照片與圖層預覽' })
    const capturePointer = vi.fn()
    canvas.setPointerCapture = capturePointer
    const down = new Event('pointerdown', { bubbles: true })
    Object.defineProperty(down, 'pointerId', { value: 17 })
    vi.useFakeTimers()
    fireEvent(canvas, down)
    expect(capturePointer).toHaveBeenCalledWith(17)
    act(() => vi.advanceTimersByTime(449))
    expect(screen.queryByText('編修前')).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.getByText('編修前')).toBeVisible()
    // 捕捉指標後，瀏覽器會把畫布外放開的 pointerup 送回畫布。
    fireEvent.pointerUp(canvas)
    expect(screen.queryByText('編修前')).toBeNull()
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.queryByText('編修前')).toBeNull()
  })

  describe.each(['leave', 'cancel', 'lost'] as const)(
    '畫布指標 %s 的生命週期',
    (ending) => {
      it.each([449, 450])('%dms 結束會清計時器並還原預覽', async (delay) => {
        stubCanvas()
        stubApi(defaultServer())
        renderSection()
        await choose('拍照，檢查項目 1：鋼筋間距')
        const canvas = screen.getByRole('img', { name: '現場照片與圖層預覽' })
        canvas.setPointerCapture = vi.fn()
        vi.useFakeTimers()
        fireEvent.pointerDown(canvas)
        act(() => vi.advanceTimersByTime(delay))
        if (delay === 450) expect(screen.getByText('編修前')).toBeVisible()
        const end = {
          leave: () => fireEvent.pointerLeave(canvas),
          cancel: () => fireEvent.pointerCancel(canvas),
          lost: () =>
            fireEvent(
              canvas,
              new Event('lostpointercapture', {
                bubbles: true,
              }),
            ),
        }
        end[ending]()
        fireEvent.pointerUp(document.body)
        act(() => vi.advanceTimersByTime(1000))
        expect(screen.queryByText('編修前')).toBeNull()
      })
    },
  )

  it('圖層開關與四角改動即時反映在預覽，五欄唯讀且時間待伺服器填入', async () => {
    const calls = stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    await waitFor(() => expect(calls.texts).toContain('示範工程甲'))
    expect(calls.texts).toContain('上傳後以伺服器時間填入')
    calls.texts.length = 0
    fireEvent.click(screen.getByRole('checkbox', { name: '顯示工程圖層' }))
    expect(calls.texts).toHaveLength(0)
    expect(screen.getByLabelText('位置')).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: '顯示工程圖層' }))
    fireEvent.change(screen.getByLabelText('位置'), {
      target: { value: 'bottom_right' },
    })
    expect(calls.texts).toContain('示範工程甲')

    const details = screen
      .getByText('查看圖層完整文字（唯讀）')
      .closest('details') as HTMLElement
    for (const area of within(details).getAllByRole('textbox', {
      hidden: true,
    })) {
      expect(area).toHaveAttribute('readonly')
    }
    expect(
      within(details).getByLabelText('檢驗位置', { selector: 'textarea' }),
    ).toHaveValue('一樓／東側')
    expect(
      within(details).getByLabelText('檢驗人員', { selector: 'textarea' }),
    ).toHaveValue('張先生')
  })

  it('系統帳號上傳預覽的檢驗人員固定顯示系統管理員（#946）', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection(
      {},
      { name_zh: null, email: null, is_admin: true, is_system: true },
    )
    await choose('拍照，檢查項目 1：鋼筋間距')

    const details = screen
      .getByText('查看圖層完整文字（唯讀）')
      .closest('details') as HTMLElement
    const person = within(details).getByLabelText('檢驗人員', {
      selector: 'textarea',
    })
    expect(person).toHaveValue('系統管理員')
    expect(person).not.toHaveValue('admin')
  })

  it('取消編修要先在頁內說明並確認，捨棄後回到清單', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    const box = await screen.findByRole('group', { name: '捨棄這張照片？' })
    expect(box).toHaveTextContent('捨棄後無法找回')
    expect(within(box).getByRole('button', { name: '捨棄變更' })).toHaveClass(
      'btn-danger',
    )
    fireEvent.click(within(box).getByRole('button', { name: '捨棄變更' }))
    expect(
      await screen.findByRole('group', { name: '檢查項目 1：鋼筋間距' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '編修現場照片' })).toBeNull()
  })

  it('非總覽沒選檢查項目：錯誤顯示在欄位旁並聚焦第一個選項', async () => {
    stubCanvas()
    const { posts } = stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    const first = screen.getByRole('checkbox', {
      name: '檢查項目 1：鋼筋間距',
    })
    fireEvent.click(first)
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    const error = await screen.findByText('請至少選擇一個佐證檢查項目。')
    expect(error.closest('fieldset')).not.toBeNull()
    expect(first).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(first).toHaveFocus())
    expect(posts).toHaveLength(0)
  })

  it('無法解碼的照片顯示說明並回到清單', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubCanvas()
    stubApi(defaultServer())
    const imageEdit = await import('./imageEdit')
    vi.mocked(imageEdit.loadImageSource).mockRejectedValueOnce(
      new Error('bad image'),
    )
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', {
        name: '拍照，檢查項目 1：鋼筋間距',
      }),
    )
    fireEvent.change(cameraInput(), {
      target: { files: [new File(['x'], 'bad.jpg')] },
    })
    expect(
      await screen.findByText('無法開啟這張照片，請重新拍攝或改選其他照片。'),
    ).toBeInTheDocument()
  })
})

/**
 * 走到「照片已加入上傳」。`fakeTimers` 要在按下上傳前才啟用：
 * Testing Library 的 findBy 在假計時器下會卡住，所以前面的非同步等待
 * 都先做完，再接管退避用的計時器。
 */
async function startUpload(fakeTimers = false) {
  await choose('拍照，檢查項目 1：鋼筋間距')
  await confirmEdit()
  if (fakeTimers) vi.useFakeTimers()
  fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
  if (!fakeTimers) {
    await screen.findByRole('heading', { name: '上傳狀態' })
  }
}

describe('自動重試與手動重送（FEV-AC10、FEV-AC11）', () => {
  it('縮成任務回饋模式時仍保留失敗訊息與重送佇列', async () => {
    stubCanvas()
    stubApi(defaultServer({ post: offline }))
    const onUnsavedChange = vi.fn()
    const view = renderSection({ onUnsavedChange })
    await startUpload(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(screen.getByRole('button', { name: '手動重送' })).toBeVisible()
    // 已進佇列的失敗照片不再讓頁面回報「有未儲存內容」：站內離頁不問
    // （SHT-R72、FEV-R08）；只有關閉分頁或重新整理才由佇列提醒。
    expect(onUnsavedChange).toHaveBeenLastCalledWith(null)

    view.rerenderSection({ presentation: 'feedback' })

    expect(screen.getByRole('alert')).toHaveTextContent('照片上傳失敗')
    expect(screen.getByRole('button', { name: '手動重送' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: '照片' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '現場照片' })).toBeNull()
  })

  it('前三次網路失敗、第四次成功：只用同一個鍵與同一份內容', async () => {
    stubCanvas()
    const onUploadSuccess = vi.fn()
    const { posts } = stubApi(
      defaultServer({
        post: (attempt) => (attempt < 3 ? offline() : created()),
      }),
    )
    renderSection({ onUploadSuccess })
    await startUpload(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText(/正在重新上傳 1／3/)).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(posts).toHaveLength(4)
    expect(new Set(posts.map((post) => post.key)).size).toBe(1)
    expect(new Set(posts.map((post) => post.form.get('sha256'))).size).toBe(1)
    expect(screen.queryByRole('heading', { name: '上傳狀態' })).toBeNull()
    expect(screen.getByText('照片已上傳。')).toBeInTheDocument()
    expect(onUploadSuccess).toHaveBeenCalledWith(
      {
        itemId: 'item-a',
        pointIds: ['point-1'],
        overview: false,
      },
      {
        itemId: 'item-a',
        pointIds: ['point-1'],
        overview: false,
      },
    )
  })

  it('持續失敗：照片留在畫面、顯示手動重送，重送沿用同一個鍵', async () => {
    stubCanvas()
    let healthy = false
    const { posts } = stubApi(
      defaultServer({ post: () => (healthy ? created() : offline()) }),
    )
    renderSection()
    await startUpload(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(posts).toHaveLength(4)
    expect(
      screen.getByText(/上傳失敗：目前連不上網路，照片仍留在這個畫面/),
    ).toBeInTheDocument()
    expect(screen.getByAltText('待上傳的現場照片')).toBeInTheDocument()
    healthy = true
    fireEvent.click(screen.getByRole('button', { name: '手動重送' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(posts).toHaveLength(5)
    expect(new Set(posts.map((post) => post.key)).size).toBe(1)
    expect(posts[4].form.get('sha256')).toBe(posts[0].form.get('sha256'))
    expect(screen.queryByRole('heading', { name: '上傳狀態' })).toBeNull()
  })

  it('最終失敗揭露錯誤，捷徑聚焦重送，重送成功清除錯誤', async () => {
    stubCanvas()
    const scroll = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    let healthy = false
    stubApi(defaultServer({ post: () => (healthy ? created() : offline()) }))
    renderSection()
    await startUpload(true)
    scroll.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    const notice = screen.getByRole('alert')
    expect(notice).toHaveTextContent('照片上傳失敗')
    expect(notice).toHaveTextContent('到下方上傳狀態按「手動重送」')
    expect(notice).toHaveFocus()
    expect(scroll.mock.contexts).toContain(notice)
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
    expect(screen.queryByText(/照片已加入上傳/)).toBeNull()
    fireEvent.click(within(notice).getByRole('button', { name: '重新上傳' }))
    const retry = screen.getByRole('button', { name: '手動重送' })
    expect(retry).toHaveFocus()
    expect(scroll.mock.contexts).toContain(retry.closest('li'))
    healthy = true
    fireEvent.click(retry)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('照片已上傳。')).toBeInTheDocument()
  })

  it('scoped portal 的失敗捷徑會聚焦待重送照片', async () => {
    stubCanvas()
    stubApi(defaultServer({ post: offline }))
    const photoHost = document.createElement('div')
    document.body.append(photoHost)
    const view = renderSection()
    await startUpload(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    view.rerenderSection({
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: 'point-1' },
      photoHost,
    })
    const notice = within(photoHost).getByRole('alert')
    fireEvent.click(within(notice).getByRole('button', { name: '重新上傳' }))
    expect(
      within(photoHost).getByRole('button', { name: '手動重送' }),
    ).toHaveFocus()
    photoHost.remove()
  })

  it.each(['input', 'textarea', 'select', 'contenteditable'])(
    '非同步失敗時唯一警示承接 %s 焦點，保留輸入內容',
    async (kind) => {
      stubCanvas()
      const scroll = vi.fn()
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: scroll,
      })
      stubApi(defaultServer({ post: offline }))
      const { container } = renderSection()
      await startUpload(true)
      const input = document.createElement(
        kind === 'contenteditable' ? 'div' : kind,
      )
      if (kind === 'contenteditable') {
        input.setAttribute('contenteditable', 'true')
        input.tabIndex = 0
      }
      if (input instanceof HTMLSelectElement) {
        input.add(new Option('DEMO 已選項目', 'DEMO-selected'))
        input.value = 'DEMO-selected'
      } else if (
        input instanceof HTMLInputElement ||
        input instanceof HTMLTextAreaElement
      ) {
        input.value = 'DEMO 尚未送出的內容'
      } else {
        input.textContent = 'DEMO 尚未送出的內容'
      }
      const contentBefore = 'value' in input ? input.value : input.textContent
      container.append(input)
      input.focus()
      expect(input).toHaveFocus()
      scroll.mockClear()
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9000)
      })
      const notice = screen.getByRole('alert')
      expect(notice).toHaveTextContent('照片上傳失敗')
      expect(scroll.mock.contexts).toContain(notice)
      expect(screen.getAllByRole('alert')).toHaveLength(1)
      expect(notice).toHaveFocus()
      expect(focus).toHaveBeenCalledWith({ preventScroll: true })
      expect(scroll.mock.invocationCallOrder[0]).toBeLessThan(
        focus.mock.invocationCallOrder[0],
      )
      expect('value' in input ? input.value : input.textContent).toBe(
        contentBefore,
      )
    },
  )

  it('不可重試的失敗說明重新拍攝，捷徑到失敗列', async () => {
    stubCanvas()
    stubApi(
      defaultServer({
        post: () =>
          Response.json(
            { error: { code: 'evidence.invalid_image' } },
            { status: 422 },
          ),
      }),
    )
    renderSection()
    await startUpload()
    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent('照片上傳失敗')
    expect(notice).toHaveTextContent('重新拍攝或改選照片')
    fireEvent.click(
      within(notice).getByRole('button', {
        name: '查看失敗照片',
      }),
    )
    expect(screen.getByRole('button', { name: '捨棄這張照片' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: '重新上傳' })).toBeNull()
  })

  it.each([
    [413, 'evidence.file_too_large', /照片檔案太大/],
    [422, 'evidence.invalid_image', /照片格式無法辨識/],
    [403, 'permission.denied', /沒有權限/],
    [409, 'evidence.requirement_changed', /標準剛更新/],
  ])('%s 不自動重試，說明原因且只能捨棄', async (status, code, message) => {
    stubCanvas()
    const { posts } = stubApi(
      defaultServer({
        post: () => Response.json({ error: { code } }, { status }),
      }),
    )
    renderSection()
    await startUpload()
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(posts).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '手動重送' })).toBeNull()
    expect(
      screen.getByRole('button', { name: '捨棄這張照片' }),
    ).toBeInTheDocument()
  })

  it.each([
    ['project.closed', '專案已結案'],
    ['project.archived', '專案已封存'],
  ])(
    '頁面開著時專案被改為 %s：照片保留、不叫人捨棄，並提供手動重送（FEV-R08）',
    async (code, label) => {
      stubCanvas()
      const { posts } = stubApi(
        defaultServer({
          post: () => Response.json({ error: { code } }, { status: 409 }),
        }),
      )
      renderSection()
      await startUpload()
      const notice = await screen.findByText(/這張照片還沒上傳/)
      expect(notice).toHaveTextContent(label)
      expect(notice).toHaveTextContent('先不要捨棄')
      expect(notice).not.toHaveTextContent('請捨棄後重新拍攝')
      // 4xx 不自動重試，但專案恢復後可原樣重送。
      expect(posts).toHaveLength(1)
      expect(screen.getByRole('button', { name: '手動重送' })).toBeVisible()
    },
  )

  it('拒絕上傳時將安全的 details 顯示在 console', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    stubCanvas()
    stubApi(
      defaultServer({
        post: () =>
          Response.json(
            {
              error: { code: 'evidence.invalid_image', details: ['metadata'] },
            },
            { status: 422 },
          ),
      }),
    )
    renderSection()
    await startUpload()
    expect(await screen.findByText(/照片格式無法辨識/)).toBeInTheDocument()
    expect(info).toHaveBeenCalledWith('Photo upload rejected:', ['metadata'])
  })

  it('捨棄照片先說明對象與後果，確認後從清單移除並停止重試', async () => {
    stubCanvas()
    const { posts } = stubApi(defaultServer({ post: () => offline() }))
    renderSection()
    await startUpload(true)
    fireEvent.click(screen.getByRole('button', { name: '捨棄這張照片' }))
    const box = screen.getByRole('group', { name: '捨棄這張照片？' })
    expect(box).toHaveTextContent('檢查項目 1：鋼筋間距')
    expect(box).toHaveTextContent('捨棄後無法找回')
    expect(box).toHaveTextContent(
      /這張照片還沒有上傳（.*）。捨棄後無法找回，需要時請重新拍攝。/,
    )
    fireEvent.click(within(box).getByRole('button', { name: '捨棄變更' }))
    expect(screen.queryByRole('heading', { name: '上傳狀態' })).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(posts.length).toBeLessThanOrEqual(1)
  })
})

describe('離開提示（FEV-R15、FEV-AC22）', () => {
  const leave = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event
  }

  it('編修中、待上傳時關閉頁面會被攔下；沒有未完成照片時不攔', async () => {
    stubCanvas()
    stubApi(defaultServer({ post: () => offline() }))
    renderSection()
    await screen.findByRole('group', { name: '檢查項目 1：鋼筋間距' })
    expect(leave().defaultPrevented).toBe(false)
    await startUpload()
    const event = leave()
    expect(event.defaultPrevented).toBe(true)
    expect(LEAVE_MESSAGE).toBe('照片尚未上傳，請勿關閉頁面')
  })

  it('上傳完成後不再攔截', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await startUpload()
    await screen.findByText('照片已上傳。')
    expect(leave().defaultPrevented).toBe(false)
  })

  it('上傳中站內換頁不詢問（FEV-AC11、FEV-AC22）', async () => {
    stubCanvas()
    stubApi(defaultServer({ post: () => new Promise<Response>(() => {}) }))
    const router = createMemoryRouter([
      {
        path: '/',
        element: (
          <CurrentUserProvider
            value={{
              user: currentUserFixture({ has_field_access: true }),
              clear: vi.fn(),
            }}
          >
            <Link to="/other">離開此頁</Link>
            <EvidenceSection
              location={{ zone_name: null, location_text: null }}
              projectName="示範工程甲"
              sheetName="DEMO 分項"
              status="IN_PROGRESS"
              taskId="task-1"
            />
          </CurrentUserProvider>
        ),
      },
      { path: '/other', element: <p>其他頁</p> },
    ])
    render(<RouterProvider router={router} />)
    await startUpload()
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    // 站內離頁不出現任何詢問（FEV-AC11、FEV-AC22）。
    expect(await screen.findByText('其他頁')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '照片尚未上傳' })).toBeNull()
    // 離頁後上傳繼續、換到別張單仍傳到原來那張，見
    // `field/uploadQueue/UploadQueueProvider.test.tsx`。
  })

  it('已進佇列、拍照流程尚未完成的照片離頁仍會先確認', async () => {
    stubCanvas()
    stubApi(defaultServer())
    const router = createMemoryRouter([
      {
        path: '/',
        element: (
          <CurrentUserProvider
            value={{
              user: currentUserFixture({ has_field_access: true }),
              clear: vi.fn(),
            }}
          >
            <Link to="/other">離開此頁</Link>
            <EvidenceSection
              location={{ zone_name: null, location_text: null }}
              projectName="示範工程甲"
              sheetName="DEMO 分項"
              status="IN_PROGRESS"
              taskId="task-1"
            />
          </CurrentUserProvider>
        ),
      },
      { path: '/other', element: <p>其他頁</p> },
    ])
    render(<RouterProvider router={router} />)
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    const box = await screen.findByRole('group', { name: '照片尚未上傳' })
    expect(box).toHaveTextContent(LEAVE_MESSAGE)
    fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: '照片尚未上傳' })).toBeNull(),
    )
    expect(router.state.location.pathname).toBe('/')
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    const again = await screen.findByRole('group', { name: '照片尚未上傳' })
    fireEvent.click(within(again).getByRole('button', { name: '捨棄變更' }))
    expect(await screen.findByText('其他頁')).toBeInTheDocument()
  })
})

describe('不留下本機資料（FEV-AC11）', () => {
  it('整個拍照到上傳流程不寫 localStorage、IndexedDB、Cache API', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await screen.findByRole('group', { name: '檢查項目 1：鋼筋間距' })
    // 外觀偏好等既有功能可能寫 localStorage；從這裡起只看照片流程。
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const open = vi.fn()
    const cachesOpen = vi.fn()
    vi.stubGlobal('indexedDB', { open })
    vi.stubGlobal('caches', { open: cachesOpen, match: cachesOpen })
    await startUpload()
    await screen.findByText('照片已上傳。')
    expect(setItem).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(cachesOpen).not.toHaveBeenCalled()
  })
})

describe('修改與刪除（T5 真端點對齊）', () => {
  it('只有拍照者本人看得到修改與刪除入口，且與新增入口分開', async () => {
    stubCanvas()
    stubApi(defaultServer({ photos: [photo(), OVERVIEW] }))
    renderSection()
    expect(await screen.findByText('接頭近照')).toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /^修改說明與檢查項目/ }),
    ).toHaveLength(1)
    // 刪除只在修改頁的危險操作區，清單上不放刪除鈕（UDS-R36）。
    expect(screen.queryByRole('button', { name: /^刪除照片/ })).toBeNull()
    expect(screen.getByText('整體照片（選拍）')).toBeInTheDocument()
    expect(screen.getByText('這是其他人上傳的照片，只能查看。')).toBeVisible()
    expect(
      screen.getAllByText('檢查項目 2：續接器鎖固').length,
    ).toBeGreaterThan(0)
  })

  it('修改註記與檢查項目：送出 caption 與 point_ids', async () => {
    stubCanvas()
    const { requests } = stubApi(defaultServer({ photos: [photo()] }))
    renderSection({
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: 'point-2' },
    })
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    expect(
      await screen.findByRole('heading', { name: '修改說明與檢查項目' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /整體照片/ })).toBeDisabled()
    fireEvent.click(
      screen.getByRole('checkbox', { name: '檢查項目 1：鋼筋間距' }),
    )
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '  已補充  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認儲存' }))
    expect(
      await screen.findByText('已儲存照片說明與檢查項目。'),
    ).toBeInTheDocument()
    expect(screen.getByText('接頭近照')).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^修改說明與檢查項目/ }),
    ).toBeVisible()
    const patch = requests.find((request) => request.method === 'PATCH')
    expect(JSON.parse(String(patch?.body))).toEqual({
      caption: '已補充',
      point_ids: ['point-2', 'point-1'],
    })
  })

  it('修改失敗時錯誤留在儲存確認框，註記保留', async () => {
    stubCanvas()
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    await screen.findByRole('heading', { name: '修改說明與檢查項目' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'evidence.task_locked' } },
          { status: 409 },
        ),
      ),
    )
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '保留我' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認儲存' }))
    const box = screen.getByRole('group', { name: '儲存照片說明與檢查項目？' })
    const alert = await within(box).findByRole('alert')
    expect(alert.textContent).toBe(
      '這張查驗單目前只能查看照片，可能已完成或取消。請返回我的查驗單確認狀態。',
    )
    expect(screen.getByLabelText(/照片註記/)).toHaveValue('保留我')
  })

  it('系統帳號上傳的卡片寫系統管理員，缺姓名才寫未記錄人員（#946）', async () => {
    stubCanvas()
    stubApi(
      defaultServer({
        photos: [
          photo({
            id: 'photo-system',
            uploaded_by: { name_zh: '系統管理員', is_me: false },
          }),
          photo({
            id: 'photo-missing',
            uploaded_by: { name_zh: null, is_me: false },
          }),
        ],
      }),
    )
    renderSection()
    const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
    expect(await within(group).findAllByText(/系統管理員於/)).not.toHaveLength(
      0,
    )
    expect(within(group).queryAllByText(/未記錄人員於/)).not.toHaveLength(0)
  })

  it('刪除先說明對象與後果，確認鈕是危險樣式，確認後送出 DELETE', async () => {
    stubCanvas()
    const { requests } = stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    await openDeleteTrigger()
    const box = await screen.findByRole('group', { name: '刪除這張照片？' })
    expect(box).toHaveTextContent('接頭近照')
    expect(box).toHaveTextContent('檢查項目 2：續接器鎖固')
    expect(box).toHaveTextContent('不再計入')
    expect(box).toHaveTextContent(
      /刪除後這張照片不再計入「已拍幾張」，現場清單也看不到；需要時請重新拍攝。/,
    )
    const confirm = within(box).getByRole('button', { name: '確認刪除' })
    expect(confirm).toHaveClass('btn-danger')
    fireEvent.click(confirm)
    const group = await screen.findByRole('region', {
      name: '鋼筋工程的照片',
    })
    expect(await within(group).findByText('已刪除照片。')).toBeVisible()
    expect(requests.some((request) => request.method === 'DELETE')).toBe(true)
  })
})

describe('T5 操作附近的拒絕說明', () => {
  it.each([403, 409])(
    'DELETE %s 錯誤留在操作照片區且完整顯示白話文案',
    async (status) => {
      stubCanvas()
      const { fetcher } = stubApi(defaultServer({ photos: [photo()] }))
      const original = fetcher.getMockImplementation()!
      renderSection()
      await openDeleteTrigger()
      const box = screen.getByRole('group', { name: '刪除這張照片？' })
      const code =
        status === 403 ? 'permission.denied' : 'evidence.photo_locked'
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
          init?.method === 'DELETE'
            ? Response.json({ error: { code } }, { status })
            : original(input, init),
        ),
      )
      fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))
      const container =
        status === 403
          ? box
          : await screen.findByRole('region', {
              name: '鋼筋工程的照片',
            })
      const alert = await within(container).findByRole('alert')
      expect(alert.textContent).toBe(
        status === 403
          ? '你目前沒有權限在這張查驗單新增、修改或刪除照片。請返回我的查驗單確認。'
          : '這張照片已被鎖定，不能修改或刪除。',
      )
      expect(alert).not.toHaveTextContent(code)
      expect(screen.getByText('接頭近照')).toBeVisible()
    },
  )

  it('總覽修改不送檢查項目且清空註記送 null', async () => {
    stubCanvas()
    const { requests } = stubApi(
      defaultServer({ photos: [photo({ is_overview: true, point_ids: [] })] }),
    )
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
    fireEvent.click(await screen.findByRole('button', { name: '確認儲存' }))
    await screen.findByText('已儲存照片說明與檢查項目。')
    expect(
      JSON.parse(String(requests.find((r) => r.method === 'PATCH')?.body)),
    ).toEqual({ caption: null })
  })
})

describe('縮圖的圖層預覽（FEV-R23）', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        naturalWidth = 1200
        naturalHeight = 800
        set src(_value: string) {
          setTimeout(() => this.onload?.(), 0)
        }
      },
    )
  })

  it('用讀回的 layer 與 labels 在前端合成；圖層關閉就不畫', async () => {
    const calls = stubCanvas()
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    await waitFor(() => expect(calls.texts).toContain('示範工程甲'))
    expect(calls.texts).toContain('2026/10/31 10:24')
  })

  it('圖層關閉時縮圖沒有標示文字', async () => {
    const calls = stubCanvas()
    const closed = photo({
      layer: { ...photo().layer, enabled: false },
    })
    stubApi(defaultServer({ photos: [closed] }))
    renderSection()
    await screen.findByRole('img', { name: '接頭近照' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(calls.texts).toEqual([])
  })
})

describe('T5 修改入口與狀態說明', () => {
  it('預設開放本人修改，送出先確認且成功訊息留在照片區', async () => {
    stubCanvas()
    const server = defaultServer({ photos: [photo()] })
    const { requests } = stubApi(server)
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    fireEvent.change(screen.getByLabelText(/照片註記/), {
      target: { value: '新註記' },
    })
    fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
    const box = await screen.findByRole('group', {
      name: '儲存照片說明與檢查項目？',
    })
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false)
    await waitForFocus(() => within(box).getByRole('button', { name: '取消' }))
    fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
    const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
    expect(
      await within(group).findByText('已儲存照片說明與檢查項目。'),
    ).toBeVisible()
  })

  it.each(['COMPLETED', 'CANCELLED'] as const)(
    '任務 %s 有唯讀原因',
    async (status) => {
      stubCanvas()
      stubApi(defaultServer({ photos: [photo()] }))
      renderSection({ status })
      await screen.findByText('接頭近照')
      expect(
        screen.getByText(
          status === 'COMPLETED'
            ? /查驗已完成，照片不能直接新增、修改或刪除。要修改請按「更正這一項」/
            : /查驗單已作廢，照片只能查看，無法新增、修改或刪除。/,
        ),
      ).toBeVisible()
      expect(
        screen.queryByRole('button', { name: /修改說明與檢查項目|刪除照片/ }),
      ).toBeNull()
    },
  )
})

/** 以不同 GET 快照驗證寫入後同步；延遲承諾能確定在途狀態。 */
function mutationApi() {
  const state = {
    photos: [photo()],
    coverage: structuredClone(COVERAGE),
    reads: { coverage: 0, photos: 0 },
    failReads: false,
    readBarrier: Promise.resolve(),
    patch: async (): Promise<Response> => Response.json(photo()),
    remove: async (): Promise<Response> => new Response(null, { status: 204 }),
  }
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') return state.patch()
      if (init?.method === 'DELETE') return state.remove()
      const kind = String(input).includes('/evidence') ? 'coverage' : 'photos'
      state.reads[kind]++
      await state.readBarrier
      if (state.failReads) throw new TypeError('read failed')
      return Response.json(
        kind === 'coverage'
          ? state.coverage
          : {
              items: state.photos,
              next_cursor: null,
            },
      )
    },
  )
  vi.stubGlobal('fetch', fetcher)
  return { state, fetcher }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

async function openModifyConfirmation() {
  fireEvent.click(
    await screen.findByRole('button', {
      name: /^修改說明與檢查項目/,
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
  return screen.findByRole('group', { name: '儲存照片說明與檢查項目？' })
}

async function openDeleteConfirmation() {
  await openDeleteTrigger()
  return screen.findByRole('group', { name: '刪除這張照片？' })
}

describe('修改刪除的同步與操作安全', () => {
  beforeEach(() => {
    stubCanvas()
  })

  it('PATCH 成功後 GET 失敗，在照片區保留已儲存但未更新的警告', async () => {
    const { state } = mutationApi()
    renderSection()
    const box = await openModifyConfirmation()
    state.failReads = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
    const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
    const alert = await within(group).findByRole('alert')
    expect(alert.textContent).toBe('已儲存，但畫面可能不是最新，請重新整理。')
    expect(screen.queryByText('已儲存照片說明與檢查項目。')).toBeNull()
    expect(state.reads).toEqual({ coverage: 2, photos: 2 })
  })

  it('PATCH 成功後重讀兩種 GET，畫面使用第二次的註記與覆蓋數', async () => {
    const { state } = mutationApi()
    state.patch = async () => {
      state.photos = [photo({ caption: '伺服器最新註記' })]
      Object.assign(state.coverage.items[0].points[0], {
        photo_count: 3,
        missing_count: 0,
        satisfied: true,
      })
      return Response.json(photo())
    }
    renderSection()
    const box = await openModifyConfirmation()
    fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
    expect(
      await screen.findByRole('heading', {
        name: '伺服器最新註記',
      }),
    ).toBeVisible()
    expect(
      screen.getByRole('group', { name: '檢查項目 1：鋼筋間距' }),
    ).toHaveTextContent('已拍 3 張，需至少 1 張 ✓')
    expect(state.reads).toEqual({ coverage: 2, photos: 2 })
  })

  it('DELETE 在途與重讀期間鎖住同張和別張照片，不重複送出', async () => {
    const { state, fetcher } = mutationApi()
    state.photos.push(photo({ id: 'photo-2', caption: '第二張' }))
    const deleting = deferred<Response>()
    const reading = deferred<void>()
    state.remove = () => deleting.promise
    renderSection()
    const box = await openDeleteConfirmation()
    const trigger = screen.getByRole('button', { name: /^刪除照片/ })
    const confirm = within(box).getByRole('button', { name: '確認刪除' })
    act(() => {
      confirm.click()
      confirm.click()
    })
    // 修改頁只有一個刪除入口；送出中它與取消都鎖住，連按只送出一次。
    expect(trigger).toBeDisabled()
    fireEvent.click(trigger)
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE'),
    ).toHaveLength(1)
    state.readBarrier = reading.promise
    await act(async () => {
      deleting.resolve(new Response(null, { status: 204 }))
    })
    expect(trigger).toBeDisabled()
    expect(within(box).getByRole('button', { name: '取消' })).toBeDisabled()
    state.photos = []
    await act(async () => {
      reading.resolve()
    })
    const group = await screen.findByRole('region', {
      name: '鋼筋工程的照片',
    })
    await within(group).findByText('已刪除照片。')
  })

  it.each(['PATCH', 'DELETE'] as const)(
    '%s 遇到已刪除的鎖定時重讀清單與覆蓋',
    async (method) => {
      const { state } = mutationApi()
      const rejected = async () => {
        state.photos = []
        return Response.json(
          {
            error: {
              code: 'evidence.photo_locked',
              details: { reason: 'deleted' },
            },
          },
          { status: 409 },
        )
      }
      if (method === 'PATCH') state.patch = rejected
      else state.remove = rejected
      renderSection()
      const box = await (method === 'PATCH'
        ? openModifyConfirmation()
        : openDeleteConfirmation())
      fireEvent.click(
        within(box).getByRole('button', {
          name: method === 'PATCH' ? '確認儲存' : '確認刪除',
        }),
      )
      const group = await screen.findByRole('region', {
        name: '鋼筋工程的照片',
      })
      const alert = await within(group).findByRole('alert')
      expect(alert.textContent).toBe('這張照片已被刪除。')
      expect(state.reads).toEqual({ coverage: 2, photos: 2 })
      expect(screen.queryByRole('heading', { name: '接頭近照' })).toBeNull()
    },
  )

  it.each(['PATCH', 'DELETE'] as const)('%s 404 也重讀', async (method) => {
    const { state } = mutationApi()
    const rejected = async () => {
      state.photos = []
      return Response.json({ error: { code: 'not_found' } }, { status: 404 })
    }
    if (method === 'PATCH') state.patch = rejected
    else state.remove = rejected
    renderSection()
    const box = await (method === 'PATCH'
      ? openModifyConfirmation()
      : openDeleteConfirmation())
    fireEvent.click(
      within(box).getByRole('button', {
        name: method === 'PATCH' ? '確認儲存' : '確認刪除',
      }),
    )
    await waitFor(() =>
      expect(state.reads).toEqual({ coverage: 2, photos: 2 }),
    )
    const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
    const alert = await within(group).findByRole('alert')
    expect(alert.textContent).toBe('找不到這張照片，可能已被刪除。')
  })

  it('取消修改確認後回到儲存修改，重新開啟不保留舊錯誤', async () => {
    const { state } = mutationApi()
    state.patch = async () =>
      Response.json(
        {
          error: {
            code: 'evidence.invalid_target',
          },
        },
        { status: 422 },
      )
    renderSection()
    const box = await openModifyConfirmation()
    fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
    const alert = await within(box).findByRole('alert')
    expect(alert.textContent).toBe(
      '選的檢查項目與這個檢查表不符。請按「返回修改」重新選擇檢查項目。',
    )
    await waitFor(() => expect(alert).toHaveFocus())
    expect(alert).toHaveAttribute('tabindex', '-1')
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: '儲存修改',
        }),
      ).toHaveFocus(),
    )
    fireEvent.click(screen.getByRole('button', { name: '儲存修改' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('刪除拒絕聚焦錯誤；取消回原刪除鈕，重新確認清掉錯誤', async () => {
    const { state } = mutationApi()
    state.remove = async () =>
      Response.json(
        {
          error: {
            code: 'permission.denied',
          },
        },
        { status: 403 },
      )
    renderSection()
    await openDeleteTrigger()
    const trigger = screen.getByRole('button', { name: /^刪除照片/ })
    const box = await screen.findByRole('group', { name: '刪除這張照片？' })
    fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))
    const alert = await within(box).findByRole('alert')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(alert).toHaveAttribute('tabindex', '-1')
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(trigger).toHaveFocus()
    fireEvent.click(trigger)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('開啟刪除確認後改點修改，返回清單不再顯示舊確認框', async () => {
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    await openDeleteConfirmation()
    // 確認框展開時直接離開修改頁（頁面底部的取消），再回來不得殘留舊確認框。
    fireEvent.click(
      within(screen.getByRole('group', { name: '照片操作' })).getByRole(
        'button',
        { name: '取消' },
      ),
    )
    await screen.findByRole('heading', { name: '已上傳照片（1 張）' })
    expect(screen.queryByRole('group', { name: '刪除這張照片？' })).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    await screen.findByRole('heading', { name: '修改說明與檢查項目' })
    expect(screen.queryByRole('group', { name: '刪除這張照片？' })).toBeNull()
  })

  it('刪除成功後聚焦已上傳照片標題', async () => {
    const { state } = mutationApi()
    state.remove = async () => {
      state.photos = []
      return new Response(null, { status: 204 })
    }
    renderSection()
    const box = await openDeleteConfirmation()
    fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))
    const group = await screen.findByRole('region', {
      name: '鋼筋工程的照片',
    })
    await within(group).findByText('已刪除照片。')
    await waitFor(() =>
      expect(
        screen.getByRole('heading', {
          name: '已上傳照片（0 張）',
        }),
      ).toHaveFocus(),
    )
  })

  it.each([
    { status: 'COMPLETED' as const },
    { status: 'CANCELLED' as const },
    { planArchived: true },
  ])('靜態唯讀橫幅不在開頁捲動畫面 %j', async (props) => {
    mutationApi()
    const scroll = vi.fn()
    const prior = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    )
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    try {
      const positive = render(<Notice>主動操作回饋</Notice>)
      expect(scroll).toHaveBeenCalled()
      positive.unmount()
      scroll.mockClear()
      renderSection(props)
      await screen.findByText('接頭近照')
      expect(scroll).not.toHaveBeenCalled()
    } finally {
      if (prior)
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', prior)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('PATCH 200 形狀不符仍驗證並重讀，不誤報離線', async () => {
    const { state } = mutationApi()
    const reading = deferred<void>()
    state.patch = async () => {
      state.readBarrier = reading.promise
      return Response.json({ unexpected: true })
    }
    renderSection()
    const box = await openModifyConfirmation()
    fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
    expect(
      await within(box).findByText('已送出，正在重新整理。'),
    ).toBeVisible()
    expect(screen.queryByText(/連不上網路/)).toBeNull()
    await act(async () => {
      reading.resolve()
    })
    await waitFor(() =>
      expect(state.reads).toEqual({ coverage: 2, photos: 2 }),
    )
    const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
    expect(
      await within(group).findByText('已重新整理照片，請確認更新結果。'),
    ).toBeVisible()
  })
})

describe('刪除重讀失敗', () => {
  it('DELETE 已成功但 GET 失敗，不把舊清單當成最新且聚焦警告', async () => {
    stubCanvas()
    const { state } = mutationApi()
    renderSection()
    const box = await openDeleteConfirmation()
    state.remove = async () => {
      state.failReads = true
      return new Response(null, { status: 204 })
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))
    const group = await screen.findByRole('region', {
      name: '鋼筋工程的照片',
    })
    const alert = await within(group).findByRole('alert')
    expect(alert.textContent).toBe('已刪除，但畫面可能不是最新，請重新整理。')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(screen.queryByText('已刪除照片。')).toBeNull()
    expect(state.reads).toEqual({ coverage: 2, photos: 2 })
  })
})

it('PATCH 重讀時原照已消失，結果仍留在原項目的照片區', async () => {
  stubCanvas()
  const { state } = mutationApi()
  state.patch = async () => {
    state.photos = []
    return Response.json(photo())
  }
  renderSection()
  const box = await openModifyConfirmation()
  fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
  const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
  const status = await within(group).findByRole('status')
  expect(status.textContent).toBe('已儲存照片說明與檢查項目。')
})

it.each([200, 202])(
  'PATCH %s 非JSON成功本文會重讀，不重送或顯示失敗',
  async (status) => {
    stubCanvas()
    const { state, fetcher } = mutationApi()
    const reading = deferred<void>()
    state.patch = async () => {
      state.readBarrier = reading.promise
      state.photos = [photo({ caption: '非JSON後讀回的註記' })]
      return new Response('<html>unexpected</html>', {
        status,
        headers: { 'Content-Type': 'text/html' },
      })
    }
    renderSection()
    const box = await openModifyConfirmation()
    fireEvent.click(within(box).getByRole('button', { name: '確認儲存' }))
    expect(
      await within(box).findByText('已送出，正在重新整理。'),
    ).toBeVisible()
    expect(within(box).queryByRole('alert')).toBeNull()
    await act(async () => {
      reading.resolve()
    })
    const group = await screen.findByRole('region', { name: '鋼筋工程的照片' })
    const result = await within(group).findByRole('status')
    expect(result.textContent).toBe('已重新整理照片，請確認更新結果。')
    expect(
      within(group).getByRole('heading', {
        name: '非JSON後讀回的註記',
      }),
    ).toBeVisible()
    expect(state.reads).toEqual({ coverage: 2, photos: 2 })
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
    ).toHaveLength(1)
  },
)

describe('照片身分與拍攝資訊', () => {
  it.each([
    { caption: null, captured_at: null },
    { caption: '閥件標示', captured_at: '2026-10-30T06:50:00Z' },
  ])('刪除確認以人員與時間指認，不以缺少註記命名 %j', async (values) => {
    stubCanvas()
    const p = photo(values)
    stubApi(defaultServer({ photos: [p] }))
    const { container } = renderSection()
    const time = formatFieldTime(values.captured_at ?? p.uploaded_at)
    const action = values.captured_at ? '拍攝' : '上傳'
    // T26-1：時間為「YYYY/M/D HH:mm」，數字與中文之間留空格。
    const identity = `張先生於 ${time} ${action}的照片`
    expect(time).toMatch(/^\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}$/)
    expect(
      await screen.findByRole('button', {
        name: `修改說明與檢查項目，${identity}`,
      }),
    ).toBeInTheDocument()
    expect(container.querySelector('small')?.textContent).toBe(identity)
    const box = await openDeleteConfirmation()
    expect(
      screen.getByRole('button', { name: `刪除照片，${identity}` }),
    ).toBeInTheDocument()
    expect(box.querySelector('p')?.textContent).toBe(
      `要刪除${identity}（檢查項目 2：續接器鎖固）？`,
    )
    if (values.caption) {
      expect(within(box).getByText('註記：閥件標示').textContent).toBe(
        '註記：閥件標示',
      )
    } else {
      expect(box).not.toHaveTextContent('未填註記')
      expect(within(box).queryByText(/^註記：/)).toBeNull()
    }
  })

  it('新增畫面的捨棄入口仍先確認而且可繼續編輯', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    const form = screen.getByRole('region', { name: '編修完成，請選擇歸屬' })
    const abandon = within(form).getByRole('button', {
      name: '捨棄這張照片',
    })
    expect(
      within(form).queryByRole('button', { name: '返回查驗單' }),
    ).toBeNull()
    fireEvent.click(abandon)
    const box = await screen.findByRole('group', { name: /^捨棄.*照片/ })
    expect(form).toHaveClass('evidence-confirming')
    // UDS-R24：底部列留著但停用，原因在確認框與列之間，不卸載。
    const bar = screen.getByRole('group', { name: '照片操作' })
    const upload = within(bar).getByRole('button', { name: '上傳這張照片' })
    const back = within(bar).getByRole('button', { name: '上一步' })
    expect(upload).toBeDisabled()
    expect(back).toBeDisabled()
    const reason = screen.getByText('請先回答上方的確認')
    expect(upload).toHaveAccessibleDescription('請先回答上方的確認')
    expect(
      box.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      reason.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
    expect(
      screen.getByRole('region', { name: '編修完成，請選擇歸屬' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('請先回答上方的確認')).toBeNull()
    expect(upload).toBeEnabled()
    expect(back).toBeEnabled()
  })

  it('修改頁按「儲存修改」後的確認框：底部列停用並提示，不卸載', async () => {
    stubCanvas()
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    const bar = await screen.findByRole('group', { name: '照片操作' })
    const save = within(bar).getByRole('button', { name: '儲存修改' })
    const cancel = within(bar).getByRole('button', { name: '取消' })
    fireEvent.click(save)
    const box = await screen.findByRole('group', {
      name: '儲存照片說明與檢查項目？',
    })
    expect(bar).toBeVisible()
    expect(save).toBeDisabled()
    expect(cancel).toBeDisabled()
    const reason = screen.getByText('請先回答上方的確認')
    expect(save).toHaveAccessibleDescription('請先回答上方的確認')
    expect(
      box.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      reason.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(within(box).getByRole('button', { name: '取消' }))
    expect(screen.queryByText('請先回答上方的確認')).toBeNull()
    expect(save).toBeEnabled()
    expect(cancel).toBeEnabled()
  })

  it('檢查項目佐證分段預設選取，總覽切換不保留檢查項目提交值', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    const overview = screen.getByRole('button', { name: '總覽' })
    expect(overview).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(overview)
    expect(screen.queryByRole('group', { name: /佐證檢查項目/ })).toBeNull()
    expect(screen.getByText(/整體照片屬於整個檢查表/)).toBeVisible()
  })

  it('修改標題下有同源縮圖及alt，確認框也指認原照片', async () => {
    stubCanvas()
    const sources: string[] = []
    vi.stubGlobal(
      'Image',
      class {
        onload = null
        onerror = null
        set src(value: string) {
          sources.push(value)
        }
      },
    )
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    const form = screen.getByRole('region', { name: '修改說明與檢查項目' })
    expect(
      within(form).getByRole('img', { name: '修改中的照片：接頭近照' }),
    ).toBeInTheDocument()
    expect(sources.length).toBeGreaterThanOrEqual(2)
    expect(sources.at(-1)).toBe(sources[0])
    expect(sources[0]).toContain('variant=field')
    fireEvent.click(within(form).getByRole('button', { name: '儲存修改' }))
    const box = await screen.findByRole('group', {
      name: '儲存照片說明與檢查項目？',
    })
    expect(box).toHaveTextContent('張先生')
    expect(box).toHaveTextContent('上傳的照片')
  })

  it('亮度是帶正負號的純文字，滑桿有可讀值', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    const slider = screen.getByRole('slider') as HTMLInputElement
    for (const [value, text] of [
      [0, '0'],
      [15, '+15'],
      [-20, '-20'],
    ] as const) {
      fireEvent.change(slider, { target: { value: String(value) } })
      expect(slider).toHaveAccessibleName('亮度')
      expect(slider).toHaveAttribute('aria-valuetext', text)
      const label = slider.labels?.[0]
      expect(label?.querySelector('.evidence-value')?.tagName).toBe('SPAN')
      expect(label?.querySelector('.evidence-value')?.textContent).toBe(text)
      expect(label?.querySelector('output')).toBeNull()
    }
  })

  it('POP使用離開問句，PUSH卡片與beforeunload仍沿用原文', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: (
            <>
              <Link to="/other">離開此頁</Link>
              <LeaveGuard active kind="upload" />
            </>
          ),
        },
        { path: '/other', element: <p>其他頁</p> },
      ],
      { initialEntries: ['/other', '/'], initialIndex: 1 },
    )
    render(<RouterProvider router={router} />)
    await act(async () => {
      await router.navigate(-1)
    })
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      '照片尚未上傳，離開後照片會消失。要離開嗎？',
    )
    expect(router.state.location.pathname).toBe('/')
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    const box = await screen.findByRole('group', { name: '照片尚未上傳' })
    expect(box.querySelector('p')?.textContent).toBe(
      '照片尚未上傳，請勿關閉頁面。離開後，還沒上傳的照片會消失，無法找回。',
    )
    expect(confirm).toHaveBeenCalledTimes(1)
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    expect(LEAVE_MESSAGE).toBe('照片尚未上傳，請勿關閉頁面')
  })

  it('修改畫面的站內導覽與 POP 提示都說明未儲存修改', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    stubApi(defaultServer({ photos: [photo()] }))
    const router = createMemoryRouter(
      [
        {
          path: '/task',
          element: (
            <CurrentUserProvider
              value={{
                user: currentUserFixture({
                  has_field_access: true,
                  name_zh: '張先生',
                }),
                clear: vi.fn(),
              }}
            >
              <>
                <Link to="/other">離開此頁</Link>
                <EvidenceSection
                  location={{ zone_name: '一樓', location_text: '東側' }}
                  projectName="示範工程甲"
                  sheetName="DEMO 分項"
                  status="IN_PROGRESS"
                  taskId="task-1"
                />
              </>
            </CurrentUserProvider>
          ),
        },
        { path: '/other', element: <p>其他頁</p> },
      ],
      { initialEntries: ['/other', '/task'], initialIndex: 1 },
    )
    render(<RouterProvider router={router} />)
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    await screen.findByRole('heading', { name: '修改說明與檢查項目' })
    await act(async () => {
      await router.navigate(-1)
    })
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      '修改尚未儲存，離開後這次的修改會消失。要離開嗎？',
    )
    expect(router.state.location.pathname).toBe('/task')
    fireEvent.click(screen.getByRole('link', { name: '離開此頁' }))
    const box = await screen.findByRole('group', { name: '修改尚未儲存' })
    expect(
      within(box).getByText('離開後，這次的修改會消失；照片本身不受影響。'),
    ).toBeInTheDocument()
    expect(
      within(box).getByRole('button', { name: '捨棄變更' }),
    ).toBeInTheDocument()
    expect(
      within(box).getByRole('button', { name: '繼續編輯' }),
    ).toBeInTheDocument()
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})

describe('過時照片操作的回饋', () => {
  it('重讀後找不到原項目時把錯誤放在照片標題下並聚焦', async () => {
    const { state } = mutationApi()
    state.remove = async () => {
      state.coverage = { ...state.coverage, items: [] }
      state.photos = []
      return Response.json({ error: { code: 'not_found' } }, { status: 404 })
    }
    renderSection()
    const box = await openDeleteConfirmation()
    fireEvent.click(within(box).getByRole('button', { name: '確認刪除' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('找不到這張照片，可能已被刪除。')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(alert.previousElementSibling).toHaveTextContent(
      '已上傳照片（0 張）',
    )
  })
})

describe('照片重讀競態', () => {
  it.each(['success', 'error'] as const)(
    '連續上傳後，舊重讀以 %s 結束不覆蓋最新照片與覆蓋數',
    async (ending) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      stubCanvas()
      const old = {
        coverage: deferred<Response>(),
        photos: deferred<Response>(),
      }
      const current = {
        coverage: deferred<Response>(),
        photos: deferred<Response>(),
      }
      let pending = false
      let reads = 0
      stubApi(
        defaultServer({
          read: (resource) => {
            if (!pending) {
              return resource === 'coverage'
                ? Response.json(COVERAGE)
                : Response.json({ items: [], next_cursor: null })
            }
            const round = reads++ < 2 ? old : current
            return round[resource].promise
          },
        }),
      )
      renderSection()
      await screen.findByRole('group', { name: '檢查項目 1：鋼筋間距' })
      pending = true
      for (const count of [2, 4]) {
        await choose('拍照，檢查項目 1：鋼筋間距')
        await confirmEdit()
        fireEvent.click(
          screen.getByRole('button', {
            name: '上傳這張照片',
          }),
        )
        await waitFor(() => expect(reads).toBe(count))
      }
      const coverage = structuredClone(COVERAGE)
      Object.assign(coverage.items[0].points[0], {
        photo_count: 2,
        missing_count: 0,
        satisfied: true,
      })
      await act(async () => {
        current.coverage.resolve(Response.json(coverage))
        current.photos.resolve(
          Response.json({
            items: [photo({ caption: '最新上傳的照片' })],
            next_cursor: null,
          }),
        )
      })
      expect(await screen.findByText('最新上傳的照片')).toBeVisible()
      await act(async () => {
        if (ending === 'error') {
          old.coverage.reject(new Error('old coverage failed'))
          old.photos.reject(new Error('old photos failed'))
        } else {
          old.coverage.resolve(Response.json(COVERAGE))
          old.photos.resolve(Response.json({ items: [], next_cursor: null }))
        }
      })
      expect(screen.getByText('最新上傳的照片')).toBeVisible()
      expect(
        screen.getByRole('group', {
          name: '檢查項目 1：鋼筋間距',
        }),
      ).toHaveTextContent('已拍 2 張，需至少 1 張 ✓')
      expect(
        screen.queryByText(
          '照片資料暫時無法更新，畫面上的內容可能不是最新的。',
        ),
      ).not.toBeInTheDocument()
    },
  )
})

describe('舊任務異動的閉包', () => {
  it.each(['PATCH', 'DELETE'] as const)(
    '%s 完成時已切換任務，不啟動舊任務重讀或寫回回饋',
    async (method) => {
      stubCanvas()
      const { state, fetcher } = mutationApi()
      const mutation = deferred<Response>()
      if (method === 'PATCH') state.patch = () => mutation.promise
      else state.remove = () => mutation.promise
      const page = renderSection()
      const box =
        method === 'PATCH'
          ? await openModifyConfirmation()
          : await openDeleteConfirmation()
      fireEvent.click(
        within(box).getByRole('button', {
          name: method === 'PATCH' ? '確認儲存' : '確認刪除',
        }),
      )
      await waitFor(() =>
        expect(
          fetcher.mock.calls.some(([, init]) => init?.method === method),
        ).toBe(true),
      )
      state.photos = [photo({ caption: '新任務的照片' })]
      page.rerender(
        <CurrentUserProvider
          value={{
            user: currentUserFixture({ has_field_access: true }),
            clear: vi.fn(),
          }}
        >
          <MemoryRouter>
            <EvidenceSection
              location={{ zone_name: '一樓', location_text: '東側' }}
              projectName="另一工程"
              sheetName="DEMO 分項"
              status="COMPLETED"
              taskId="task-2"
            />
          </MemoryRouter>
        </CurrentUserProvider>,
      )
      expect(await screen.findByText('新任務的照片')).toBeVisible()
      const readsBeforeCompletion = { ...state.reads }
      await act(async () => {
        mutation.resolve(
          method === 'PATCH'
            ? Response.json(photo())
            : new Response(null, { status: 204 }),
        )
      })
      expect(state.reads).toEqual(readsBeforeCompletion)
      expect(screen.getByText('新任務的照片')).toBeVisible()
      expect(
        screen.queryByText(/已刪除照片。|已儲存照片說明與檢查項目。/),
      ).not.toBeInTheDocument()
    },
  )
})

describe('#1006 上傳歸屬與重試範圍', () => {
  it('非 scoped 的 host 不會隱藏 section 內的失敗重試列', async () => {
    stubCanvas()
    stubApi(defaultServer({ post: offline }))
    const host = document.createElement('section')
    document.body.append(host)
    try {
      renderSection({ photoHost: host })
      await startUpload(true)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9000)
      })
      const alert = screen.getByRole('alert')
      fireEvent.click(
        within(alert).getByRole('button', {
          name: '重新上傳',
        }),
      )
      expect(
        screen.getByRole('button', {
          name: '手動重送',
        }),
      ).toHaveFocus()
      expect(host).toBeEmptyDOMElement()
    } finally {
      host.remove()
    }
  })

  it('兩張照片逆序完成時，成功通知各自保留來源檢查項目', async () => {
    stubCanvas()
    const pending: Array<(value: Response) => void> = []
    const onUploadSuccess = vi.fn()
    stubApi(
      defaultServer({
        post: () => new Promise<Response>((resolve) => pending.push(resolve)),
      }),
    )
    renderSection({ onUploadSuccess })
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    await choose('拍照，檢查項目 2：續接器鎖固')
    await confirmEdit()
    fireEvent.click(screen.getByRole('button', { name: '上傳這張照片' }))
    expect(pending).toHaveLength(2)
    await act(async () => pending[1](created()))
    await act(async () => pending[0](created()))
    expect(onUploadSuccess).toHaveBeenCalledTimes(2)
    expect(
      onUploadSuccess.mock.calls.map(([target]) => target.pointIds),
    ).toEqual([['point-2'], ['point-1']])
    expect(
      onUploadSuccess.mock.calls.map(([, origin]) => origin.pointIds),
    ).toEqual([['point-2'], ['point-1']])
  })
})

describe('B8 照片卡與修改頁（UDS-R23、R26、R34、R36）', () => {
  it('縮圖是 4:3 框內的看原比例入口；每張照片可見動作至多兩個', async () => {
    stubCanvas()
    stubApi(defaultServer({ photos: [photo()] }))
    const { container } = renderSection()
    const open = await screen.findByRole('button', { name: /^看原比例/ })
    expect(open).toHaveClass('thumb-image')
    expect(open).toHaveAttribute('aria-expanded', 'false')
    const card = open.closest('li')!
    expect(within(card).getAllByRole('button')).toHaveLength(2)
    expect(within(card).queryByRole('button', { name: /刪除照片/ })).toBeNull()
    expect(container.querySelector('.thumb-image-preview')).toBeNull()
    fireEvent.click(open)
    expect(open).toHaveAttribute('aria-expanded', 'true')
    expect(card.querySelector('.thumb-image-preview')).not.toBeNull()
    // 展開預覽不增加按鈕，仍是兩個動作。
    expect(within(card).getAllByRole('button')).toHaveLength(2)
    fireEvent.click(open)
    expect(card.querySelector('.thumb-image-preview')).toBeNull()
  })

  it('刪除照片在修改頁的危險操作區：外框紅觸發鈕、與送出列分開', async () => {
    stubCanvas()
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    const zone = await screen.findByRole('region', { name: '危險操作' })
    const trigger = within(zone).getByRole('button', { name: /^刪除照片/ })
    expect(trigger).toHaveClass('btn-danger-outline')
    expect(trigger).toHaveAttribute('type', 'button')
    // 送出列只有取消與儲存修改，危險鈕不在其中。
    const bar = screen.getByRole('group', { name: '照片操作' })
    expect(
      within(bar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['取消', '儲存修改'])
    expect(bar.contains(trigger)).toBe(false)
  })

  it('在註記欄位按 Enter 不會啟動刪除；確認框預設焦點在取消，Esc 等同取消', async () => {
    stubCanvas()
    const { requests } = stubApi(defaultServer({ photos: [photo()] }))
    renderSection()
    fireEvent.click(
      await screen.findByRole('button', { name: /^修改說明與檢查項目/ }),
    )
    const caption = await screen.findByLabelText(/照片註記/)
    fireEvent.keyDown(caption, { key: 'Enter' })
    expect(screen.queryByRole('group', { name: '刪除這張照片？' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^刪除照片/ }))
    const box = await screen.findByRole('group', { name: '刪除這張照片？' })
    await waitFor(() =>
      expect(within(box).getByRole('button', { name: '取消' })).toHaveFocus(),
    )
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: '刪除這張照片？' })).toBeNull()
    expect(requests.some((request) => request.method === 'DELETE')).toBe(false)
  })

  it('編修頁展開捨棄確認時，底部列停用並提示，不整列隱藏（UDS-R24）', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    const bar = screen.getByRole('group', { name: '照片操作' })
    const cancel = within(bar).getByRole('button', { name: '取消' })
    const next = within(bar).getByRole('button', {
      name: '下一步：歸屬與註記',
    })
    expect(cancel).toBeEnabled()
    fireEvent.click(cancel)
    const box = await screen.findByRole('group', { name: '捨棄這張照片？' })
    // 列還在、兩顆都停用，原因在列的上方，確認框在原因之上。
    expect(bar).toBeVisible()
    expect(cancel).toBeDisabled()
    expect(next).toBeDisabled()
    const reason = screen.getByText('請先回答上方的確認')
    expect(next).toHaveAccessibleDescription('請先回答上方的確認')
    expect(
      box.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      reason.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
    expect(screen.queryByText('請先回答上方的確認')).toBeNull()
    expect(cancel).toBeEnabled()
    expect(next).toBeEnabled()
  })

  it('歸屬用選項按鈕組：選中標 aria-pressed，兩個選項互斥', async () => {
    stubCanvas()
    stubApi(defaultServer())
    renderSection()
    await choose('拍照，檢查項目 1：鋼筋間距')
    await confirmEdit()
    const group = screen.getByRole('group', { name: '照片歸屬' })
    const point = within(group).getByRole('button', { name: '檢查項目佐證' })
    const overview = within(group).getByRole('button', { name: '總覽' })
    expect(point).toHaveAttribute('aria-pressed', 'true')
    expect(overview).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(overview)
    expect(point).toHaveAttribute('aria-pressed', 'false')
    expect(overview).toHaveAttribute('aria-pressed', 'true')
    // 第二步的底部列只有兩顆：上一步與上傳；捨棄是文字鈕，不在列內。
    const bar = screen.getByRole('group', { name: '照片操作' })
    expect(
      within(bar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['上一步', '上傳這張照片'])
    expect(
      screen
        .getByRole('button', { name: '捨棄這張照片' })
        .closest('[data-bottom-bar]'),
    ).toBeNull()
  })

  it('同一頁照片區只有一組拍照｜從相簿選擇入口（T24-1）', async () => {
    stubApi(defaultServer({ photos: [photo()] }))
    renderSection({
      presentation: 'scoped',
      photoScope: { itemId: 'item-a', pointId: 'point-2' },
    })
    await screen.findByText('接頭近照')
    // 單一檢查項目頁不顯示檢查表小標題，也沒有第二組拍照入口。
    expect(screen.queryByRole('heading', { name: '鋼筋工程' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: /^拍照|^從相簿選擇/ }),
    ).toBeNull()
  })
})

it('#1254 R1 相簿捨棄確認在底部列正上方，拍照仍單選', async () => {
  stubCanvas()
  stubApi(defaultServer())
  renderSection()
  expect(libraryInput()).toHaveAttribute('multiple')
  expect(cameraInput()).not.toHaveAttribute('multiple')
  fireEvent.click(
    await screen.findByRole('button', {
      name: '從相簿選擇，檢查項目 1：鋼筋間距',
    }),
  )
  fireEvent.change(libraryInput(), {
    target: {
      files: [
        new File(['raw'], 'DEMO-1.jpg'),
        new File(['raw'], 'DEMO-2.jpg'),
      ],
    },
  })
  expect(
    await screen.findByRole('heading', {
      name: '確認相簿照片（2 張）',
    }),
  ).toBeVisible()
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: '上傳 2 張照片',
      }),
    ).toBeEnabled(),
  )
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(screen.getByRole('button', { name: '上傳 2 張照片' })).toBeDisabled()
  const confirmation = screen.getByRole('group', { name: '捨棄這批照片？' })
  expect(confirmation.nextElementSibling).toHaveAttribute('data-bottom-bar')
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯' }))
  expect(screen.getByRole('button', { name: '上傳 2 張照片' })).toBeEnabled()
})

it.each(['cancel', 'focus', 'visibilitychange'] as const)(
  '存活頁面的 %s 會清除相機記號',
  async (eventName) => {
    stubApi(defaultServer())
    renderSection()
    await screen.findByRole('heading', { name: /已上傳照片/ })
    markCameraIntent('task-1')
    expect(readCameraIntent('task-1')).toBe(true)
    if (eventName === 'cancel') {
      fireEvent(screen.getByLabelText('使用相機拍照'), new Event('cancel'))
    } else if (eventName === 'focus') {
      fireEvent(window, new Event('focus'))
    } else {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
    }
    expect(readCameraIntent('task-1')).toBe(false)
  },
)

/** 控制載入完成時機，不以固定等待猜測網路狀態。 */
function pendingCoverage() {
  let resolve!: (value: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** 模擬填寫頁先知道選取項目，照片需求仍未載到時的外部拍照入口。 */
function captureBeforeCoverage(
  presentation: 'workflow' | 'scoped' | 'full',
  source: 'camera' | 'library' = 'library',
  count = 1,
) {
  const ready = vi.fn()
  const unsaved = vi.fn()
  renderSection({
    presentation,
    onCaptureReady: ready,
    onUnsavedChange: unsaved,
  })
  act(() =>
    ready.mock.lastCall![0](
      { itemId: 'item-a', pointIds: ['point-1'], overview: false },
      source,
    ),
  )
  const files = Array.from(
    { length: count },
    (_, index) =>
      new File(['raw'], `DEMO-${index + 1}.jpg`, { type: 'image/jpeg' }),
  )
  fireEvent.change(source === 'camera' ? cameraInput() : libraryInput(), {
    target: { files },
  })
  return { files, unsaved }
}

describe('照片需求尚未載入時保留選擇', () => {
  beforeEach(() => {
    stubCanvas()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  for (const presentation of ['workflow', 'scoped', 'full'] as const) {
    it.each([
      ['camera', 1],
      ['library', 1],
      ['library', 2],
    ] as const)(
      '%s %i 張載入後接續流程：' + presentation,
      async (source, count) => {
        const pending = pendingCoverage()
        stubApi(
          defaultServer({
            read: (resource) =>
              resource === 'coverage'
                ? pending.promise
                : Response.json({ items: [], next_cursor: null }),
          }),
        )
        const { unsaved } = captureBeforeCoverage(presentation, source, count)
        expect(
          await screen.findByText('正在載入檢查表，照片已保留'),
        ).toBeVisible()
        expect(unsaved).toHaveBeenLastCalledWith('upload')
        expect(
          screen.queryByText('這個檢查表剛更新，請返回重新操作。'),
        ).toBeNull()
        await act(async () => pending.resolve(Response.json(COVERAGE)))
        expect(
          await screen.findByRole('heading', {
            name: count === 1 ? '編修現場照片' : '確認相簿照片（2 張）',
          }),
        ).toBeVisible()
        if (count === 1) {
          await confirmEdit()
          expect(screen.getByLabelText(/檢查項目 1：鋼筋間距/)).toBeChecked()
        } else {
          expect(screen.getByText('第 1 張：DEMO-1.jpg')).toBeVisible()
          expect(screen.getByText('第 2 張：DEMO-2.jpg')).toBeVisible()
        }
      },
    )
  }

  it.each(['manual', 'online'] as const)(
    '%s 重新載入仍保留照片與項目',
    async (mode) => {
      let failed = true
      let reads = 0
      stubApi(
        defaultServer({
          read: (resource) => {
            if (resource === 'photos') {
              return Response.json({ items: [], next_cursor: null })
            }
            reads += 1
            if (failed) return offline()
            return Response.json(COVERAGE)
          },
        }),
      )
      captureBeforeCoverage('workflow')
      expect(
        await screen.findByText(
          '檢查表還沒載入，照片已保留。連上網路後按「重新載入」。',
        ),
      ).toBeVisible()
      failed = false
      if (mode === 'manual') {
        fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
      } else {
        fireEvent(window, new Event('online'))
      }
      expect(
        await screen.findByRole('heading', { name: '編修現場照片' }),
      ).toBeVisible()
      expect(reads).toBe(2)
      await confirmEdit()
      expect(screen.getByLabelText(/檢查項目 1：鋼筋間距/)).toBeChecked()
    },
  )

  it('捨棄前要確認，取消仍保留相簿照片及未存提示', async () => {
    stubApi(defaultServer({ read: offline }))
    const { unsaved } = captureBeforeCoverage('scoped', 'library', 2)
    fireEvent.click(await screen.findByRole('button', { name: '捨棄照片' }))
    const box = screen.getByRole('group', { name: '捨棄這批照片？' })
    expect(box).toHaveTextContent('捨棄後無法找回')
    expect(unsaved).toHaveBeenLastCalledWith('upload')
    fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
    expect(screen.queryByRole('group', { name: '捨棄這批照片？' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '捨棄照片' }))
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    expect(unsaved).toHaveBeenLastCalledWith(null)
  })

  it('需求載入後項目真的不存在，維持原本的更新提示', async () => {
    const pending = pendingCoverage()
    stubApi(
      defaultServer({
        read: (resource) =>
          resource === 'coverage'
            ? pending.promise
            : Response.json({ items: [], next_cursor: null }),
      }),
    )
    captureBeforeCoverage('full')
    await act(async () =>
      pending.resolve(Response.json({ ...COVERAGE, items: [] })),
    )
    expect(
      await screen.findByText('這個檢查表剛更新，請返回重新操作。'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: '返回查驗單' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '重新載入' })).toBeNull()
  })
})

describe('照片需求請求卡住時仍可操作', () => {
  beforeEach(() => {
    stubCanvas()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it.each(['workflow', 'scoped', 'full'] as const)(
    '%s 重新載入會取消舊讀取，舊回應晚到不能蓋回',
    async (presentation) => {
      const oldCoverage = pendingCoverage()
      const oldPhotos = pendingCoverage()
      let coverageReads = 0
      let photoReads = 0
      const { fetcher } = stubApi(
        defaultServer({
          read: (resource) => {
            if (resource === 'coverage') {
              coverageReads += 1
              return coverageReads === 1
                ? oldCoverage.promise
                : Response.json(COVERAGE)
            }
            photoReads += 1
            return photoReads === 1
              ? oldPhotos.promise
              : Response.json({ items: [], next_cursor: null })
          },
        }),
      )
      captureBeforeCoverage(presentation)
      const reload = await screen.findByRole('button', { name: '重新載入' })
      const oldSignals = fetcher.mock.calls.map((call) => call[1]?.signal)
      fireEvent.click(reload)
      expect(
        await screen.findByRole('heading', {
          name: '編修現場照片',
        }),
      ).toBeVisible()
      expect(coverageReads).toBe(2)
      expect(photoReads).toBe(2)
      expect(oldSignals).toHaveLength(2)
      expect(oldSignals.every((signal) => signal?.aborted)).toBe(true)
      // 模擬不遵守取消的舊來源；世代檢查仍必須拒絕過時快照。
      await act(async () => {
        oldCoverage.resolve(Response.json({ ...COVERAGE, items: [] }))
        oldPhotos.resolve(Response.json({ items: [], next_cursor: null }))
      })
      expect(
        screen.getByRole('heading', {
          name: '編修現場照片',
        }),
      ).toBeVisible()
      expect(
        screen.queryByText('這個檢查表剛更新，請返回重新操作。'),
      ).toBeNull()
      await confirmEdit()
      expect(screen.getByLabelText(/檢查項目 1：鋼筋間距/)).toBeChecked()
    },
  )

  it('單張 editor 的需求一直沒回應，仍可取消或確認捨棄', async () => {
    const pending = pendingCoverage()
    stubApi(
      defaultServer({
        read: (resource) =>
          resource === 'coverage'
            ? pending.promise
            : Response.json({ items: [], next_cursor: null }),
      }),
    )
    const { unsaved } = captureBeforeCoverage('workflow', 'camera')
    fireEvent.click(await screen.findByRole('button', { name: '捨棄照片' }))
    const box = screen.getByRole('group', { name: '捨棄這張照片？' })
    expect(unsaved).toHaveBeenLastCalledWith('upload')
    fireEvent.click(within(box).getByRole('button', { name: '繼續編輯' }))
    expect(screen.getByText('正在載入檢查表，照片已保留')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '捨棄照片' }))
    fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }))
    expect(unsaved).toHaveBeenLastCalledWith(null)
    expect(screen.queryByText('正在載入檢查表，照片已保留')).toBeNull()
  })

  it('卡住時復線重試，失敗後下次復線仍只重送一次', async () => {
    const pending = pendingCoverage()
    let reads = 0
    stubApi(
      defaultServer({
        read: (resource) => {
          if (resource === 'photos') {
            return Response.json({ items: [], next_cursor: null })
          }
          reads += 1
          if (reads === 1) return pending.promise
          if (reads === 2) return offline()
          return Response.json(COVERAGE)
        },
      }),
    )
    captureBeforeCoverage('workflow')
    await screen.findByText('正在載入檢查表，照片已保留')
    fireEvent(window, new Event('online'))
    await screen.findByText(
      '檢查表還沒載入，照片已保留。連上網路後按「重新載入」。',
    )
    expect(reads).toBe(2)
    fireEvent(window, new Event('online'))
    expect(
      await screen.findByRole('heading', {
        name: '編修現場照片',
      }),
    ).toBeVisible()
    expect(reads).toBe(3)
  })

  it('沒有操作或復線事件就不會自己重試', async () => {
    const pending = pendingCoverage()
    let reads = 0
    stubApi(
      defaultServer({
        read: (resource) => {
          if (resource === 'photos') {
            return Response.json({ items: [], next_cursor: null })
          }
          reads += 1
          return pending.promise
        },
      }),
    )
    captureBeforeCoverage('workflow')
    await screen.findByText('正在載入檢查表，照片已保留')
    vi.useFakeTimers()
    await act(async () => vi.advanceTimersByTimeAsync(60 * 60 * 1000))
    expect(reads).toBe(1)
    vi.useRealTimers()
  })

  it('確認捨棄期間復線重讀失敗，焦點仍留在確認框', async () => {
    const pending = pendingCoverage()
    let reads = 0
    stubApi(
      defaultServer({
        read: (resource) => {
          if (resource === 'photos') {
            return Response.json({ items: [], next_cursor: null })
          }
          reads += 1
          return reads === 1 ? offline() : pending.promise
        },
      }),
    )
    captureBeforeCoverage('workflow')
    fireEvent.click(await screen.findByRole('button', { name: '捨棄照片' }))
    const box = screen.getByRole('group', { name: '捨棄這張照片？' })
    const cancel = within(box).getByRole('button', { name: '繼續編輯' })
    await waitForFocus(cancel)
    fireEvent(window, new Event('online'))
    await screen.findByText('正在載入檢查表，照片已保留')
    await act(async () => pending.resolve(Response.json({}, { status: 500 })))
    await screen.findByText(
      '檢查表還沒載入，照片已保留。連上網路後按「重新載入」。',
    )
    // focus-sync: 已確認框內焦點並完成失敗的 act，此處驗證焦點未被移走。
    expect(cancel).toHaveFocus()
    expect(screen.getByRole('group', { name: '捨棄這張照片？' })).toBeVisible()
  })
})
