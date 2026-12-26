import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import { createMockPlanningClient } from './api.mock'
import PlanningPage from './PlanningPage'
import {
  clearTaskDraftHandoff,
  peekTaskDraftHandoff,
  setTaskDraftHandoff,
} from './taskDraftHandoff'

const projectId = 'project-demo-1'
const base = `/projects/${projectId}/sheets/planning`

function Probe() {
  const location = useLocation()
  return <output aria-label="目前網址">{location.pathname}</output>
}

let go: (to: string) => void = () => {}

/** 讓測試能像使用者換頁一樣改網址。 */
function Nav() {
  const navigate = useNavigate()
  useEffect(() => {
    go = (to) => navigate(to)
  }, [navigate])
  return null
}

function open(
  client: ReturnType<typeof createMockPlanningClient>,
  path: string,
  permissions?: string[],
) {
  return render(
    <DataMemoryRouter initialEntries={[path]}>
      <CurrentUserProvider
        value={{ user: currentUserFixture(), clear: () => {} }}
      >
        <PlanningPage
          client={client}
          initialProjectId={projectId}
          viewerPermissions={permissions}
        />
      </CurrentUserProvider>
      <Probe />
      <Nav />
    </DataMemoryRouter>,
  )
}

async function click(element: Element) {
  await act(async () => {
    fireEvent.click(element)
  })
}

afterEach(() => clearTaskDraftHandoff())

describe('#1267 新增項目後接到任務表單', () => {
  it('進入新增任務時，已交接的項目預先勾選；建立任務成功後才清掉', async () => {
    const client = createMockPlanningClient()
    const plan = await client.createPlan(projectId, { name: '橋梁計畫' })
    const items = await client.listProjectItems(projectId)
    setTaskDraftHandoff(projectId, [items[1].id])
    open(client, `${base}/${plan.id}/tasks/new`)
    const box = await screen.findByRole('checkbox', {
      name: new RegExp(items[1].title),
    })
    await waitFor(() => expect(box).toBeChecked())
    expect(
      screen.getByRole('checkbox', { name: new RegExp(items[0].title) }),
    ).not.toBeChecked()
    // 還沒建立任務前保留，選錯計畫再換時預選不會消失。
    expect(peekTaskDraftHandoff(projectId)).toEqual([items[1].id])
    await click(screen.getByRole('button', { name: '新增草稿查核任務' }))
    await waitFor(() =>
      expect(screen.getByLabelText('目前網址').textContent).not.toMatch(
        /tasks\/new$/,
      ),
    )
    expect(peekTaskDraftHandoff(projectId)).toEqual([])
  })

  it('離開表單後改選另一個計畫，預選仍在', async () => {
    const client = createMockPlanningClient()
    const planA = await client.createPlan(projectId, { name: '甲計畫' })
    const planB = await client.createPlan(projectId, { name: '乙計畫' })
    const items = await client.listProjectItems(projectId)
    setTaskDraftHandoff(projectId, [items[0].id])
    open(client, `${base}/${planA.id}/tasks/new`)
    await waitFor(async () =>
      expect(
        await screen.findByRole('checkbox', {
          name: new RegExp(items[0].title),
        }),
      ).toBeChecked(),
    )
    // 預選過的表單算有變更，取消要先確認捨棄。
    await click(screen.getByRole('button', { name: '取消' }))
    await click(await screen.findByRole('button', { name: '捨棄變更' }))
    await waitFor(() =>
      expect(screen.getByLabelText('目前網址').textContent).toBe(
        `${base}/${planA.id}`,
      ),
    )
    await act(async () => go(`${base}/${planB.id}/tasks/new`))
    const box = await screen.findByRole('checkbox', {
      name: new RegExp(items[0].title),
    })
    await waitFor(() => expect(box).toBeChecked())
  })

  it('清單提示可以關閉，關閉後預選也不再套用', async () => {
    const client = createMockPlanningClient()
    await client.createPlan(projectId, { name: '甲計畫' })
    await client.createPlan(projectId, { name: '乙計畫' })
    const items = await client.listProjectItems(projectId)
    setTaskDraftHandoff(projectId, [items[0].id])
    open(client, base)
    await screen.findByText(/請先選一個計畫/)
    await click(screen.getByRole('button', { name: '不用了，關閉提示' }))
    expect(screen.queryByText(/請先選一個計畫/)).toBeNull()
    expect(peekTaskDraftHandoff(projectId)).toEqual([])
  })

  it('沒有交接時不預先勾選', async () => {
    const client = createMockPlanningClient()
    const plan = await client.createPlan(projectId, { name: '橋梁計畫' })
    const items = await client.listProjectItems(projectId)
    open(client, `${base}/${plan.id}/tasks/new`)
    const box = await screen.findByRole('checkbox', {
      name: new RegExp(items[0].title),
    })
    expect(box).not.toBeChecked()
  })

  it('沒有計畫時，建立計畫後直接接回任務表單並已勾選', async () => {
    const client = createMockPlanningClient()
    const items = await client.listProjectItems(projectId)
    setTaskDraftHandoff(projectId, [items[0].id])
    open(client, `${base}/new`)
    fireEvent.change(await screen.findByLabelText(/計畫名稱/), {
      target: { value: '第一份計畫' },
    })
    await click(screen.getByRole('button', { name: /新增查核計畫|建立/ }))
    await waitFor(() =>
      expect(screen.getByLabelText('目前網址').textContent).toMatch(
        /\/planning\/[^/]+\/tasks\/new$/,
      ),
    )
    expect(
      await screen.findByRole('checkbox', {
        name: new RegExp(items[0].title),
      }),
    ).toBeChecked()
  })

  it('有多個計畫時，清單提示要先選計畫並寫出項目名稱', async () => {
    const client = createMockPlanningClient()
    await client.createPlan(projectId, { name: '甲計畫' })
    await client.createPlan(projectId, { name: '乙計畫' })
    const items = await client.listProjectItems(projectId)
    setTaskDraftHandoff(projectId, [items[0].id])
    open(client, base)
    const hint = await screen.findByText(/請先選一個計畫/)
    expect(hint).toHaveTextContent(items[0].title)
  })

  it('任務表單說明可多選交給同一人，建議指派人只是建議', async () => {
    const client = createMockPlanningClient()
    const plan = await client.createPlan(projectId, { name: '橋梁計畫' })
    open(client, `${base}/${plan.id}/tasks/new`)
    expect(await screen.findByText(/一次可以勾選多個項目/)).toBeVisible()
    expect(
      screen.getByText(/建議指派人.*只是建議.*開始查核的人/),
    ).toBeVisible()
  })
})

