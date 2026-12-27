import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { ManagementApiError } from '../api'
import { HttpTimeoutError } from '../../http'
import ProjectLifecyclePanel from './ProjectLifecyclePanel'
import { waitForFocus } from '../../testing/focus'

const request = vi.hoisted(() => vi.fn())
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  request,
}))

vi.mock('../../sheets', async (original) => ({
  ...(await original<typeof import('../../sheets')>()),
  lifecycleApi: {
    get: (pid: string) => request(`/projects/${pid}/lifecycle`),
  },
}))

beforeEach(() => {
  request.mockReset()
})

it('先列影響、取消不寫入，確認時帶版本，連按只送一次', async () => {
  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 7,
    unfinished_task_count: 3,
    member_count: 5,
    completed_unreported_task_count: 2,
    pending_issue_report_count: 4,
  })
  const changed = vi.fn()
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        state="ACTIVE"
        onChanged={changed}
      />
    </MemoryRouter>,
  )
  // 結案入口是外框按鈕：藍底只留給頁上「開查驗單」那一顆。
  expect(screen.getByRole('button', { name: '結案專案' })).not.toHaveClass(
    'btn-primary',
  )
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByText('5 人')
  expect(request).toHaveBeenCalledTimes(1)
  const dialog = screen.getByRole('dialog', { name: '結案專案？' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(dialog).toHaveClass('confirm-box-modal')
  expect(screen.getByText('2 張')).toBeVisible()
  expect(screen.getByText('4 份')).toBeVisible()
  // 這一列含「缺失待處理」的單，所以會比概況的「完成」張數多；字面上講清楚。
  expect(
    screen.getByText('已查完、還沒收進報告的單（含缺失待處理）'),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '確認結案' })).toHaveClass(
    'btn-primary',
  )
  await waitForFocus(() => screen.getByRole('button', { name: '取消' }))
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(request).toHaveBeenCalledTimes(1)

  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 7,
    unfinished_task_count: 3,
    member_count: 5,
    completed_unreported_task_count: 2,
    pending_issue_report_count: 4,
  })
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  let resolve: () => void = () => undefined
  request.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        resolve = done
      }),
  )
  const confirm = screen.getByRole('button', { name: '確認結案' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  expect(request).toHaveBeenCalledTimes(3)
  expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({
    state: 'CLOSED',
    expected_revision: 7,
    reason: null,
  })
  resolve()
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
})

it('封存恢復到結案，空白原因不寫入，衝突時保留輸入與說明', async () => {
  request.mockResolvedValueOnce({
    state: 'ARCHIVED',
    revision: 2,
    unfinished_task_count: 1,
    member_count: 2,
    completed_unreported_task_count: 0,
    pending_issue_report_count: 0,
  })
  const changed = vi.fn()
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        state="ARCHIVED"
        onChanged={changed}
      />
    </MemoryRouter>,
  )
  expect(
    screen.queryByRole('button', { name: '結案專案' }),
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '恢復專案' }))
  const reason = await screen.findByLabelText('恢復原因（必填）')
  // 確認框在畫面出現後才把焦點放到取消；先等它就位，否則會搶走後面的焦點。
  await waitForFocus(screen.getByRole('button', { name: '取消' }))
  // #1295：封存要恢復兩次，按下去之前就要知道這次只回到「已結案」。
  expect(
    screen.getByText(
      '恢復後會先回到「已結案」：查驗資料仍只能查看，報告可以新增、產製與編修。要繼續查驗，請再按一次「恢復專案」回到「進行中」。',
    ),
  ).toBeVisible()
  // 未完成任務在封存時本來就不能填，不是這次恢復造成的。
  expect(screen.queryByText(/結案後/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '恢復專案' }))
  expect(await screen.findByText('請填寫恢復原因。')).toBeVisible()
  await waitForFocus(reason)
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.change(reason, { target: { value: '  補辦報告  ' } })
  request.mockRejectedValueOnce(
    new ManagementApiError(409, 'project.lifecycle_conflict'),
  )
  fireEvent.click(screen.getByRole('button', { name: '恢復專案' }))
  await screen.findByText('專案狀態已變更，請重新載入後再操作。')
  expect(reason).toHaveValue('  補辦報告  ')
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    state: 'CLOSED',
    expected_revision: 2,
    reason: '補辦報告',
  })
  expect(changed).not.toHaveBeenCalled()
})

