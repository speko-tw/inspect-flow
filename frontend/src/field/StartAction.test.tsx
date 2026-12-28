import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import startFixture from '../sheets/fixtures/sheets.start.response.json'
import { SheetsApiError } from '../sheets'
import { waitForFocus } from '../testing/focus'
import StartAction from './StartAction'
import { detail, mockApis, mountField } from './FieldPage.testSupport'

beforeEach(async () => {
  mockApis()
  const { sheetsApi } = await import('../sheets')
  vi.mocked(sheetsApi.get).mockImplementation(
    async (id) =>
      ({
        ...(await import('../sheets/fixtures/sheets.get.response.json'))
          .default,
        id,
        started_by_user: { id: 'demo-user', name_zh: 'DEMO 查核員' },
      }) as Awaited<ReturnType<typeof sheetsApi.get>>,
  )
})
afterEach(() => vi.restoreAllMocks())

describe('SHT-AC97 直接進入第一個沒填齊的項目', () => {
  it('自己的待填單不確認，先 start 再預檢，保留清單條件', async () => {
    const { fieldApi, sheetsApi, resultsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValueOnce(
      detail({ status: 'PENDING' }),
    )
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
      '/sheets?floor=3F&view=INCOMPLETE&q=DEMO',
    )
    expect(
      screen.getByRole('button', { name: 'DEMO 查驗單：開始填寫' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain(
        `/fill/${detail().points[0].point_id}`,
      ),
    )
    expect(screen.queryByText('由我來填')).not.toBeInTheDocument()
    expect(sheetsApi.start).toHaveBeenCalledOnce()
    expect(
      vi.mocked(sheetsApi.start).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(resultsApi.completionCheck).mock.invocationCallOrder[0],
    )
    expect(router.state.location.search).toBe(
      '?floor=3F&view=INCOMPLETE&q=DEMO',
    )
    expect(
      screen.queryByRole('heading', { name: /派給/ }),
    ).not.toBeInTheDocument()
  })

  it('未指派的待填單不確認直接開始', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValueOnce(
      detail({ status: 'PENDING', assignee: null }),
    )
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING', assignee: null })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(sheetsApi.start).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole('heading', { name: /派給/ }),
    ).not.toBeInTheDocument()
  })

  it('空白分項名稱仍有可讀的主按鈕名稱', () => {
    mountField(<StartAction task={detail({ name: '' })} />)
    expect(
      screen.getByRole('button', {
        name: '未命名查驗單：繼續填寫（還剩 3 項）',
      }),
    ).toBeInTheDocument()
  })

  it('進行中按鈕沒有表單且輸入法 Enter 不開始', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    const { container } = mountField(<StartAction task={detail()} />)
    const button = screen.getByRole('button', { name: /繼續填寫/ })
    expect(container.querySelector('form')).toBeNull()
    fireEvent.keyDown(button, { key: 'Enter', isComposing: true })
    expect(fieldApi.get).not.toHaveBeenCalled()
    expect(sheetsApi.start).not.toHaveBeenCalled()
  })

  it('確認按鈕連點只送一次開始請求', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'PENDING',
        assignee: { id: 'other', name_zh: 'DEMO 同事' },
      }),
    )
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
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    const confirm = await screen.findByRole('button', { name: '由我來填' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(sheetsApi.start).toHaveBeenCalledOnce())
    vi.mocked(fieldApi.get).mockResolvedValue(detail())
    resolve(startFixture as Awaited<ReturnType<typeof sheetsApi.start>>)
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(sheetsApi.start).toHaveBeenCalledOnce()
  })

  it('進行中單依最新指派確認一次，取消不開始且確認後可續填', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(sheetsApi.get).mockResolvedValue({
      ...(await import('../sheets/fixtures/sheets.get.response.json')).default,
      started_by_user: { id: 'other', name_zh: 'DEMO 同事' },
    } as Awaited<ReturnType<typeof sheetsApi.get>>)
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'IN_PROGRESS',
        assignee: { id: 'other', name_zh: 'DEMO 同事' },
      }),
    )
    const { router } = mountField(
      <StartAction
        task={detail({
          status: 'IN_PROGRESS',
          assignee: { id: 'other', name_zh: 'DEMO 同事' },
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    expect(
      await screen.findByRole('heading', {
        name: '這張派給 DEMO 同事，要由你來填嗎？',
      }),
    ).toBeInTheDocument()
    await waitForFocus(() => screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(fieldApi.get).toHaveBeenCalledOnce()
    expect(sheetsApi.start).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: /繼續填寫/,
        }),
      ).toHaveFocus(),
    )
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    await screen.findByRole('button', { name: '由我來填' })
    fireEvent.click(screen.getByRole('button', { name: '由我來填' }))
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
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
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
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/sheets/${detail().id}/review`,
      ),
    )
  })

  it('開始成功前不導航，連按也只送一次', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValueOnce(
      detail({ status: 'PENDING' }),
    )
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
    const button = screen.getByRole('button', { name: /開始填寫/ })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(router.state.location.pathname).toBe('/sheets')
    await waitFor(() => expect(sheetsApi.start).toHaveBeenCalledOnce())
    resolve(startFixture as Awaited<ReturnType<typeof sheetsApi.start>>)
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(
      screen.queryByText('無法開啟填寫，請再試一次。'),
    ).not.toBeInTheDocument()
  })

  it.each([403, 404, 409])(
    '不可恢復錯誤 %s 停用入口，不假裝開始',
    async (status) => {
      const { sheetsApi, fieldApi } = await import('../sheets')
      vi.mocked(sheetsApi.start).mockRejectedValue(new SheetsApiError(status))
      vi.mocked(fieldApi.get)
        .mockResolvedValueOnce(detail({ status: 'PENDING' }))
        .mockResolvedValue(
          detail({
            status: 'CANCELLED',
            allowed_actions: [],
          }),
        )
      const { router } = mountField(
        <StartAction task={detail({ status: 'PENDING' })} />,
      )
      fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
      await waitFor(() =>
        expect(
          screen.getByRole('button', {
            name: /開始填寫/,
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
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.state).toEqual({ from: '/sheets' })
  })

  it('409 重讀確認本人開始才可續填', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValueOnce(
      detail({ status: 'PENDING' }),
    )
    vi.mocked(sheetsApi.start).mockRejectedValue(new SheetsApiError(409))
    vi.mocked(sheetsApi.get).mockResolvedValue({
      ...(await import('../sheets/fixtures/sheets.get.response.json')).default,
      started_by_user: { id: 'demo-user', name_zh: 'DEMO 查核員' },
    } as Awaited<ReturnType<typeof sheetsApi.get>>)
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(sheetsApi.start).toHaveBeenCalledOnce()
  })

  it.each(['started-network', 'conflict-network', 'conflict-404'] as const)(
    '%s 重讀失敗時顯示錯誤且不假裝已開始',
    async (kind) => {
      const { fieldApi, resultsApi, sheetsApi } = await import('../sheets')
      vi.mocked(fieldApi.get)
        .mockResolvedValueOnce(detail({ status: 'PENDING' }))
        .mockRejectedValue(
          new SheetsApiError(kind.endsWith('404') ? 404 : 500),
        )
      if (kind.startsWith('conflict')) {
        vi.mocked(sheetsApi.start).mockRejectedValue(new SheetsApiError(409))
      }
      const { router } = mountField(
        <StartAction task={detail({ status: 'PENDING' })} />,
      )
      fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        kind.endsWith('404') ? /找不到/ : /無法開啟/,
      )
      expect(router.state.location.pathname).toBe('/sheets')
      expect(sheetsApi.start).toHaveBeenCalledOnce()
      if (kind.startsWith('conflict')) {
        expect(resultsApi.completionCheck).not.toHaveBeenCalled()
      } else {
        expect(resultsApi.completionCheck).toHaveBeenCalledOnce()
      }
    },
  )

  it('待填卡片過期為他人已開始時阻擋並提供返回清單', async () => {
    const { fieldApi, resultsApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({ status: 'IN_PROGRESS' }),
    )
    vi.mocked(sheetsApi.get).mockResolvedValue({
      ...(await import('../sheets/fixtures/sheets.get.response.json')).default,
      started_by_user: { id: 'other', name_zh: 'DEMO 同事' },
    } as Awaited<ReturnType<typeof sheetsApi.get>>)
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    await screen.findByRole('button', { name: '返回清單重新整理' })
    expect(resultsApi.completionCheck).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/sheets')
  })

  it('待填卡片過期且沒有開始者資訊時不猜他人', async () => {
    const { fieldApi, resultsApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({ status: 'IN_PROGRESS' }),
    )
    vi.mocked(sheetsApi.get).mockResolvedValue({
      ...(await import('../sheets/fixtures/sheets.get.response.json')).default,
      started_by_user: null,
    } as Awaited<ReturnType<typeof sheetsApi.get>>)
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    expect(
      await screen.findByText('目前無法由我來填者，請重新整理這張單。'),
    ).toBeInTheDocument()
    expect(resultsApi.completionCheck).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/sheets')
  })

  it('本人指派的進行中單即使由他人開始仍可續填', async () => {
    const { fieldApi, resultsApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({ status: 'IN_PROGRESS' }),
    )
    vi.mocked(sheetsApi.get).mockResolvedValue({
      ...(await import('../sheets/fixtures/sheets.get.response.json')).default,
      started_by_user: { id: 'other', name_zh: 'DEMO 同事' },
    } as Awaited<ReturnType<typeof sheetsApi.get>>)
    const { router } = mountField(
      <StartAction task={detail({ status: 'IN_PROGRESS' })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(sheetsApi.start).not.toHaveBeenCalled()
    expect(resultsApi.completionCheck).toHaveBeenCalledOnce()
  })

  it('409 後狀態仍待填時顯示中性說明', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(sheetsApi.start).mockRejectedValue(new SheetsApiError(409))
    vi.mocked(fieldApi.get).mockResolvedValue(detail({ status: 'PENDING' }))
    const { router } = mountField(
      <StartAction task={detail({ status: 'PENDING' })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    expect(
      await screen.findByText('這張單狀態已變動，請返回清單重新整理。'),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/sheets')
  })

  it('網路失敗後重試成功', async () => {
    const { fieldApi, resultsApi } = await import('../sheets')
    vi.mocked(fieldApi.get)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(detail())
    vi.mocked(resultsApi.completionCheck).mockResolvedValue({
      ready: false,
      problems: [
        {
          kind: 'draft_pending',
          item_id: null,
          point_id: detail().points[0].point_id,
        },
      ],
      summary: {
        point_count: 2,
        answered_count: 1,
        pass_count: 0,
        fail_count: 0,
        na_count: 0,
      },
    })
    const { router } = mountField(<StartAction task={detail()} />)
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    await screen.findByText('無法開啟填寫，請再試一次。')
    fireEvent.click(screen.getByRole('button', { name: '重新載入' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
  })

  it('改派後按最新指派確認，開始前先讀取', async () => {
    const { fieldApi, sheetsApi } = await import('../sheets')
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'PENDING',
        assignee: { id: 'other', name_zh: 'DEMO 新指派' },
      }),
    )
    mountField(<StartAction task={detail({ status: 'PENDING' })} />)
    fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
    await screen.findByRole('heading', {
      name: '這張派給 DEMO 新指派，要由你來填嗎？',
    })
    expect(sheetsApi.start).not.toHaveBeenCalled()
    await screen.findByRole('button', { name: '由我來填' })
    fireEvent.click(screen.getByRole('button', { name: '由我來填' }))
    await waitFor(() => expect(sheetsApi.start).toHaveBeenCalledOnce())
  })

  it.each(['CANCELLED', 'COMPLETED', 'CLOSED', 'ARCHIVED'] as const)(
    '最新狀態 %s 有具體說明與返回動作',
    async (state) => {
      const { fieldApi, sheetsApi } = await import('../sheets')
      vi.mocked(fieldApi.get).mockResolvedValue(
        detail({
          status:
            state === 'CANCELLED' || state === 'COMPLETED' ? state : 'PENDING',
          project_lifecycle_state:
            state === 'CLOSED' || state === 'ARCHIVED' ? state : 'ACTIVE',
          cancelled:
            state === 'CANCELLED'
              ? {
                  reason: 'DEMO 重複',
                  from_status: 'PENDING',
                  by: { id: 'demo-user', name_zh: 'DEMO 查核員' },
                  at: '2026-12-25T00:00:00Z',
                }
              : null,
        }),
      )
      mountField(<StartAction task={detail({ status: 'PENDING' })} />)
      fireEvent.click(screen.getByRole('button', { name: /開始填寫/ }))
      await screen.findByRole('button', { name: '返回清單重新整理' })
      expect(sheetsApi.start).not.toHaveBeenCalled()
      if (state === 'CANCELLED')
        expect(screen.getByText(/DEMO 重複/)).toBeInTheDocument()
    },
  )

  it('網路失敗可重試；別人的單確認後重試不再問', async () => {
    const { fieldApi } = await import('../sheets')
    const latest = detail({
      assignee: { id: 'other', name_zh: 'DEMO 同事' },
    })
    vi.mocked(fieldApi.get)
      .mockResolvedValueOnce(latest)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(latest)
    const { router } = mountField(
      <StartAction
        task={detail({
          assignee: { id: 'other', name_zh: 'DEMO 同事' },
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    fireEvent.click(await screen.findByRole('button', { name: '由我來填' }))
    await screen.findByText('無法開啟填寫，請再試一次。')
    fireEvent.click(screen.getByRole('button', { name: /繼續填寫/ }))
    await waitFor(() =>
      expect(router.state.location.pathname).toContain('/fill/'),
    )
    expect(
      screen.queryByRole('button', { name: '由我來填' }),
    ).not.toBeInTheDocument()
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

it.each(['PENDING', 'IN_PROGRESS'] as const)(
  '沒有 allowed_actions 的 %s 不顯示填寫入口',
  (status) => {
    mountField(<StartAction task={detail({ status, allowed_actions: [] })} />)
    expect(
      screen.queryByRole('button', { name: /開始填寫|繼續填寫/ }),
    ).not.toBeInTheDocument()
  },
)
