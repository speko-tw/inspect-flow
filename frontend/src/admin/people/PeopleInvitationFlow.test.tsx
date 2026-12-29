// 邀請取代一次性密碼（#1212、AUT-R46、AUT-R62、ADM-R15、ADM-AC89）：
// 郵件啟用時新增人員不顯示密碼也不擋離頁；詳情可重寄、撤銷、改用
// 臨時密碼，狀態與清單標籤跟著更新。

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { useLocation, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrentUserProvider } from '../../auth/useCurrentUser'
import { currentUserFixture } from '../../testing/contractFixtures'
import { DataMemoryRouter } from '../../testing/DataMemoryRouter'
import PeoplePage, { AccountCreationProvider } from './PeoplePage'

const basePerson = {
  id: 'new-person',
  username: 'new.person',
  email: 'new.person@example.test',
  name_zh: '新進人員',
  name_en: null,
  company_id: null,
  company_name: null,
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
  deleted_at: null,
  management_rights: { people: false, all_projects: false, templates: false },
}

type Call = { path: string; method: string }

function stubBackend(initial: Record<string, unknown>) {
  let person: Record<string, unknown> = { ...basePerson, ...initial }
  const calls: Call[] = []
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://testserver')
      const method = init?.method ?? 'GET'
      calls.push({ path: url.pathname, method })
      const path = url.pathname
      if (path === '/api/v1/companies')
        return Response.json({ items: [], next_cursor: null })
      if (path === '/api/v1/users' && method === 'POST')
        return Response.json(
          { ...person, temporary_password: null },
          { status: 201 },
        )
      if (path === '/api/v1/users')
        return Response.json({
          items: [person],
          next_cursor: null,
          counts: { all: 1, active: 1, inactive: 0, deleted: 0 },
        })
      if (path === '/api/v1/users/new-person' && method === 'GET')
        return Response.json(person)
      if (path === '/api/v1/users/new-person/invitations') {
        if (method === 'POST') {
          person = {
            ...person,
            invitation: {
              state: 'sent',
              last_sent_at: '2026-12-22T01:00:00Z',
              expires_at: '2026-12-29T01:00:00Z',
            },
          }
          return Response.json(person, { status: 202 })
        }
        person = { ...person, invitation: { state: 'revoked' } }
        return new Response(null, { status: 204 })
      }
      if (path === '/api/v1/users/new-person/invitation-fallback') {
        person = {
          ...person,
          account_activation: 'ready',
          invitation: null,
        }
        return Response.json({
          user_id: 'new-person',
          username: 'new.person',
          temporary_password: '12345678901234567890',
          must_change_password: true,
        })
      }
      if (path === '/api/v1/users/new-person/management-rights')
        return Response.json({
          user_id: 'new-person',
          management_rights: basePerson.management_rights,
        })
      if (path === '/api/v1/users/new-person/participating-projects')
        return Response.json({ items: [] })
      if (
        path === '/api/v1/users/external-without-project' ||
        path === '/api/v1/projects/unmanaged'
      )
        return Response.json({ items: [], next_cursor: null })
      return Response.json(
        { error: { code: 'resource.not_found' } },
        { status: 404 },
      )
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

function Output() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output data-testid="location">{location.pathname}</output>
      <button onClick={() => navigate('/companies')} type="button">
        前往公司管理
      </button>
    </>
  )
}

function renderPeople(
  path: string,
  onTemporaryPassword: () => void = vi.fn(),
  viewer: Parameters<typeof currentUserFixture>[0] = { is_admin: true },
) {
  render(
    <DataMemoryRouter initialEntries={[path]}>
      <CurrentUserProvider
        value={{
          user: currentUserFixture(viewer),
          clear: vi.fn(),
        }}
      >
        <AccountCreationProvider>
          <PeoplePage onTemporaryPassword={onTemporaryPassword} />
          <Output />
        </AccountCreationProvider>
      </CurrentUserProvider>
    </DataMemoryRouter>,
  )
}

