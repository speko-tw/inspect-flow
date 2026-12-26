import userEvent from '@testing-library/user-event'
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fieldApi, SheetsApiError } from '../sheets'
import FieldPage from './FieldPage'
import { detail, listing, mockApis, mountField } from './FieldPage.testSupport'
import type { UploadEntry } from './uploadQueue/types'

const uploads = vi.hoisted(() => ({
  total: 0,
  groups: [] as {
    taskId: string
    taskLabel: string
    entries: UploadEntry[]
  }[],
  resend: vi.fn(),
  abandon: vi.fn(),
}))
vi.mock('./uploadQueue/UploadQueueProvider', () => ({
  useFailedUploads: () => uploads,
}))

beforeEach(() => {
  mockApis()
  uploads.total = 0
  uploads.groups = []
  uploads.resend.mockReset()
  uploads.abandon.mockReset()
})
afterEach(() => vi.restoreAllMocks())

describe('SHT-AC87、AC97 我的查驗單', () => {
  it('可連續輸入搜尋，更新網址後維持同一個輸入框與焦點', async () => {
    const user = userEvent.setup()
    const { router } = mountField(<FieldPage />)
    const input = await screen.findByRole('searchbox')
    await user.type(input, 'DEMO')
    expect(input).toHaveValue('DEMO')
    expect(input).toHaveFocus()
    expect(screen.getByRole('searchbox')).toBe(input)
    await waitFor(() => expect(router.state.location.search).toBe('?q=DEMO'))
  })

  it('搜尋中的輸入框在外部導覽與返回時依網址還原', async () => {
    const user = userEvent.setup()
    const { router } = mountField(<FieldPage />, '/sheets?q=DEMO')
    const input = await screen.findByRole('searchbox')
    await user.click(input)
    await act(async () => router.navigate('/sheets?q=另一筆'))
    expect(input).toHaveValue('另一筆')
    expect(input).toHaveFocus()
    await act(async () => router.navigate(-1))
    expect(input).toHaveValue('DEMO')
    expect(input).toHaveFocus()
  })

  it('預設派給我，顯示表頭計數、完整進度、補改善照片件數', async () => {
    mountField(<FieldPage />)
    await screen.findByRole('heading', { name: '我的查驗單', level: 1 })
    expect(await screen.findByText('已填 2/5 項')).toBeInTheDocument()
    expect(fieldApi.list).toHaveBeenCalledWith(
      expect.objectContaining({
        assigned_to_me: true,
        view: null,
        floor: null,
      }),
    )
    expect(
      screen.getByRole('button', { name: '待填，4 張' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '已完成，12 張' }),
    ).toBeInTheDocument()
    expect(screen.getByText('補改善後照片 2 件')).toBeInTheDocument()
    const card = screen.getByRole('link', {
      name: /DEMO 查驗單/,
    }).parentElement!
    expect(within(card).getAllByRole('button')).toHaveLength(1)
  })

  it('樓層全部在前、自然數序且其他在最後', async () => {
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    const floor = screen.getByRole('group', { name: '樓層' })
    expect(
      within(floor)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      '全部，6 張',
      'B1，1 張',
      '2F，2 張',
      '10F，1 張',
      '其他，2 張',
    ])
  })

  it('單點樓層與未完整、搜尋、範圍並用；NONE 送給 API', async () => {
    const { router } = mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    fireEvent.click(screen.getByRole('button', { name: '其他，2 張' }))
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ floor: 'NONE' }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: '未完整，3 張' }))
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ floor: 'NONE', view: 'INCOMPLETE' }),
      ),
    )
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'DEMO' },
    })
    await screen.findByText('已填 2/5 項')
    fireEvent.click(
      within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
        'button',
        { name: '全部' },
      ),
    )
    await waitFor(() =>
      expect(fieldApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          floor: 'NONE',
          view: 'INCOMPLETE',
          q: 'DEMO',
          assigned_to_me: false,
        }),
      ),
    )
    expect(router.state.location.search).toContain('floor=NONE')
    expect(router.state.location.search).toContain('q=DEMO')
  })

  it('完成單不加 14 天參數；已完成晶片直接可看結果', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([
        detail({ status: 'COMPLETED', completed_at: '2020-01-01T00:00:00Z' }),
      ]),
    )
    mountField(<FieldPage />, '/sheets?view=DONE')
    await screen.findByText('已填 2/5 項')
    expect(fieldApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ view: 'DONE' }),
    )
    expect(
      Object.keys(vi.mocked(fieldApi.list).mock.calls[0][0]!),
    ).not.toContain('completed_within_days')
    expect(
      screen.queryByRole('button', { name: /填寫/ }),
    ).not.toBeInTheDocument()
  })

  it('已完成區預設收合，展開不重抓已載入頁', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(
      listing([
        detail(),
        detail({ id: 'done', name: 'DEMO 完成單', status: 'COMPLETED' }),
      ]),
    )
    mountField(<FieldPage />)
    await screen.findByText('已填 2/5 項')
    expect(
      screen.queryByRole('link', { name: /DEMO 完成單/ }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('已完成（12 張）'))
    await screen.findByRole('link', { name: /DEMO 完成單/ })
    expect(fieldApi.list).toHaveBeenCalledOnce()
  })

  it('空樓層有看全部樓層出口，不偷偷切全部人的單', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(listing([]))
    const { router } = mountField(<FieldPage />, '/sheets?floor=B1&q=DEMO')
    await screen.findByText('這個樓層沒有符合的單')
    fireEvent.click(screen.getByRole('button', { name: '看全部樓層' }))
    await waitFor(() => expect(router.state.location.search).toBe('?q=DEMO'))
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        assigned_to_me: true,
        floor: null,
        q: 'DEMO',
      }),
    )
  })

  it('零筆維持我的範圍，不自動擴大成全部', async () => {
    vi.mocked(fieldApi.list).mockResolvedValue(listing([]))
    mountField(<FieldPage />)
    await screen.findByText('目前沒有要填的單。')
    expect(fieldApi.list).toHaveBeenCalledOnce()
    expect(
      within(screen.getByRole('group', { name: '查驗單範圍' })).getByRole(
        'button',
        { name: '我的' },
      ),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('分頁、卡片本體進單頁、返回保留條件與已載入頁，重抓最新狀態', async () => {
    vi.mocked(fieldApi.list).mockImplementation(async (query) => ({
      ...listing([
        detail({
          id: query?.cursor ? 'second' : detail().id,
          name: query?.cursor ? 'DEMO 第二張' : 'DEMO 第一張',
        }),
      ]),
      next_cursor: query?.cursor ? null : 'next',
    }))
    const { router } = mountField(<FieldPage />, '/sheets?floor=3F&q=DEMO')
    await screen.findByRole('button', { name: '載入更多' })
    fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
    const card = await screen.findByRole('link', { name: /DEMO 第二張/ })
    fireEvent.click(card)
    await screen.findByRole('link', { name: '返回我的查驗單' })
    fireEvent.click(screen.getByRole('link', { name: '返回我的查驗單' }))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    expect(router.state.location.search).toBe('?floor=3F&q=DEMO')
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cursor: 'next',
        floor: '3F',
        q: 'DEMO',
      }),
    )
  })

  it('分頁失敗保留已載入列，重試同一個 cursor', async () => {
    vi.mocked(fieldApi.list)
      .mockResolvedValueOnce({ ...listing(), next_cursor: 'next' })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(
        listing([detail({ id: 'second', name: 'DEMO 第二張' })]),
      )
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByRole('button', { name: '載入更多' }))
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    await screen.findByRole('link', { name: /DEMO 第二張/ })
    expect(
      screen.getByRole('link', { name: /DEMO 查驗單/ }),
    ).toBeInTheDocument()
    expect(fieldApi.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'next' }),
    )
  })

  it('沒有查核權限不呼叫資料層', async () => {
    mountField(<FieldPage />, '/sheets', { can_inspect_tasks: false })
    await screen.findByRole('heading', { name: /權限/ })
    expect(fieldApi.list).not.toHaveBeenCalled()
  })

  it('403 與網路錯誤分開；網路錯誤有重新載入', async () => {
    vi.mocked(fieldApi.list).mockRejectedValueOnce(new Error('network'))
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByRole('button', { name: '重新載入' }))
    await screen.findByText('已填 2/5 項')
    expect(fieldApi.list).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403])('清單錯誤 %s 有正確出口', async (status) => {
    vi.mocked(fieldApi.list).mockRejectedValueOnce(new SheetsApiError(status))
    const { router } = mountField(<FieldPage />)
    if (status === 401) {
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/login'),
      )
    } else {
      await screen.findByRole('heading', { name: /權限/ })
      expect(
        screen.queryByRole('button', { name: '重新載入' }),
      ).not.toBeInTheDocument()
    }
  })

  it('過期請求完成不覆寫新的篩選結果', async () => {
    let resolve!: (page: ReturnType<typeof listing>) => void
    vi.mocked(fieldApi.list).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    mountField(<FieldPage />)
    await screen.findByRole('searchbox')
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'new' },
    })
    await screen.findByText('已填 2/5 項')
    await act(async () => resolve(listing([detail({ name: 'DEMO 舊結果' })])))
    expect(screen.queryByText('DEMO 舊結果')).not.toBeInTheDocument()
  })

  it('失敗照片按單分組；403／404 rejected 只提供捨棄', async () => {
    const entry = {
      localId: 'forbidden',
      taskId: 'missing',
      taskLabel: 'DEMO 已刪單',
      itemTitle: 'DEMO 項目',
      status: 'rejected',
      message: '沒有權限',
      previewUrl: 'blob:demo',
      targetText: 'DEMO 照片',
    } as UploadEntry
    uploads.total = 2
    uploads.groups = [
      {
        taskId: 'missing',
        taskLabel: 'DEMO 已刪單',
        entries: [entry, { ...entry, localId: 'network', status: 'failed' }],
      },
    ]
    mountField(<FieldPage />)
    fireEvent.click(await screen.findByText('有 2 張照片傳不上去'))
    const panel = screen.getByText('有 2 張照片傳不上去').closest('details')!
    expect(
      within(panel).getAllByRole('button', { name: '捨棄' }),
    ).toHaveLength(2)
    expect(
      within(panel).getAllByRole('button', { name: '重試' }),
    ).toHaveLength(1)
    fireEvent.click(within(panel).getByRole('button', { name: '重試' }))
    expect(uploads.resend).toHaveBeenCalledWith('network')
    fireEvent.click(within(panel).getAllByRole('button', { name: '捨棄' })[0])
    expect(uploads.abandon).toHaveBeenCalledWith('forbidden')
  })
})
