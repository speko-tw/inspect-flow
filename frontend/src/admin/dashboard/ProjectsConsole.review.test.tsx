import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import ProjectsConsole from './ProjectsConsole'
import { currentUserFixture } from '../../testing/contractFixtures'

const api = vi.hoisted(() => ({ listConsole: vi.fn() }))
vi.mock('./consoleApi', () => api)
vi.mock('./OverduePlans', () => ({ OverduePlans: () => null }))
vi.mock('../projectHome/ProjectLifecyclePanel', () => ({
  default: ({ onChanged }: { onChanged: (event: unknown) => void }) => (
    <>
      <button
        onClick={() =>
          onChanged({
            kind: 'changed',
            state: 'ARCHIVED',
            message: '專案已封存。',
          })
        }
      >
        模擬封存
      </button>
      <button
        onClick={() =>
          onChanged({
            kind: 'stale',
            state: 'CLOSED',
            message: '專案狀態已由其他人更新，請重新確認。',
          })
        }
      >
        模擬他人更新
      </button>
    </>
  ),
}))
const project = {
  project_id: 'demo-1',
  name: 'DEMO 甲工程',
  project_code: 'DEMO-1',
  lifecycle_state: 'ACTIVE',
  manager_count: 0,
  member_count: 3,
  managers: [],
  can_open_project: true,
  completion_rate: 0.5,
  completed_count: 2,
  completion_denominator_count: 4,
  overdue_count: 2,
  stalled_count: 1,
  undispatched_count: 3,
  updated_at: '2026-12-20T00:00:00Z',
  planned_completion_date: null,
}
const summary = {
  project_count: 2,
  active_project_count: 2,
  completion_rate: 0.5,
  pending_count: 1,
  in_progress_count: 1,
  completed_count: 2,
  overdue_count: 2,
  stalled_count: 1,
  undispatched_count: 3,
  no_manager_count: 1,
}
function Location() {
  const l = useLocation()
  return <output aria-label="網址">{l.search}</output>
}
function setup(search = '') {
  return render(
    <MemoryRouter initialEntries={['/overview' + search]}>
      <ProjectsConsole user={currentUserFixture()} />
      <Location />
    </MemoryRouter>,
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  api.listConsole.mockResolvedValue({
    summary,
    filtered_project_count: 1,
    items: [project],
    next_cursor: null,
  })
})
it('R3/R4：缺經理列顯示啟用成員、完成數與分母及長條', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  expect(screen.getByText('啟用成員 3 人')).toBeVisible()
  expect(screen.getByText('2／4・50%')).toBeVisible()
  expect(screen.getByRole('progressbar', { name: /完成率/ })).toHaveAttribute(
    'aria-valuenow',
    '50',
  )
  expect(screen.getByText('已篩選 1 個專案')).toBeVisible()
})
it('概況說明用白話講清楚：異常按鈕只篩清單、各按鈕算的單位', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  expect(
    screen.getByText(
      '按上面的異常按鈕，只會篩選下面的清單，概況數字不變。「沒有專案經理」算的是進行中的專案，其他算的是件數。',
    ),
  ).toBeVisible()
  expect(screen.queryByText(/異常晶片/)).toBeNull()
})
it('R5：晶片讀取期間保持掛載與焦點', async () => {
  setup()
  const chip = await screen.findByRole('button', { name: /逾期查驗單 2/ })
  api.listConsole.mockReturnValue(new Promise(() => {}))
  chip.focus()
  fireEvent.click(chip)
  expect(await screen.findByText('數字更新中…')).toBeVisible()
  expect(chip).toBeInTheDocument()
  expect(chip).toHaveFocus()
  expect(screen.getByLabelText('概況')).toBeInTheDocument()
})
it('R6：封存結果有名稱、動作及去向，不能誤貼成其他專案成功', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '指定專案經理' }))
  api.listConsole.mockResolvedValue({
    summary,
    filtered_project_count: 0,
    items: [],
    next_cursor: null,
  })
  fireEvent.click(screen.getByRole('button', { name: '模擬封存' }))
  expect(await screen.findByText(/DEMO 甲工程.*封存.*已封存/)).toBeVisible()
  expect(screen.queryByText('已更新專案。')).not.toBeInTheDocument()
})
it('R6：他人更新使用資訊回饋，不顯示假成功', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '指定專案經理' }))
  fireEvent.click(screen.getByRole('button', { name: '模擬他人更新' }))
  const message = await screen.findByText(/DEMO 甲工程.*其他人更新/)
  expect(message.closest('.notice')).not.toHaveClass('notice-success')
})
it('R7/R8：網址還原篩選，連結攜帶返回來源並標明經理', async () => {
  setup(
    '?view=projects&lifecycle=CLOSED&anomaly=stalled&sort=name' +
      '&q=DEMO&manager=none',
  )
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenCalledWith(
    expect.objectContaining({
      lifecycle: 'CLOSED',
      anomaly: 'stalled',
      sort: 'name',
      q: 'DEMO',
      managerId: 'none',
    }),
  )
  expect(screen.getByText('目前只看：沒有專案經理負責的專案')).toBeVisible()
  fireEvent.change(screen.getByLabelText('搜尋專案', { exact: true }), {
    target: { value: '新條件' },
  })
  await waitFor(() =>
    expect(screen.getByLabelText('網址')).toHaveTextContent(
      'q=%E6%96%B0%E6%A2%9D%E4%BB%B6',
    ),
  )
})
it('R62：封存不顯示概況數字，全部狀態標明排除封存', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'ARCHIVED' },
  })
  expect(await screen.findByText('已封存的專案不列入統計')).toBeVisible()
  expect(
    within(screen.getByLabelText('概況')).queryByRole('definition'),
  ).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'all' },
  })
  expect(await screen.findByText('概況不含已封存')).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /逾期查驗單/ })).toBeVisible(),
  )
})