const pendingQueued = {
  account_activation: 'pending_invitation',
  invitation: { state: 'queued' },
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('新增人員走邀請', () => {
  it('不顯示密碼、不出現離頁提醒，並說明邀請信已排入寄送', async () => {
    stubBackend(pendingQueued)
    renderPeople('/accounts/new')
    fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
      target: { value: '新進人員' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
      target: { value: 'new.person' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
      target: { value: 'new.person@example.test' },
    })
    const create = screen.getByRole('button', { name: '新增人員' })
    await waitFor(() => expect(create).toBeEnabled())
    fireEvent.click(create)

    expect(
      await screen.findByRole('heading', { name: '已新增人員：新進人員' }),
    ).toBeVisible()
    expect(screen.getByText(/已排入寄送邀請信給新進人員/)).toBeVisible()
    expect(screen.getByText(/你看不到密碼或連結/)).toBeVisible()
    expect(screen.queryByLabelText('臨時密碼')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '前往公司管理' }))
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/companies'),
    )
    expect(
      screen.queryByRole('heading', { name: '臨時密碼抄下了嗎？' }),
    ).toBeNull()
  })

  it('停用狀態優先於尚未接受邀請，詳情不並列兩個狀態', async () => {
    stubBackend({
      ...pendingQueued,
      is_active: false,
    })
    renderPeople('/accounts/new-person')
    const profile = await screen.findByRole('region', { name: '基本資料' })
    expect(within(profile).getByText('已停用')).toBeVisible()
    expect(within(profile).queryByText('待接受邀請')).toBeNull()
  })
})

describe('人員詳情的邀請操作', () => {
  it('待接受：清單與詳情都標示待接受邀請，顯示排隊狀態', async () => {
    stubBackend(pendingQueued)
    renderPeople('/accounts')
    expect(await screen.findAllByText('待接受邀請')).not.toHaveLength(0)

    fireEvent.click(await screen.findByRole('link', { name: '新進人員' }))
    expect(await screen.findByRole('heading', { name: '邀請' })).toBeVisible()
    expect(screen.getByText(/已排入寄送/)).toBeVisible()
  })

  it('重寄：呼叫邀請端點並更新為已寄出', async () => {
    const calls = stubBackend(pendingQueued)
    renderPeople('/accounts/new-person')
    fireEvent.click(await screen.findByRole('button', { name: '重寄邀請' }))
    expect(await screen.findByText(/連結有效到/)).toBeVisible()
    expect(
      calls.some(
        (c) =>
          c.path === '/api/v1/users/new-person/invitations' &&
          c.method === 'POST',
      ),
    ).toBe(true)
  })

  it('撤銷：確認後送出，狀態變已撤銷且不能再撤銷', async () => {
    const calls = stubBackend({
      ...pendingQueued,
      invitation: { state: 'sent', expires_at: '2026-12-29T01:00:00Z' },
    })
    renderPeople('/accounts/new-person')
    fireEvent.click(await screen.findByRole('button', { name: '撤銷邀請' }))
    fireEvent.click(screen.getAllByRole('button', { name: '撤銷邀請' })[1])
    expect(await screen.findByText(/邀請已撤銷/)).toBeVisible()
    expect(screen.getByRole('button', { name: '撤銷邀請' })).toBeDisabled()
    expect(
      calls.some(
        (c) =>
          c.path === '/api/v1/users/new-person/invitations' &&
          c.method === 'DELETE',
      ),
    ).toBe(true)
  })

  it('改用臨時密碼：確認後取得密碼並交給一次性結果畫面，邀請區消失', async () => {
    stubBackend({ ...pendingQueued, invitation: { state: 'dry_run' } })
    const shown = vi.fn()
    renderPeople('/accounts/new-person', shown)
    fireEvent.click(
      await screen.findByRole('button', { name: '改用臨時密碼' }),
    )
    fireEvent.click(screen.getAllByRole('button', { name: '改用臨時密碼' })[1])
    await waitFor(() =>
      expect(shown).toHaveBeenCalledWith(
        'new.person',
        '12345678901234567890',
        'invitation',
        '新進人員',
      ),
    )
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '邀請' })).toBeNull(),
    )
  })

  it('操作失敗：就地顯示錯誤並可重試', async () => {
    stubBackend(pendingQueued)
    const base = vi.mocked(globalThis.fetch)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://testserver')
        if (
          url.pathname === '/api/v1/users/new-person/invitations' &&
          init?.method === 'POST'
        )
          return Response.json(
            { error: { code: 'mail.rate_limited', message: 'x' } },
            { status: 429 },
          )
        return base(input, init)
      }),
    )
    renderPeople('/accounts/new-person')
    fireEvent.click(await screen.findByRole('button', { name: '重寄邀請' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('寄信次數過多')
    expect(screen.getByRole('button', { name: '重寄邀請' })).toBeEnabled()
  })
})

