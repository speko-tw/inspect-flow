import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fieldApi, SheetsApiError } from '../sheets'
import TaskDetail from './TaskDetail'
import { detail, mockApis, mountField } from './FieldPage.testSupport'

beforeEach(() => mockApis())
afterEach(() => vi.restoreAllMocks())

describe('SHT 現場單頁', () => {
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
    const { router } = mountField(
      <TaskDetail taskId={detail().id} />,
      `/sheets/${detail().id}?floor=3F&view=INCOMPLETE&q=DEMO`,
    )
    await screen.findByRole('heading', { name: 'DEMO 查驗單', level: 1 })
    expect(screen.getByText('現在').nextElementSibling).toHaveTextContent(
      '已填 2/5 項',
    )
    expect(screen.getByText('現在').nextElementSibling).toHaveTextContent(
      '1 項不符合',
    )
    expect(screen.getByText('派給')).toBeInTheDocument()
    expect(screen.getByText('檢查表')).toBeInTheDocument()
    expect(screen.getByText('進貨數量').nextElementSibling).toHaveTextContent(
      '24 組',
    )
    expect(screen.getByText('預定完成日')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: '檢查項目' })).toHaveTextContent(
      '標準：≤ 3 m',
    )
    expect(screen.getByText(/備註：吊架間距超過規定/)).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '弄錯了？' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: '查驗單分頁' }),
    ).toHaveTextContent('項目（5）照片缺失與處置（0）')
    const items = screen.getByRole('list', { name: '檢查項目' })
    expect(items.querySelectorAll('a')[0].textContent).toContain('吊架間距')
    fireEvent.click(screen.getByRole('link', { name: '返回我的查驗單' }))
    expect(router.state.location.pathname).toBe('/sheets')
    expect(router.state.location.search).toBe(
      '?floor=3F&view=INCOMPLETE&q=DEMO',
    )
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
    await screen.findByText(/這張單已作廢，不用填了/)
    expect(screen.getByText(/DEMO 重複開單/)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /填寫/ }),
    ).not.toBeInTheDocument()
  })

  it('完成與封存頁保留內容、沒有寫入操作', async () => {
    vi.mocked(fieldApi.get).mockResolvedValue(
      detail({
        status: 'COMPLETED',
        allowed_actions: [],
        project_lifecycle_state: 'ARCHIVED',
      }),
    )
    mountField(<TaskDetail taskId={detail().id} />)
    await screen.findByText('專案已封存')
    expect(screen.getByRole('list', { name: '檢查項目' })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /填寫/ }),
    ).not.toBeInTheDocument()
  })

  it.each([403, 404, 500])(
    '詳情失敗 %s 有返回出路且不顯示舊內容',
    async (status) => {
      vi.mocked(fieldApi.get).mockRejectedValue(new SheetsApiError(status))
      mountField(<TaskDetail taskId={detail().id} />)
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
    },
  )
})
