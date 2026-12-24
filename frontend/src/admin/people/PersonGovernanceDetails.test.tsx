import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PersonGovernanceDetails } from './PersonGovernanceDetails'
import { ManagementApiError, type UserDetail } from '../api'

const api = vi.hoisted(() => ({
  getUserManagementRights: vi.fn(),
  getUserParticipatingProjects: vi.fn(),
  managementErrorMessage: vi.fn(
    (error: { message?: string }) => error.message ?? '載入失敗。',
  ),
  setUserManagementRights: vi.fn(),
}))
const viewer = vi.hoisted(() => ({
  isAdmin: true,
  canManagePeople: false,
  id: 'admin-1',
}))

vi.mock('../api', () => ({
  ManagementApiError: class ManagementApiError extends Error {
    status: number
    constructor(status: number) {
      super('permission.denied')
      this.status = status
    }
  },
  getUserManagementRights: api.getUserManagementRights,
  getUserParticipatingProjects: api.getUserParticipatingProjects,
  managementErrorMessage: api.managementErrorMessage,
  setUserManagementRights: api.setUserManagementRights,
}))

vi.mock('../../auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    user: {
      id: viewer.id,
      is_admin: viewer.isAdmin,
      management_rights: {
        people: viewer.canManagePeople,
        all_projects: false,
        templates: false,
      },
    },
  }),
}))

const person: UserDetail = {
  id: 'person-1',
  username: 'lin.muqing',
  email: 'lin@example.test',
  name_zh: '林沐青',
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
  management_rights: {
    people: true,
    all_projects: false,
    templates: false,
  },
}

describe('PersonGovernanceDetails', () => {
  beforeEach(() => {
    viewer.isAdmin = true
    viewer.canManagePeople = false
    viewer.id = 'admin-1'
    api.getUserParticipatingProjects.mockReset().mockResolvedValue([
      {
        id: 'project-1',
        project_code: 'P-001',
        name: '模具檢查',
        roles: [{ id: 'role-1', name: '專案經理' }],
      },
    ])
    api.getUserManagementRights.mockReset().mockResolvedValue({
      user_id: person.id,
      management_rights: person.management_rights,
    })
    api.setUserManagementRights.mockReset().mockResolvedValue({
      user_id: person.id,
      management_rights: {
        people: false,
        all_projects: true,
        templates: false,
      },
    })
  })

  it('shows Admin rights and participating project roles, then saves flat rights', async () => {
    const onDirtyChange = vi.fn()
    render(
      <PersonGovernanceDetails user={person} onDirtyChange={onDirtyChange} />,
    )

    expect(
      await screen.findByText('P-001／模具檢查：專案經理'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('checkbox', { name: /人員與公司管理/ }),
    ).toBeChecked()
    // intents 07：人員管理者可重新啟用一般人員（啟用前看數量摘要）；
    // 具管理權者才限系統管理員，說明文字要和這個範圍一致。
    expect(
      screen.getByText(/新增、修改、停用、重新啟用、刪除一般人員；/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/不能查看系統管理員、重設臨時密碼/),
    ).toBeInTheDocument()

    expect(screen.queryByText(/匯入 Excel 範本|管理報告樣板/)).toBeNull()

    // 固定角色模型（#1071 P3）起三種管理權都立即生效，不得再寫「下一版起生效」。
    expect(screen.queryByText(/下一版起生效/)).toBeNull()
    expect(
      screen.getByText(/新增、結案、封存、恢復、移出專案；/),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: /跨專案管理/ }))
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true))
    fireEvent.click(await screen.findByRole('button', { name: '儲存管理權' }))

    await waitFor(() => {
      expect(api.setUserManagementRights).toHaveBeenCalledWith('person-1', {
        people: true,
        all_projects: true,
        templates: false,
      })
    })
    expect(api.getUserManagementRights).toHaveBeenCalledWith('person-1')
    expect(await screen.findByRole('status')).toHaveTextContent(
      '管理權已儲存。',
    )
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
  })

  it('shows a people manager read-only rights without private API calls', async () => {
    viewer.isAdmin = false
    viewer.canManagePeople = true
    render(<PersonGovernanceDetails user={person} />)

    expect(await screen.findByText('人員管理')).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: '參與專案與角色' }),
    ).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: '儲存管理權' })).toBeNull()
    expect(api.getUserParticipatingProjects).not.toHaveBeenCalled()
    expect(api.getUserManagementRights).not.toHaveBeenCalled()
    expect(api.setUserManagementRights).not.toHaveBeenCalled()
  })

  it('does not show other people rights to a normal user', () => {
    viewer.isAdmin = false
    viewer.canManagePeople = false
    render(<PersonGovernanceDetails user={person} />)

    expect(
      screen.getByText('只有系統管理員可以授予或收回管理權。'),
    ).toBeVisible()
    expect(screen.queryByText('人員管理')).toBeNull()
    expect(api.getUserManagementRights).not.toHaveBeenCalled()
  })

  it('does not allow an Admin to grant their own management rights', () => {
    viewer.id = person.id
    render(<PersonGovernanceDetails user={person} />)

    expect(
      screen.getByText('你不能授予或收回自己的管理權。'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: '儲存管理權' })).toBeNull()
  })

  it('reports a rejected grant update without exposing another control', async () => {
    const onDirtyChange = vi.fn()
    api.setUserManagementRights.mockRejectedValueOnce(
      new ManagementApiError(403),
    )
    render(
      <PersonGovernanceDetails user={person} onDirtyChange={onDirtyChange} />,
    )
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /跨專案管理/ }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '儲存管理權' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '只有系統管理員可以授予或收回管理權。',
    )
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('管理權載入失敗後可重試', async () => {
    api.getUserManagementRights.mockRejectedValueOnce(
      new Error('暫時無法載入管理權'),
    )
    render(<PersonGovernanceDetails user={person} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '暫時無法載入管理權',
    )
    fireEvent.click(screen.getByRole('button', { name: '重新載入管理權' }))
    expect(
      await screen.findByRole('checkbox', { name: /人員與公司管理/ }),
    ).toBeChecked()
    expect(api.getUserManagementRights).toHaveBeenCalledTimes(2)
  })
})