it('建帳限流仍保留新增結果，明確提示稍後重寄', async () => {
  stubBackend({
    ...pendingQueued,
    invitation: { state: 'failed', failure_category: 'rate_limited' },
  })
  renderPeople('/accounts/new')
  fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
    target: { value: '新進人員' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '帳號名稱' }), {
    target: { value: 'new.person' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: '電子郵件' }), {
    target: { value: 'new.person@example.test' },
  })
  const create = screen.getByRole('button', { name: '新增人員' })
  await waitFor(() => expect(create).toBeEnabled())
  fireEvent.click(create)
  expect(
    await screen.findByRole('heading', { name: '已新增人員：新進人員' }),
  ).toBeVisible()
  expect(screen.getByText(/人員已建立.*請稍後再試/)).toBeVisible()
  expect(screen.queryByText(/已排入寄送邀請信給/)).toBeNull()
})

describe('待接受且已持有管理權的帳號', () => {
  const peopleManager = {
    is_admin: false,
    management_rights: { people: true, all_projects: false, templates: false },
  }
  const withRight = {
    ...pendingQueued,
    management_rights: { people: false, all_projects: false, templates: true },
  }

  it('人員管理者：不顯示改用臨時密碼，說明請找系統管理員', async () => {
    stubBackend(withRight)
    renderPeople('/accounts/new-person', vi.fn(), peopleManager)
    expect(
      await screen.findByRole('button', { name: '重寄邀請' }),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: '改用臨時密碼' })).toBeNull()
    expect(screen.getByText(/改用臨時密碼請找系統管理員/)).toBeVisible()
  })

  it('人員管理者：Email 不能改，說明請找系統管理員；其他欄位照舊', async () => {
    stubBackend(withRight)
    renderPeople('/accounts/new-person', vi.fn(), peopleManager)
    fireEvent.click(
      await screen.findByRole('button', { name: '修改基本資料' }),
    )
    expect(
      await screen.findByRole('textbox', { name: /Email/ }),
    ).toBeDisabled()
    expect(screen.getByText(/更正 Email 請找系統管理員/)).toBeVisible()
    expect(screen.getByRole('textbox', { name: /中文姓名/ })).toBeEnabled()
  })

  it('系統管理員：仍可改用臨時密碼', async () => {
    stubBackend(withRight)
    renderPeople('/accounts/new-person')
    expect(
      await screen.findByRole('button', { name: '改用臨時密碼' }),
    ).toBeVisible()
  })

  it('人員管理者：沒有管理權的待接受帳號維持現行規則', async () => {
    stubBackend(pendingQueued)
    renderPeople('/accounts/new-person', vi.fn(), peopleManager)
    expect(
      await screen.findByRole('button', { name: '改用臨時密碼' }),
    ).toBeVisible()
  })
})
