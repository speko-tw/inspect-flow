import { screen, within } from '@testing-library/react'
import { renderWithUploadQueue as render } from '../testing/renderWithUploadQueue'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markSignedOut } from '../auth/sessionMemory'
import { deficienciesApi, disableSheetsMock } from '../sheets'
import { DeficienciesTab } from './DeficienciesTab'
import { setupDeficiencies } from './testSupport'

afterEach(() => {
  markSignedOut()
  disableSheetsMock()
  vi.restoreAllMocks()
})

const photo = (id: string, pointId: string) => ({
  id,
  pointIds: [pointId],
  src: `/demo/${id}.jpg`,
  alt: `DEMO 照片 ${id}`,
})

describe('缺失卡的初查照片', () => {
  it('直接顯示縮圖，點了看大圖，再點收合；沒有照片寫「沒有初查照片」', async () => {
    const { sheet, items } = await setupDeficiencies('engineer')
    const first = items[0]!
    const other = items.find((item) => item.point_id !== first.point_id)
    vi.spyOn(deficienciesApi, 'list').mockResolvedValue({ items: [first] })
    render(
      <DeficienciesTab
        sheet={sheet}
        userId="demo"
        initialPhotos={[photo('a', first.point_id)]}
      />,
    )
    const thumb = await screen.findByRole('img', { name: 'DEMO 照片 a' })
    expect(thumb).toBeVisible()
    expect(screen.queryByText(/請至照片分頁查看/)).toBeNull()
    const user = userEvent.setup()
    await user.click(
      screen.getByRole('button', { name: /看原比例：DEMO 照片 a/ }),
    )
    expect(
      await screen.findByRole('img', { name: 'DEMO 照片 a（原比例）' }),
    ).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: /看原比例：DEMO 照片 a/ }),
    )
    expect(
      screen.queryByRole('img', { name: 'DEMO 照片 a（原比例）' }),
    ).toBeNull()
    void other
  })

  it('同一項有多處缺失時，每張卡寫明是「這一項的初查照片」', async () => {
    const { sheet, items } = await setupDeficiencies('engineer')
    const first = { ...items[0]!, seq: 1 }
    vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
      items: [first, { ...first, id: 'demo-second', seq: 2 }],
    })
    render(
      <DeficienciesTab
        sheet={sheet}
        userId="demo"
        initialPhotos={[photo('a', first.point_id)]}
      />,
    )
    const headings = await screen.findAllByRole('heading', {
      name: '這一項的初查照片',
    })
    expect(headings).toHaveLength(2)
    expect(screen.getAllByRole('img', { name: 'DEMO 照片 a' })).toHaveLength(2)
  })

  it('單一缺失維持「初查照片」；沒有照片寫沒有初查照片', async () => {
    const { sheet, items } = await setupDeficiencies('engineer')
    vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
      items: [items[0]!],
    })
    render(<DeficienciesTab sheet={sheet} userId="demo" initialPhotos={[]} />)
    expect(
      await screen.findByRole('heading', { name: '初查照片' }),
    ).toBeVisible()
    expect(screen.getByText('沒有初查照片。')).toBeVisible()
  })

  it.each([
    ['loading', '正在讀取初查照片'],
    ['error', '無法讀取初查照片'],
  ] as const)('照片還沒好（%s）不叫人去別的分頁', async (status, text) => {
    const { sheet, items } = await setupDeficiencies('engineer')
    vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
      items: [items[0]!],
    })
    render(
      <DeficienciesTab
        sheet={sheet}
        userId="demo"
        initialPhotosStatus={status}
      />,
    )
    const card = await screen.findByRole('region', { name: /初查照片/ })
    expect(within(card).getByText(new RegExp(text))).toBeVisible()
    expect(screen.queryByText(/請至照片分頁查看/)).toBeNull()
  })
})

describe('歷次改善紀錄', () => {
  it('改善照片 0 張不顯示，有照片才顯示張數', async () => {
    const { sheet, items } = await setupDeficiencies('engineer')
    const base = items[0]!
    const record = (id: string, photos: string[]) => ({
      id,
      state: 'IMPROVING' as const,
      method: null,
      note: `DEMO 說明 ${id}`,
      photos,
      created_by: {
        name_zh: 'DEMO',
        company_name: null,
        department: null,
        is_external_collaborator: false,
      },
      created_at: '2026-12-27T01:00:00Z',
    })
    vi.spyOn(deficienciesApi, 'list').mockResolvedValue({
      items: [
        {
          ...base,
          follow_ups: [record('none', []), record('two', ['p1', 'p2'])],
        },
      ],
    })
    render(<DeficienciesTab sheet={sheet} userId="demo" initialPhotos={[]} />)
    await screen.findByText('DEMO 說明 none')
    expect(screen.queryByText('改善照片 0 張')).toBeNull()
    expect(screen.getByText('改善照片 2 張')).toBeVisible()
  })
})
