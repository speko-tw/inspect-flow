import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { UserManagementBadges } from './UserManagementBadges'

describe('UserManagementBadges', () => {
  it('只顯示系統管理員標籤', () => {
    render(<UserManagementBadges isAdmin rights={undefined} />)

    expect(screen.getByText('系統管理員')).toBeVisible()
    expect(screen.queryByText('管理權摘要暫時無法取得')).toBeNull()
  })

  it('單項管理權使用一個可讀標籤', () => {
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

  it('多項權限只用一個徽章並保留所有權限文字', () => {
    render(
      <UserManagementBadges
        isAdmin={false}
        rights={{ people: true, all_projects: true, templates: true }}
      />,
    )

    expect(screen.getByText('管理權')).toBeVisible()
    expect(screen.getByText('人員管理、跨專案管理、範本管理')).toBeVisible()
    expect(
      document.querySelectorAll('.user-management-badges .badge'),
    ).toHaveLength(1)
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
