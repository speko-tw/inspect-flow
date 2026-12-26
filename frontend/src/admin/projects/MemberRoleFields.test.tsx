import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  projectMemberRoleLabel,
  projectMemberRoleDescription,
} from './ProjectDetailPageHelpers'
import { ROLE_LABELS } from '../../terms'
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

it.each(Object.entries(ROLE_LABELS))(
  'SHT-R90：%s 的選項使用共用角色名稱，保留原本的選取值',
  (key, name) => {
    const onChange = vi.fn()
    render(
      <MemberRoleFields
        roles={[
          {
            id: 'DEMO-role',
            role_key: key,
            name: projectMemberRoleLabel(key, '舊顯示名稱'),
            description: 'DEMO 能力說明',
          },
        ]}
        selected="DEMO-role"
        onChange={onChange}
      />,
    )
    expect(screen.getByRole('radio', { name })).toBeChecked()
    expect(screen.getByRole('radio', { name })).toHaveAttribute(
      'value',
      'DEMO-role',
    )
    expect(screen.queryByText('舊顯示名稱')).toBeNull()
  },
)

it('SHT-R91：舊目錄說明換成檢查表與查驗單，保留能力', () => {
  render(
    <MemberRoleFields
      roles={[
        {
          id: 'engineer',
          role_key: 'engineer',
          name: 'DEMO',
          description: projectMemberRoleDescription(
            '包含查核人員的能力；可規劃查核項目與分區、新增計畫與任務並派出、內業編修。',
          ),
        },
      ]}
      selected="engineer"
      onChange={vi.fn()}
    />,
  )
  expect(
    screen.getByText(
      /包含查核人員的能力；可編修檢查表與位置、開查驗單並派出、內業編修。/,
    ),
  ).toBeVisible()
  expect(screen.queryByText(/新增計畫與任務/)).toBeNull()
})