it('R6：第二頁操作後重新載入已讀頁數，保留該專案列', async () => {
  const second = { ...project, project_id: 'demo-2', name: 'DEMO 第二頁工程' }
  api.listConsole.mockImplementation(async (options) => ({
    summary,
    filtered_project_count: 2,
    items: options.cursor ? [second] : [project],
    next_cursor: options.cursor ? null : 'page-2',
  }))
  setup()
  await screen.findByRole('link', { name: project.name })
  fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
  await screen.findByRole('link', { name: second.name })
  fireEvent.click(screen.getAllByRole('button', { name: '指定專案經理' })[1])
  fireEvent.click(screen.getByRole('button', { name: '模擬封存' }))
  expect(await screen.findByText(/DEMO 第二頁工程.*已封存/)).toBeVisible()
  await waitFor(() =>
    expect(
      api.listConsole.mock.calls.filter(([o]) => o.cursor === 'page-2'),
    ).toHaveLength(2),
  )
  expect(await screen.findByRole('link', { name: second.name })).toBeVisible()
})

it('R8：未知網址值回預設', async () => {
  setup('?view=unknown&lifecycle=bad&sort=bad&anomaly=bad&manager=bad')
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenCalledWith(
    expect.objectContaining({
      view: 'projects',
      lifecycle: 'current',
      anomaly: '',
      sort: 'anomalies',
      managerId: undefined,
    }),
  )
})

it('R8：實際32碼經理識別字在網址與重新進入後仍保留', async () => {
  const managerId = '0123456789abcdef0123456789abcdef'
  api.listConsole.mockImplementation(async (options) => ({
    summary,
    filtered_project_count: 1,
    items:
      options.view === 'managers'
        ? [
            {
              manager_id: managerId,
              name: 'DEMO 真實經理',
              project_count: 1,
              completed_count: 2,
              completion_denominator_count: 4,
              completion_rate: 0.5,
              overdue_count: 2,
              stalled_count: 1,
              undispatched_count: 3,
            },
          ]
        : [
            {
              ...project,
              managers: [{ user_id: managerId, name: 'DEMO 真實經理' }],
            },
          ],
    next_cursor: null,
  }))
  const rendered = setup('?view=managers')
  await screen.findByText('DEMO 真實經理')
  fireEvent.click(screen.getByRole('button', { name: '查看負責專案' }))
  await screen.findByRole('link', { name: project.name })
  await waitFor(() =>
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ managerId }),
    ),
  )
  expect(screen.getByText('目前只看：DEMO 真實經理負責的專案')).toBeVisible()
  const search = screen.getByLabelText('網址').textContent ?? ''
  rendered.unmount()
  setup(search)
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenLastCalledWith(
    expect.objectContaining({ managerId }),
  )
  expect(screen.getByText('目前只看：DEMO 真實經理負責的專案')).toBeVisible()
})

