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
    ['viewer', '查看專案進度與目前有效資料，適合業主代表。'],
    ['inspector', '查看資料並執行查核、拍照與填寫結果，適合現場人員。'],
    [
      'engineer',
      '查看資料、執行查核，並開查驗單、派出、產生報告，適合內業人員。',
    ],
    [
      'manager',
      '包含工程師的所有能力，並管理成員、核發報告、結案，適合專案經理。',
    ],
  ])('%s 顯示精簡角色說明', (key, description) => {
    render(
      <MemberRoleFields
        roles={[
          {
            id: key,
            role_key: key,
            name: key,
            description: 'DEMO API 說明不在選項重複呈現。',
          },
        ]}
        selected=""
        onChange={vi.fn()}
      />,
    )
    const group = within(screen.getByRole('group'))
    expect(group.getByText(description)).toBeVisible()
    expect(group.queryByText('只能查看')).toBeNull()
    expect(group.queryByText('可執行查核')).toBeNull()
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

it('SHT-R91：現行後端角色描述直接顯示', () => {
  render(
    <MemberRoleFields
      roles={[
        {
          id: 'engineer',
          role_key: 'engineer',
          name: 'DEMO',
          description: projectMemberRoleDescription(
            '包含查核人員的能力；可編修檢查表與位置、開查驗單並派出、內業編修、修改專案資料、套用範本與產生報告。',
          ),
        },
      ]}
      selected="engineer"
      onChange={vi.fn()}
    />,
  )
  expect(
    screen.getByText(
      '查看資料、執行查核，並開查驗單、派出、產生報告，適合內業人員。',
    ),
  ).toBeVisible()
  expect(screen.queryByText(/查核計畫|項次/)).toBeNull()
})
