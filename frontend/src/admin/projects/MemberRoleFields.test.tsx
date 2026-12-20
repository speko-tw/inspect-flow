import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import MemberRoleFields from './MemberRoleFields'

describe('固定角色說明（#1081）', () => {
  it.each([
    ['viewer', '業主代表', '只能查看'],
    ['inspector', '現場人員', '可執行查核'],
    ['engineer', '內業人員', '可執行查核'],
    ['manager', '專案經理', '可執行查核'],
  ])('%s 保留能力描述並說明適合誰', (key, audience, capability) => {
    render(
      <MemberRoleFields
        roles={[
          {
            id: key,
            role_key: key,
            name: key,
            description: '伺服器能力說明',
          },
        ]}
        selected=""
        onChange={vi.fn()}
      />,
    )
    const group = within(screen.getByRole('group'))
    const description = group.getByText(/伺服器能力說明/)
    expect(description).toHaveTextContent(audience)
    expect(group.getByText(capability)).toHaveClass('badge', 'badge-info')
  })

  it.each(['unknown', 'constructor', 'toString', '__proto__', null])(
    '%s 不顯示能力標籤或原型屬性',
    (key) => {
      render(
        <MemberRoleFields
          roles={[
            {
              id: 'legacy',
              role_key: key as string,
              name: '舊角色',
              description: '保留伺服器說明',
            },
          ]}
          selected=""
          onChange={vi.fn()}
        />,
      )
      expect(screen.getByText('保留伺服器說明')).toBeVisible()
      expect(screen.queryByText('只能查看')).toBeNull()
      expect(screen.queryByText('可執行查核')).toBeNull()
    },
  )
})
