import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

async function show(permissions: string[], tab = '') {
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
  render(
    <DataMemoryRouter
      initialEntries={[
        `/projects/${project}/planning/${plan.id}/tasks/${task.id}${tab}`,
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
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

describe('T9 與既有任務路由整合', () => {
  it('任務結果入口使用既有路由並接真實結果模組', async () => {
    await show(['inspection_task.read', 'inspection_result.read'])
    fireEvent.click(await screen.findByRole('link', { name: '結果' }))
    expect(await screen.findByLabelText('結果篩選')).toBeVisible()
    expect(getResults).toHaveBeenCalledTimes(1)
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
