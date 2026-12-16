import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { UserManagementBadges } from './UserManagementBadges'

describe('UserManagementBadges', () => {
  it('只顯示系統管理員標籤', () => {
    render(<UserManagementBadges isAdmin rights={undefined} />)

    expect(screen.getByText('系統管理員')).toBeVisible()
    expect(screen.queryByText('管理權摘要暫時無法取得')).toBeNull()
  })

  it('分別顯示三種後端管理權標籤', () => {
    render(
      <UserManagementBadges
        isAdmin={false}
        rights={{ people: true, all_projects: false, templates: false }}
      />,
    )

    expect(screen.getByText('人員管理')).toBeVisible()
    expect(screen.queryByText('跨專案管理')).toBeNull()
    expect(screen.queryByText('範本管理')).toBeNull()
  })

  it('可同時顯示多項 true 權限', () => {
    render(
      <UserManagementBadges
        isAdmin={false}
        rights={{ people: true, all_projects: true, templates: true }}
      />,
    )

    expect(screen.getByText('人員管理')).toBeVisible()
    expect(screen.getByText('跨專案管理')).toBeVisible()
    expect(screen.getByText('範本管理')).toBeVisible()
  })

  it('全部 false 時顯示破折號', () => {
    render(
      <UserManagementBadges
        isAdmin={false}
        rights={{ people: false, all_projects: false, templates: false }}
      />,
    )

    expect(screen.getByText('—')).toBeVisible()
  })

  it('缺少摘要時明確顯示無法取得', () => {
    render(<UserManagementBadges isAdmin={false} />)

    expect(screen.getByText('管理權摘要暫時無法取得')).toBeVisible()
    expect(screen.queryByText('—')).toBeNull()
  })

  it('唯讀標籤不提供互動控制', () => {
    render(
      <UserManagementBadges
        isAdmin={false}
        rights={{ people: true, all_projects: false, templates: true }}
      />,
    )

    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