it('區塊叫「專案狀態」，結案確認明講未完成任務不能再填寫並提供查看', async () => {
  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 1,
    unfinished_task_count: 5,
    member_count: 2,
    completed_unreported_task_count: 0,
    pending_issue_report_count: 0,
  })
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        state="ACTIVE"
        onChanged={vi.fn()}
      />
    </MemoryRouter>,
  )
  expect(screen.getByRole('heading', { name: '專案狀態' })).toBeVisible()
  expect(screen.queryByText('專案生命週期')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  // 數字加單位用 NoBreak 包住，文字被拆成多個節點，改比段落的完整文字。
  const paragraph = (text: string) => (_: string, element: Element | null) =>
    element?.tagName === 'P' && element.textContent === text
  // 表格列已經列出 5 張，下面只留一句後果加一個連結，不再重複數字。
  expect(
    await screen.findByText(paragraph('這些單結案後不能再填寫。 查看這 5 張')),
  ).toBeVisible()
  expect(screen.queryByText(/尚未完成/)).toBeNull()
  expect(screen.getByRole('link', { name: '查看這 5 張' })).toHaveAttribute(
    'href',
    '/projects/demo/sheets',
  )
  // 結案後果用淺藍說明框，不是一般段落。
  expect(
    screen.getByText(/結案後：查驗資料唯讀/).closest('.notice'),
  ).toHaveClass('notice-info')
})

it('沒有未完成任務時不顯示不能填寫的說明', async () => {
  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 1,
    unfinished_task_count: 0,
    member_count: 2,
    completed_unreported_task_count: 0,
    pending_issue_report_count: 0,
  })
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        state="ACTIVE"
        onChanged={vi.fn()}
      />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  expect(screen.getAllByText('0 張')).toHaveLength(2)
  expect(screen.getByText('0 份')).toBeVisible()
  expect(screen.queryByText(/這些單結案後不能再填寫/)).toBeNull()
  expect(screen.queryByRole('link', { name: /查看這/ })).toBeNull()
})

it.each([
  ['ACTIVE', 'CLOSED', '專案已結案。'],
  ['CLOSED', 'ARCHIVED', '專案已封存。'],
  ['ARCHIVED', 'CLOSED', '專案已恢復為結案。'],
  ['CLOSED', 'ACTIVE', '專案已恢復為進行中。'],
] as const)(
  '%s 改為 %s 成功後，本區塊顯示結果並承接焦點（UDS-R18、RG-M25）',
  async (from, to, message) => {
    request.mockResolvedValueOnce({
      state: from,
      revision: 3,
      unfinished_task_count: 0,
      member_count: 2,
      completed_unreported_task_count: 0,
      pending_issue_report_count: 0,
    })
    const view = render(
      <MemoryRouter>
        <ProjectLifecyclePanel
          projectId="demo"
          state={from}
          onChanged={vi.fn()}
        />
      </MemoryRouter>,
    )
    const trigger =
      to === 'CLOSED' && from === 'ACTIVE'
        ? '結案專案'
        : to === 'ARCHIVED'
          ? '封存專案'
          : '恢復專案'
    // 封存、結案、恢復都是一般確認（矩陣：封存不是危險操作）：觸發鈕不用紅色
    // 外框，確認鈕是一般主色。
    expect(screen.getByRole('button', { name: trigger })).not.toHaveClass(
      'btn-danger-outline',
    )
    fireEvent.click(screen.getByRole('button', { name: trigger }))
    await screen.findByRole('button', { name: '取消' })
    if (from === 'ARCHIVED' || to === 'ACTIVE') {
      fireEvent.change(await screen.findByLabelText('恢復原因（必填）'), {
        target: { value: '補辦報告' },
      })
    }
    request.mockResolvedValueOnce({})
    fireEvent.click(
      screen.getByRole('button', {
        name: from === 'ACTIVE' ? '確認結案' : trigger,
      }),
    )
    // 確認框裡的說明框也是 status；等確認框收起來，再找結果。
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(message)
    await waitFor(() => expect(status).toHaveFocus())
    // 外層重載後狀態改變，結果仍留在同一區塊。
    view.rerender(
      <MemoryRouter>
        <ProjectLifecyclePanel
          projectId="demo"
          state={to}
          onChanged={vi.fn()}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('status')).toHaveTextContent(message)
  },
)

it('跨專案非成員的確認連結只進最小查驗單清單', async () => {
  request.mockResolvedValueOnce({
    state: 'ACTIVE',
    revision: 1,
    unfinished_task_count: 5,
    member_count: 2,
    completed_unreported_task_count: 0,
    pending_issue_report_count: 0,
  })
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        taskListPath="/overview/projects/demo/sheets"
        onChanged={vi.fn()}
      />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  expect(
    await screen.findByRole('link', { name: '查看這 5 張' }),
  ).toHaveAttribute('href', '/overview/projects/demo/sheets')
})

it('R6：他人先改狀態時回傳stale結果，不當作本次寫入成功', async () => {
  request.mockResolvedValueOnce({
    state: 'CLOSED',
    revision: 8,
    unfinished_task_count: 1,
    member_count: 2,
    completed_unreported_task_count: 0,
    pending_issue_report_count: 0,
  })
  const changed = vi.fn()
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        state="ACTIVE"
        onChanged={changed}
      />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'stale', state: 'CLOSED' }),
    ),
  )
  expect(request).toHaveBeenCalledTimes(1)
})

