import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Link } from 'react-router'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import PlanningPage from '../planning/PlanningPage'
import { createMockPlanningClient } from '../planning/api.mock'
import { getResults, readHistory } from './api'

vi.mock('./api', () => ({ getResults: vi.fn(), readHistory: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getResults).mockResolvedValue({ items: [], has_defects: false })
  vi.mocked(readHistory).mockResolvedValue([])
})

async function show(permissions: string[], tab = '', completed = false) {
  const client = createMockPlanningClient()
  const project = 'project-demo-1'
  const plan = await client.createPlan(project, { name: '結果計畫' })
  const items = await client.listProjectItems(project)
  const task = await client.createTask(plan.id, {
    name: '結果任務',
    item_ids: [items[0].id],
    zone_id: null,
    location_text: '',
    suggested_assignee_id: null,
  })
  if (completed) {
    const getPlan = client.getPlan.bind(client)
    vi.spyOn(client, 'getPlan').mockImplementation(async (id) => {
      const found = await getPlan(id)
      return {
        ...found,
        tasks: found.tasks?.map((entry) => ({
          ...entry,
          status: 'COMPLETED' as const,
        })),
      }
    })
  }
  // 路由與結果資料分層載入，先完成 effect 才讓互動斷言開始計時。
  await act(async () => {
    render(
      <DataMemoryRouter
        initialEntries={[
          `/projects/${project}/sheets/planning/${plan.id}/tasks/${task.id}${tab}`,
        ]}
      >
        <CurrentUserProvider
          value={{ user: currentUserFixture(), clear: vi.fn() }}
        >
          <PlanningPage
            client={client}
            initialProjectId={project}
            viewerPermissions={permissions}
          />
          <Link to="/outside">離開結果頁</Link>
        </CurrentUserProvider>
      </DataMemoryRouter>,
    )
  })
}

describe('T9 與既有任務路由整合', () => {
  it('複查草稿的站內離開只使用一個 blocker，保留及放棄都有效', async () => {
    vi.mocked(getResults).mockResolvedValue({
      has_defects: true,
      items: [
        {
          item_id: 'item',
          title: '固定',
          item_status: 'COMPLETED',
          needs_reinspection: false,
          points: [
            {
              point_id: 'point',
              sequence: 1,
              title: '固定點',
              measurement_fields: [],
              result: {
                point_id: 'point',
                outcome: 'FAIL',
                severity: 'MODERATE',
                comment: '待補強',
                na_reason: null,
                measurements: [],
                revision: 1,
                recorded_by: { name_zh: '檢查員', is_me: true },
                updated_at: '2026-12-06T01:00:00Z',
                voided_at: null,
                void_reason: null,
                follow_up: { status: 'OPEN', count: 0, latest: null },
              },
            },
          ],
        },
      ],
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await show(
        [
          'inspection_task.read',
          'inspection_result.read',
          'inspection_result.follow_up',
        ],
        '?tab=results',
        true,
      )
      fireEvent.click(
        await screen.findByRole('button', { name: /項次 1：固定點/ }),
      )
      fireEvent.click(screen.getByRole('button', { name: '登記改善複查' }))
      fireEvent.change(screen.getByLabelText('說明（必填）'), {
        target: { value: '尚未完成的複查草稿' },
      })
      fireEvent.click(screen.getByRole('link', { name: '離開結果頁' }))
      expect(await screen.findByText('有尚未儲存的變更')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '留在登記頁' }))
      expect(screen.getByLabelText('說明（必填）')).toHaveValue(
        '尚未完成的複查草稿',
      )
      fireEvent.click(screen.getByRole('link', { name: '離開結果頁' }))
      fireEvent.click(await screen.findByRole('button', { name: '放棄修改' }))
      await waitFor(() =>
        expect(screen.queryByLabelText('說明（必填）')).toBeNull(),
      )
      expect(
        warn.mock.calls
          .flat()
          .some((value) => String(value).includes('one blocker')),
      ).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })

  it('任務結果入口使用既有路由並接真實結果模組', async () => {
    await show(['inspection_task.read', 'inspection_result.read'])
    fireEvent.click(await screen.findByRole('button', { name: '結果' }))
    expect(await screen.findByLabelText('結果篩選')).toBeVisible()
    expect(getResults).toHaveBeenCalledTimes(1)
  })

  it('CMV-R16：查閱人員只讀結果，查核人員以上才讀歷史', async () => {
    await show(
      ['inspection_task.read', 'inspection_result.read'],
      '?tab=results',
    )
    expect(await screen.findByLabelText('結果篩選')).toBeVisible()
    expect(readHistory).not.toHaveBeenCalled()
  })

  it('有歷史讀取權時請求作廢結果與更正紀錄', async () => {
    await show(
      [
        'inspection_task.read',
        'inspection_result.read',
        'inspection_result.read_history',
      ],
      '?tab=results',
    )
    expect(await screen.findByText('更正紀錄')).toBeVisible()
    expect(readHistory).toHaveBeenCalledTimes(2)
  })

  it('沒有結果讀取權不顯示入口', async () => {
    await show(['inspection_task.read'])
    await screen.findByRole('heading', { name: /結果任務/ })
    expect(screen.queryByRole('link', { name: '結果' })).toBeNull()
    expect(getResults).not.toHaveBeenCalled()
  })

  it('直接輸入結果網址也不繞過權限、不發結果請求', async () => {
    await show(['inspection_task.read'], '?tab=results')
    expect(await screen.findByText('無權限查看結果')).toBeVisible()
    expect(getResults).not.toHaveBeenCalled()
    expect(readHistory).not.toHaveBeenCalled()
  })
})
