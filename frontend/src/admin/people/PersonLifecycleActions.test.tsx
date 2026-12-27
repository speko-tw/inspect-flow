import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { User } from '../api'
import type { UserDeleteImpact, UserDeleteResponse } from '../lifecycleApi'
import { PersonLifecycleActions } from './PersonLifecycleActions'

const activeUser: User = {
  id: 'person-1',
  username: 'lin.mu',
  email: 'lin@example.test',
  name_zh: '林沐青',
  name_en: null,
  company_id: null,
  department: null,
  location: null,
  employee_no: null,
  extension_1: null,
  extension_2: null,
  mobile: null,
  line_id: null,
  wechat_id: null,
  responsibilities: null,
  auth_source: 'local',
  is_active: true,
  is_admin: false,
  is_system: false,
}

const impact = {
  referenced_project_count: 3,
  incomplete_assignment_count: 2,
  sole_project_manager: true,
} satisfies UserDeleteImpact

function renderActions({
  user = activeUser,
  isAdmin = true,
  canManagePeople = true,
  viewerId = 'admin-1',
  onDeleted = vi.fn(),
  onRequestAction = vi.fn(),
}: {
  user?: User
  isAdmin?: boolean
  canManagePeople?: boolean
  viewerId?: string
  onDeleted?: (result: UserDeleteResponse) => void
  onRequestAction?: (action: 'deactivate' | 'activate' | 'reset') => void
} = {}) {
  return render(
    <PersonLifecycleActions
      busy={false}
      canManagePeople={canManagePeople}
      isAdmin={isAdmin}
      onDeleted={onDeleted}
      onRequestAction={onRequestAction}
      user={user}
      viewerId={viewerId}
    />,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PersonLifecycleActions', () => {
  it('帳號管理中只有最後一列永久刪除使用危險樣式', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(impact)),
    )
    renderActions({ user: { ...activeUser, is_active: false } })
    const actions = screen.getByRole('region', { name: '帳號管理' })
    const buttons = within(actions).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual([
      '啟用帳號',
      '重設臨時密碼',
      '刪除人員…',
    ])
    expect(buttons[0]).not.toHaveClass('btn-danger-outline')
    expect(buttons[1]).not.toHaveClass('btn-danger-outline')
    expect(buttons[2]).toHaveClass('btn-danger-outline')

    fireEvent.click(buttons[2])
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    const expandedButtons = within(actions).getAllByRole('button')
    expect(expandedButtons.map((button) => button.textContent)).toEqual([
      '啟用帳號',
      '重設臨時密碼',
      '取消刪除',
      '永久刪除人員',
    ])
    expect(expandedButtons[expandedButtons.length - 1]).toHaveClass(
      'btn-danger',
    )
  })

  it('將停用、啟用與重設密碼送回既有確認流程', () => {
    const onRequestAction = vi.fn()
    const { rerender } = renderActions({ onRequestAction })
    fireEvent.click(screen.getByRole('button', { name: '停用帳號' }))
    expect(onRequestAction).toHaveBeenLastCalledWith('deactivate')
    rerender(
      <PersonLifecycleActions
        busy={false}
        canManagePeople
        isAdmin
        onDeleted={vi.fn()}
        onRequestAction={onRequestAction}
        user={{ ...activeUser, is_active: false }}
        viewerId="admin-1"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '啟用帳號' }))
    fireEvent.click(screen.getByRole('button', { name: '重設臨時密碼' }))
    expect(onRequestAction).toHaveBeenNthCalledWith(2, 'activate')
    expect(onRequestAction).toHaveBeenNthCalledWith(3, 'reset')
  })

  it('非 Admin 或本人不提供重設與永久刪除，已刪除者不提供任何操作', () => {
    const inactive = { ...activeUser, is_active: false }
    const { rerender } = renderActions({
      user: inactive,
      isAdmin: false,
      canManagePeople: false,
    })
    expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
    expect(screen.queryByRole('button', { name: '刪除人員…' })).toBeNull()
    rerender(
      <PersonLifecycleActions
        busy={false}
        canManagePeople
        isAdmin={false}
        onDeleted={vi.fn()}
        onRequestAction={vi.fn()}
        user={inactive}
        viewerId="manager-1"
      />,
    )
    expect(screen.getByRole('button', { name: '刪除人員…' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '重設臨時密碼' })).toBeNull()
    rerender(
      <PersonLifecycleActions
        busy={false}
        canManagePeople
        isAdmin
        onDeleted={vi.fn()}
        onRequestAction={vi.fn()}
        user={{ ...inactive, is_admin: true }}
        viewerId={inactive.id}
      />,
    )
    expect(screen.queryByRole('button', { name: '刪除人員…' })).toBeNull()
    rerender(
      <PersonLifecycleActions
        busy={false}
        canManagePeople
        isAdmin
        onDeleted={vi.fn()}
        onRequestAction={vi.fn()}
        user={{ ...inactive, deleted_at: '2026-12-01T00:00:00Z' }}
        viewerId="admin-1"
      />,
    )
    expect(screen.queryByRole('region', { name: '帳號管理' })).toBeNull()
  })

  it('先停用帳號，開啟刪除時只載入三欄影響摘要', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(impact)),
    )
    const inactive = { ...activeUser, is_active: false }
    const { rerender } = renderActions()
    expect(screen.getByText('請先停用帳號，再進行永久刪除。')).toBeVisible()
    rerender(
      <PersonLifecycleActions
        busy={false}
        canManagePeople
        isAdmin
        onDeleted={vi.fn()}
        onRequestAction={vi.fn()}
        user={inactive}
        viewerId="admin-1"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    const summary = await screen.findByLabelText('刪除影響摘要')
    expect(summary).toHaveTextContent('引用專案：3')
    expect(summary).toHaveTextContent('未完成指派：2')
    expect(summary).toHaveTextContent('刪除後至少有一個專案會沒有專案經理。')
    expect(summary).not.toHaveTextContent('專案名稱')
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/users/person-1/delete-impact',
      expect.objectContaining({ credentials: 'same-origin' }),
    )
  })

  it('摘要 shape 不完整時禁止刪除且不補造計數', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        referenced_project_count: 3,
        incomplete_assignment_count: 'unknown',
        sole_project_manager: false,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderActions({ user: { ...activeUser, is_active: false } })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    expect(screen.getByRole('button', { name: '永久刪除人員' })).toBeDisabled()
    expect(fetchMock.mock.calls).toHaveLength(1)
  })

  it('影響摘要失敗時禁止刪除，可重試後要求完整帳號名稱', async () => {
    let attempt = 0
    const fetchMock = vi.fn(async () => {
      attempt += 1
      return attempt === 1
        ? Response.json(
            { error: { code: 'permission.denied' } },
            { status: 403 },
          )
        : Response.json(impact)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderActions({ user: { ...activeUser, is_active: false } })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    const confirmation = screen.getByLabelText(/輸入帳號名稱/)
    const submit = screen.getByRole('button', { name: '永久刪除人員' })
    fireEvent.change(confirmation, { target: { value: activeUser.username } })
    expect(submit).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重新載入摘要' }))
    expect(await screen.findByLabelText('刪除影響摘要')).toBeVisible()
    expect(submit).toBeEnabled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('以完整帳號名稱送 DELETE body，成功後導回清單回呼', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) =>
      init?.method === 'DELETE'
        ? Response.json({
            id: activeUser.id,
            deleted: true,
            permanently_disabled: true,
            display_name: '已刪除人員',
            physically_deleted: true,
            ignored: '不應傳給呼叫端',
          })
        : Response.json(impact),
    )
    vi.stubGlobal('fetch', fetchMock)
    const onDeleted = vi.fn()
    renderActions({
      user: { ...activeUser, is_active: false },
      onDeleted,
    })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    const submit = screen.getByRole('button', { name: '永久刪除人員' })
    expect(submit).toHaveAttribute('type', 'submit')
    fireEvent.click(submit)
    await waitFor(() =>
      expect(onDeleted).toHaveBeenCalledWith({
        id: activeUser.id,
        deleted: true,
        permanently_disabled: true,
        display_name: '已刪除人員',
        physically_deleted: true,
      }),
    )
    const [url, init] = fetchMock.mock.calls.find(
      ([, options]) => options?.method === 'DELETE',
    )!
    expect(String(url)).toContain('/users/person-1')
    expect(init?.method).toBe('DELETE')
    expect(JSON.parse(String(init?.body))).toEqual({
      confirmation_name: 'lin.mu',
    })
  })

  it('取消保留帳號資料且不送 DELETE；伺服器拒絕原因留在危險區', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) =>
      init?.method === 'DELETE'
        ? Response.json(
            {
              error: {
                code: 'user.last_admin',
                details: { reason: 'last_active_admin' },
              },
            },
            { status: 409 },
          )
        : Response.json(impact),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = renderActions({
      user: { ...activeUser, is_active: false },
    })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    const confirmation = screen.getByLabelText(/輸入帳號名稱/)
    fireEvent.change(confirmation, { target: { value: activeUser.username } })
    fireEvent.click(screen.getByRole('button', { name: '取消刪除' }))
    expect(screen.queryByDisplayValue(activeUser.username)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    rerender(
      <PersonLifecycleActions
        busy={false}
        canManagePeople
        isAdmin
        onDeleted={vi.fn()}
        onRequestAction={vi.fn()}
        user={{ ...activeUser, is_active: false }}
        viewerId="admin-1"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    fireEvent.click(screen.getByRole('button', { name: '永久刪除人員' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '不能刪除最後一位啟用中的系統管理員。',
    )
  })

  it('伺服器拒絕刪除唯一專案經理時顯示可理解的原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_input, init) =>
        init?.method === 'DELETE'
          ? Response.json(
              {
                error: {
                  code: 'user.delete_blocked',
                  details: { reason: 'sole_project_manager' },
                },
              },
              { status: 409 },
            )
          : Response.json(impact),
      ),
    )
    renderActions({ user: { ...activeUser, is_active: false } })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    fireEvent.click(screen.getByRole('button', { name: '永久刪除人員' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '此人員是至少一個專案的唯一專案經理，請先移交專案經理。',
    )
  })

  it.each([
    ['cannot_delete_self', '不能刪除自己的帳號。'],
    ['already_deleted', '此人員已刪除，請重新載入清單。'],
    ['built_in_account', '系統內建帳號不能刪除。'],
    ['last_active_admin', '不能刪除最後一位啟用中的系統管理員。'],
    [
      'sole_project_manager',
      '此人員是至少一個專案的唯一專案經理，請先移交專案經理。',
    ],
  ])('將已註冊的 DELETE reason %s 映射成具體提示', async (reason, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_input, init) =>
        init?.method === 'DELETE'
          ? Response.json(
              {
                error: {
                  code: 'user.delete_blocked',
                  details: { reason },
                },
              },
              { status: 409 },
            )
          : Response.json({ ...impact, sole_project_manager: false }),
      ),
    )
    renderActions({ user: { ...activeUser, is_active: false } })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    fireEvent.click(screen.getByRole('button', { name: '永久刪除人員' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('依真實422欄位錯誤將帳號名稱問題標在確認欄', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_input, init) =>
        init?.method === 'DELETE'
          ? Response.json(
              {
                error: {
                  code: 'user.delete_blocked',
                  fields: [
                    { path: '/confirmation_name', code: 'field.invalid' },
                  ],
                },
              },
              { status: 422 },
            )
          : Response.json({ ...impact, sole_project_manager: false }),
      ),
    )
    renderActions({ user: { ...activeUser, is_active: false } })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    const input = screen.getByLabelText(/輸入帳號名稱/)
    fireEvent.change(input, { target: { value: activeUser.username } })
    fireEvent.click(screen.getByRole('button', { name: '永久刪除人員' }))
    const fieldError = await screen.findByText(
      '帳號名稱不符，請輸入完整帳號名稱（username）。',
    )
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute(
      'aria-describedby',
      fieldError.getAttribute('id'),
    )
    // UDS-R07：送出失敗後焦點回到有錯的確認欄。
    await waitFor(() => expect(input).toHaveFocus())
  })

  it('user.delete_blocked 沒有可見PM影響時不虛構拒絕原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_input, init) =>
        init?.method === 'DELETE'
          ? Response.json(
              { error: { code: 'user.delete_blocked' } },
              { status: 409 },
            )
          : Response.json({ ...impact, sole_project_manager: false }),
      ),
    )
    renderActions({ user: { ...activeUser, is_active: false } })
    fireEvent.click(screen.getByRole('button', { name: '刪除人員…' }))
    await screen.findByLabelText('刪除影響摘要')
    fireEvent.change(screen.getByLabelText(/輸入帳號名稱/), {
      target: { value: activeUser.username },
    })
    fireEvent.click(screen.getByRole('button', { name: '永久刪除人員' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '刪除條件已變動，請重新載入帳號資料與刪除影響摘要。',
    )
    expect(screen.queryByText(/專案仍需要/)).toBeNull()
  })
})