describe('#1267 任務頁的「去現場查核」', () => {
  async function dispatched(dispatch: boolean) {
    const client = createMockPlanningClient()
    const plan = await client.createPlan(projectId, { name: '橋梁計畫' })
    const items = await client.listProjectItems(projectId)
    const task = await client.createTask(plan.id, {
      name: '橋面查核',
      item_ids: [items[0].id],
      zone_id: null,
      location_text: '北側',
      suggested_assignee_id: null,
    })
    if (dispatch) await client.dispatchTask(task.id)
    return { client, plan, task }
  }
  const allowed = [
    'inspection_plan.read',
    'inspection_task.read',
    'inspection_task.inspect',
  ]

  it('已派出且本人有現場權限：連到該任務的現場頁', async () => {
    const { client, plan, task } = await dispatched(true)
    open(client, `${base}/${plan.id}/tasks/${task.id}`, allowed)
    expect(
      await screen.findByRole('link', { name: '去現場查核' }),
    ).toHaveAttribute('href', `/sheets/${task.id}`)
  })

  it('管理者（不限制權限）也看得到', async () => {
    const { client, plan, task } = await dispatched(true)
    open(client, `${base}/${plan.id}/tasks/${task.id}`)
    expect(
      await screen.findByRole('link', { name: '去現場查核' }),
    ).toBeVisible()
  })

  it('尚未派出時不顯示', async () => {
    const { client, plan, task } = await dispatched(false)
    open(client, `${base}/${plan.id}/tasks/${task.id}`, allowed)
    await screen.findByRole('heading', { name: /橋面查核/ })
    expect(screen.queryByRole('link', { name: '去現場查核' })).toBeNull()
  })

  it('沒有現場查核權限時不顯示', async () => {
    const { client, plan, task } = await dispatched(true)
    open(client, `${base}/${plan.id}/tasks/${task.id}`, [
      'inspection_plan.read',
      'inspection_task.read',
    ])
    await screen.findByRole('heading', { name: /橋面查核/ })
    expect(screen.queryByRole('link', { name: '去現場查核' })).toBeNull()
  })
})
