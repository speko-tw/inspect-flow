import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import startFixture from '../sheets/fixtures/sheets.start.response.json'
import { SheetsApiError } from '../sheets'
import StartAction from './StartAction'
import { detail, mockApis, mountField } from './FieldPage.testSupport'

beforeEach(() => mockApis())
afterEach(() => vi.restoreAllMocks())

describe('SHT-AC97 直接進入第一個沒填齊的項目', () => {
  it('自己的待填單不確認，先 start 再預檢，保留清單條件', async () => {
    const { sheetsApi, resultsApi } = await import('../sheets')
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
      '/sheets?floor=3F&view=INCOMPLETE&q=DEMO',
    )
    fireEvent.click(screen.getByRole('button', { name: '開始填寫' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain(
        `/fill/${detail().points[0].point_id}`,
      ),
    )
    expect(screen.queryByText('確認開始')).not.toBeInTheDocument()
    expect(sheetsApi.start).toHaveBeenCalledOnce()
    expect(
      vi.mocked(sheetsApi.start).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(resultsApi.completionCheck).mock.invocationCallOrder[0],
    )
    expect(router.state.location.search).toBe(
      '?floor=3F&view=INCOMPLETE&q=DEMO',
    )
  })

  it('別人的進行中單確認一次，取消不呼叫 API', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    const { router } = mountField(
      <StartAction
        task={detail({
          assignee: { id: 'other', name_zh: 'DEMO 同事' },
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    expect(
      screen.getByRole('heading', {
        name: '這張派給 DEMO 同事，要由你來填嗎？',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(fieldApi.get).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: '繼續填寫',
        }),
      ).toHaveFocus(),
    )
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    fireEvent.click(screen.getByRole('button', { name: '確認開始' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(sheetsApi.start).not.toHaveBeenCalled()
  })

  it('已判定但缺照片仍是第一項；不依 problems 回傳順序選錯項', async () => {
    const { resultsApi } = await import('../sheets')
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: false,
      summary: {
        point_count: 2,
        answered_count: 1,
        pass_count: 0,
        fail_count: 1,
        na_count: 0,
      },
      problems: [1, 0].map((index) => ({
        kind: 'draft_pending',
        item_id: null,
        point_id: detail().points[index].point_id,
      })),
    })
    const { router } = mountField(<StartAction task={detail()} />)
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain(
        detail().points[0].point_id,
      ),
    )
  })

  it('全齊才進完成前檢視', async () => {
    const { resultsApi } = await import('../sheets')
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: true,
      problems: [],
      summary: {
        point_count: 2,
        answered_count: 2,
        pass_count: 2,
        fail_count: 0,
        na_count: 0,
      },
    })
    const { router } = mountField(<StartAction task={detail()} />)
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/sheets/${detail().id}/review`,
      ),
    )
  })

  it('開始成功前不導航，連按也只送一次', async () => {
    const { sheetsApi } = await import('../sheets')
    let resolve!: (value: Awaited<ReturnType<typeof sheetsApi.start>>) => void
    vi.mocked(sheetsApi.start).mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
    )
    const button = screen.getByRole('button', { name: '開始填寫' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(router.state.location.pathname).toBe('/sheets')
    expect(sheetsApi.start).toHaveBeenCalledOnce()
    resolve(startFixture as Awaited<ReturnType<typeof sheetsApi.start>>)
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
  })

  it.each([403, 404, 409])(
    '不可恢復錯誤 %s 停用入口，不假裝開始',
    async (status) => {
      const { sheetsApi, fieldApi } = await import('../sheets')
      vi.mocked(sheetsApi.start).mockRejectedValue(new SheetsApiError(status))
      vi.mocked(fieldApi.get).mockResolvedValue(
        detail({
          status: 'CANCELLED',
          allowed_actions: [],
        }),
      )
      const { router } = mountField(
        <StartAction task={detail({ status: 'PENDING' })} />,
      )
      fireEvent.click(screen.getByRole('button', { name: '開始填寫' }))
      await waitFor(() =>
        expect(
          screen.getByRole('button', {
            name: '開始填寫',
          }),
        ).toBeDisabled(),
      )
      expect(router.state.location.pathname).toBe('/sheets')
    },
  )

  it('401 帶來源到登入頁', async () => {
    const { fieldApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockRejectedValue(new SheetsApiError(401))
    const { router } = mountField(<StartAction task={detail()} />)
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.state).toEqual({ from: '/sheets' })
  })

  it('409 重讀確實為進行中才可續填', async () => {
    const { sheetsApi } = await import('../sheets')
    vi.mocked(sheetsApi.start).mockRejectedValue(new SheetsApiError(409))
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '開始填寫' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
  })

  it('網路失敗可重試；別人的單確認後重試不再問', async () => {
    const { fieldApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockRejectedValueOnce(new Error('network'))
    const { router } = mountField(
      <StartAction
        task={detail({
          assignee: { id: 'other', name_zh: 'DEMO 同事' },
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    fireEvent.click(screen.getByRole('button', { name: '確認開始' }))
    await screen.findByText('無法開啟填寫，請再試一次。')
    fireEvent.click(screen.getByRole('button', { name: '繼續填寫' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
  })

  it.each([
    detail({ status: 'COMPLETED' }),
    detail({ status: 'CANCELLED' }),
    detail({ project_lifecycle_state: 'ARCHIVED' }),
    detail({ project_lifecycle_state: 'CLOSED' }),
  ])('不可填寫的單沒有主操作', (task) => {
    mountField(<StartAction task={task} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