it('必修 10：組字中不寫網址，輸入框保持即時值', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  const input = screen.getByLabelText('搜尋專案', { exact: true })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'ㄗ' } })
  fireEvent.change(input, { target: { value: 'ㄗㄡˇ' } })
  // 組字期間即使超過停頓時間，也不能寫網址或查詢。
  await new Promise((done) => setTimeout(done, 600))
  // sleep-sync: 斷言的是測試自己輸入的值與「網址仍是空的」，不依賴計時器完成。
  expect(input).toHaveValue('ㄗㄡˇ')
  // sleep-sync: 同上；計時器若晚觸發，只會讓這條漏抓、不會偶發失敗。
  expect(screen.getByLabelText('網址')).toHaveTextContent(/^$/)
  expect(api.listConsole.mock.calls.some(([o]) => o.q.includes('ㄗ'))).toBe(
    false,
  )
  fireEvent.change(input, { target: { value: '走查' } })
  fireEvent.compositionEnd(input, { data: '走查' })
  await waitFor(() =>
    expect(screen.getByLabelText('網址')).toHaveTextContent(
      'q=%E8%B5%B0%E6%9F%A5',
    ),
  )
  expect(input).toHaveValue('走查')
})

it('必修 10：連續快速輸入只在停止後寫一次網址，不掉字', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  const input = screen.getByLabelText('搜尋專案', { exact: true })
  for (const value of ['D', 'DE', 'DEM', 'DEMO', 'DEMO-', 'DEMO-W03']) {
    fireEvent.change(input, { target: { value } })
    expect(input).toHaveValue(value)
  }
  expect(screen.getByLabelText('網址')).toHaveTextContent(/^$/)
  await waitFor(() =>
    expect(screen.getByLabelText('網址')).toHaveTextContent('q=DEMO-W03'),
  )
  expect(input).toHaveValue('DEMO-W03')
  const queries = api.listConsole.mock.calls.map(([o]) => o.q)
  expect(queries.filter((q) => q && q !== 'DEMO-W03')).toEqual([])
})

it('必修 10：外部改網址與切換檢視時輸入框跟著同步', async () => {
  render(
    <MemoryRouter initialEntries={['/overview?q=abc']}>
      <ProjectsConsole user={currentUserFixture()} />
      <Location />
      <Link to="/overview?q=xyz">外部連結</Link>
    </MemoryRouter>,
  )
  const input = await screen.findByLabelText('搜尋專案', { exact: true })
  expect(input).toHaveValue('abc')
  fireEvent.click(screen.getByRole('link', { name: '外部連結' }))
  await waitFor(() => expect(input).toHaveValue('xyz'))
  // 尚未寫進網址的輸入，在切換檢視時要一併清掉。
  fireEvent.change(input, { target: { value: '未送出' } })
  fireEvent.click(screen.getByRole('button', { name: '依專案經理' }))
  await waitFor(() =>
    expect(screen.getByLabelText('搜尋人員', { exact: true })).toHaveValue(''),
  )
})

it('必修 11：切到已封存時清掉異常篩選', async () => {
  setup('?anomaly=stalled')
  await screen.findByRole('link', { name: project.name })
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'ARCHIVED' },
  })
  await waitFor(() =>
    expect(screen.getByLabelText('網址')).toHaveTextContent(
      'lifecycle=ARCHIVED',
    ),
  )
  expect(screen.getByLabelText('網址')).not.toHaveTextContent('anomaly')
})

it('必修 11：網址同時帶已封存與異常時忽略異常', async () => {
  setup('?lifecycle=ARCHIVED&anomaly=stalled')
  await screen.findByRole('link', { name: project.name })
  expect(api.listConsole).toHaveBeenCalledWith(
    expect.objectContaining({ lifecycle: 'ARCHIVED', anomaly: '' }),
  )
})

it('網址不再保存經理名稱，名稱由資料取得', async () => {
  const managerId = '0123456789abcdef0123456789abcdef'
  api.listConsole.mockResolvedValue({
    summary,
    filtered_project_count: 1,
    items: [
      {
        ...project,
        managers: [
          {
            user_id: '01234567-89ab-cdef-0123-456789abcdef',
            name: 'DEMO 經理',
          },
        ],
      },
    ],
    next_cursor: null,
  })
  setup(`?manager=${managerId}&managerName=<b>偽造名稱</b>`)
  expect(
    await screen.findByText('目前只看：DEMO 經理負責的專案'),
  ).toBeVisible()
  expect(screen.queryByText(/目前只看：.*偽造名稱/)).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('排序'), {
    target: { value: 'name' },
  })
  await waitFor(() =>
    expect(screen.getByLabelText('網址')).toHaveTextContent('sort=name'),
  )
  expect(screen.getByLabelText('網址')).not.toHaveTextContent('managerName')
})