it('不認得的狀態不開確認框，也不回報成功', async () => {
  request.mockResolvedValueOnce({ state: 'UNKNOWN', revision: 1 })
  const changed = vi.fn()
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel projectId="demo" onChanged={changed} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(changed).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledTimes(1)
})

const impact = (state: 'ACTIVE' | 'CLOSED', revision: number) => ({
  state,
  revision,
  unfinished_task_count: 3,
  member_count: 2,
  completed_unreported_task_count: 0,
  pending_issue_report_count: 0,
})

function renderActive(onChanged = vi.fn()) {
  render(
    <MemoryRouter>
      <ProjectLifecyclePanel
        projectId="demo"
        state="ACTIVE"
        onChanged={onChanged}
      />
    </MemoryRouter>,
  )
  return onChanged
}

it('寫入帶 30 秒期限，確認框數字列「文字靠左、數字靠右」', async () => {
  request.mockResolvedValueOnce(impact('ACTIVE', 7))
  renderActive()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  const row = screen.getByText('專案成員').closest('dl, div')
  expect(row?.className).toContain('infoRowEnd')
  request.mockResolvedValueOnce({})
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(request.mock.calls[1][2]).toEqual({ timeoutMs: 30_000 })
})

it('結案寫入逾時：解鎖並說不確定，重新確認發現已結案就算完成', async () => {
  request.mockResolvedValueOnce(impact('ACTIVE', 7))
  const changed = renderActive()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  request.mockRejectedValueOnce(new HttpTimeoutError('POST'))
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  expect(
    await screen.findByText(/還不確定有沒有結案。請按「重新確認」/),
  ).toBeVisible()
  // 按鈕解鎖，且改成「重新確認」；此時不能宣稱成功。
  const recheck = screen.getByRole('button', { name: '重新確認' })
  expect(recheck).toBeEnabled()
  expect(screen.queryByRole('button', { name: '確認結案' })).toBeNull()
  expect(changed).not.toHaveBeenCalled()
  // 後端其實已經提交：重讀看到已結案。
  request.mockResolvedValueOnce(impact('CLOSED', 8))
  fireEvent.click(recheck)
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'changed', state: 'CLOSED' }),
    ),
  )
  expect(await screen.findByText('專案已結案。')).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  // 只寫入過一次，重新確認是讀取。
  expect(
    request.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(1)
})

it('逾時後重新確認發現沒生效：更新版本，可再送出，帶新版本', async () => {
  request.mockResolvedValueOnce(impact('ACTIVE', 7))
  const changed = renderActive()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  request.mockRejectedValueOnce(new HttpTimeoutError('POST'))
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  await screen.findByRole('button', { name: '重新確認' })
  request.mockResolvedValueOnce(impact('ACTIVE', 9))
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText(/沒有生效，專案狀態沒變/)).toBeVisible()
  request.mockResolvedValueOnce({})
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  const posts = request.mock.calls.filter(
    ([, init]) => init?.method === 'POST',
  )
  expect(posts).toHaveLength(2)
  expect(JSON.parse(posts[1][1].body).expected_revision).toBe(9)
})

it('逾時後重新確認也讀不到：維持不確定，不亂說成功或失敗', async () => {
  request.mockResolvedValueOnce(impact('ACTIVE', 7))
  const changed = renderActive()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  request.mockRejectedValueOnce(new HttpTimeoutError('POST'))
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  await screen.findByRole('button', { name: '重新確認' })
  request.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }))
  expect(await screen.findByText(/還是讀不到專案現在的狀態/)).toBeVisible()
  expect(screen.getByRole('button', { name: '重新確認' })).toBeEnabled()
  expect(changed).not.toHaveBeenCalled()
})

it('不確定有沒有生效時按取消：請外層重讀狀態，不留舊畫面', async () => {
  request.mockResolvedValueOnce(impact('ACTIVE', 7))
  const changed = renderActive()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  request.mockRejectedValueOnce(new HttpTimeoutError('POST'))
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  await screen.findByRole('button', { name: '重新確認' })
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(changed).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'stale', state: 'ACTIVE' }),
  )
})

it('版本衝突（409）：照舊顯示衝突說明，不進「不確定」流程', async () => {
  request.mockResolvedValueOnce(impact('ACTIVE', 7))
  const changed = renderActive()
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByRole('button', { name: '取消' })
  request.mockRejectedValueOnce(
    new ManagementApiError(409, 'project.lifecycle_conflict'),
  )
  fireEvent.click(screen.getByRole('button', { name: '確認結案' }))
  expect(
    await screen.findByText('專案狀態已變更，請重新載入後再操作。'),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '重新確認' })).toBeNull()
  expect(changed).not.toHaveBeenCalled()
})
