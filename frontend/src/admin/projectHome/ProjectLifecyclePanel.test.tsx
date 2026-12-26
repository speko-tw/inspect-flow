import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { ManagementApiError } from '../api'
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
  fireEvent.click(screen.getByRole('button', { name: '結案專案' }))
  await screen.findByText('5 人')
  expect(request).toHaveBeenCalledTimes(1)
  const dialog = screen.getByRole('dialog', { name: '結案專案？' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(dialog).toHaveClass('confirm-box-modal')
  expect(screen.getByText('2 張')).toBeVisible()
  expect(screen.getByText('4 份')).toBeVisible()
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
  expect(
    await screen.findByText(paragraph('還有 5 張查驗單尚未完成。')),
  ).toBeVisible()
  expect(
    screen.getByText(paragraph('結案後這 5 筆不能再填寫結果。')),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: '查看這 5 張查驗單' }),
  ).toHaveAttribute('href', '/projects/demo/sheets')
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
  expect(screen.queryByText(/不能再填寫結果/)).toBeNull()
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
    await screen.findByRole('link', { name: '查看查驗單清單' }),
  ).toHaveAttribute('href', '/overview/projects/demo/sheets')
  expect(screen.queryByRole('link', { name: '查看這 5 張查驗單' })).toBeNull()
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