it('清單載入失敗時不顯示已篩選 0 個專案', async () => {
  api.listConsole.mockRejectedValue(new Error('boom'))
  setup()
  expect(
    await screen.findByText('無法載入全部專案，請重新載入。'),
  ).toBeVisible()
  expect(screen.queryByText(/已篩選/)).not.toBeInTheDocument()
})

const pause = () => new Promise((done) => setTimeout(done, 650))

it('必修 12：組字結束後馬上點異常晶片，晶片與搜尋字都保留', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  const input = screen.getByLabelText('搜尋專案', { exact: true })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'ㄗㄡˇ' } })
  // 點別處時組字才結束：compositionend 先於點擊。
  fireEvent.compositionEnd(input, { data: '走查' })
  fireEvent.change(input, { target: { value: '走查' } })
  fireEvent.click(screen.getByRole('button', { name: /逾期查驗單/ }))
  await pause()
  // 計時器與重新查詢都在 effect 裡，負載高時會晚於固定等待；
  // 先等停頓期過去（上面的 pause），再用 waitFor 等結果落定。
  await waitFor(() => {
    const url = screen.getByLabelText('網址').textContent ?? ''
    expect(url).toContain('anomaly=overdue')
    expect(url).toContain('q=%E8%B5%B0%E6%9F%A5')
    expect(screen.getByRole('button', { name: /逾期查驗單/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(input).toHaveValue('走查')
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ anomaly: 'overdue', q: '走查' }),
    )
  })
})

it('必修 12：組字中改選已封存，不被計時器改回', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  const input = screen.getByLabelText('搜尋專案', { exact: true })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'ㄗㄡˇ' } })
  fireEvent.compositionEnd(input, { data: 'ㄗㄡˇ' })
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'ARCHIVED' },
  })
  await pause()
  await waitFor(() => {
    expect(screen.getByLabelText('專案狀態')).toHaveValue('ARCHIVED')
    expect(screen.getByLabelText('網址').textContent).toContain(
      'lifecycle=ARCHIVED',
    )
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({ lifecycle: 'ARCHIVED', q: 'ㄗㄡˇ' }),
    )
  })
})

it('必修 12：打字後立刻改狀態與排序，三個條件都保留', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  const input = screen.getByLabelText('搜尋專案', { exact: true })
  fireEvent.change(input, { target: { value: 'DEMO' } })
  fireEvent.change(screen.getByLabelText('專案狀態'), {
    target: { value: 'CLOSED' },
  })
  fireEvent.change(screen.getByLabelText('排序'), {
    target: { value: 'name' },
  })
  await pause()
  await waitFor(() => {
    const url = screen.getByLabelText('網址').textContent ?? ''
    expect(url).toContain('q=DEMO')
    expect(url).toContain('lifecycle=CLOSED')
    expect(url).toContain('sort=name')
    expect(screen.getByLabelText('專案狀態')).toHaveValue('CLOSED')
    expect(screen.getByLabelText('排序')).toHaveValue('name')
    expect(api.listConsole).toHaveBeenLastCalledWith(
      expect.objectContaining({
        q: 'DEMO',
        lifecycle: 'CLOSED',
        sort: 'name',
      }),
    )
  })
})

it('必修 12：尚未寫入網址的搜尋字，也帶進開專案後的返回來源', async () => {
  function Destination() {
    const l = useLocation()
    return <output aria-label="來源">{JSON.stringify(l.state)}</output>
  }
  render(
    <MemoryRouter initialEntries={['/overview']}>
      <Routes>
        <Route
          path="/overview"
          element={<ProjectsConsole user={currentUserFixture()} />}
        />
        <Route path="/projects/:id" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  )
  await screen.findByRole('link', { name: project.name })
  fireEvent.change(screen.getByLabelText('搜尋專案', { exact: true }), {
    target: { value: 'DEMO' },
  })
  fireEvent.click(screen.getByRole('link', { name: project.name }))
  const state = JSON.parse(
    (await screen.findByLabelText('來源')).textContent ?? '{}',
  )
  expect(state.consoleSearch).toContain('q=DEMO')
})

it('必修 12：組字被失焦中斷、沒有 compositionend 時，搜尋仍會寫入', async () => {
  setup()
  await screen.findByRole('link', { name: project.name })
  const input = screen.getByLabelText('搜尋專案', { exact: true })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'ㄗㄡˇ' } })
  fireEvent.blur(input)
  fireEvent.change(input, { target: { value: 'DEMO' } })
  await pause()
  await waitFor(() =>
    expect(screen.getByLabelText('網址').textContent).toContain('q=DEMO'),
  )
})
