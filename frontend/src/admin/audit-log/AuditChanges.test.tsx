import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AuditChanges } from './AuditSnapshot'

const lookup = {
  userName: (id: string) => (id === 'known-user' ? '林承安' : null),
  projectName: (id: string) => (id === 'known-project' ? '辦公大樓' : null),
}

it('只列真的變更欄位，檢查項目以數量呈現', () => {
  render(
    <AuditChanges
      lookup={lookup}
      before={{
        title: '坡度',
        sequence: 1,
        inspection_points: { items: [{}, {}] },
      }}
      after={{
        title: '排水坡度',
        sequence: 1,
        inspection_points: { items: [{}, {}, {}] },
      }}
    />,
  )
  const area = screen.getByRole('region', { name: '改了什麼' })
  const row = within(area).getByRole('row', { name: /名稱/ })
  expect(
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['坡度', '排水坡度'])
  const points = within(area).getByRole('row', { name: /檢查項目/ })
  expect(points).toHaveTextContent('2 項')
  expect(points).toHaveTextContent('3 項')
  expect(within(area).queryByRole('row', { name: /順序/ })).toBeNull()
})

it('工項文字更新與清空都以承接工項顯示前後值', () => {
  render(
    <AuditChanges
      lookup={lookup}
      before={{ work_scope: '空調、消防' }}
      after={{ work_scope: null }}
    />,
  )
  const row = screen.getByRole('row', { name: /承接工項/ })
  expect(
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['空調、消防', '未設定'])
})

it('已知帳號與專案換名稱，未知識別碼整欄隱藏', () => {
  const unknown = '00000000-0000-0000-0000-000000000735'
  render(
    <AuditChanges
      lookup={lookup}
      before={{ user_id: 'known-user', project_id: 'known-project' }}
      after={{ user_id: unknown, project_id: unknown, company_id: unknown }}
    />,
  )
  const table = screen.getByRole('table')
  expect(table).toHaveTextContent('林承安')
  expect(table).toHaveTextContent('辦公大樓')
  expect(table.textContent).not.toContain(unknown)
  expect(within(table).queryByRole('row', { name: /公司/ })).toBeNull()
})

it.each([
  [null, { title: '新增範本', sequence: 2 }, '新增內容'],
  [{ title: '刪除範本', sequence: 3 }, null, '刪除前內容'],
])('新增或刪除使用內容摘要，而非空白對照表 %s', (before, after, title) => {
  render(<AuditChanges lookup={lookup} before={before} after={after} />)
  expect(screen.getByRole('heading', { name: String(title) })).toBeVisible()
  expect(screen.queryByRole('table')).toBeNull()
})

it('物件鍵順序不算變更，未知欄位與 UUID 不出現在白話區', () => {
  const id = '00000000-0000-0000-0000-000000000735'
  render(
    <AuditChanges
      lookup={lookup}
      before={{ title: '相同', unknown: { a: 1, b: 2 } }}
      after={{ unknown: { b: 2, a: 1 }, title: '相同', system_id: id }}
    />,
  )
  const area = screen.getByRole('region', { name: '改了什麼' })
  expect(area).toHaveTextContent('這次沒有可顯示的欄位變更')
  expect(area.textContent).not.toContain(id)
})

it('舊制角色識別只顯示歷史說明，不露 UUID', () => {
  render(
    <AuditChanges
      lookup={{
        ...lookup,
        roleName: (id) => (id === 'field' ? '現場工程師' : null),
      }}
      before={{ role_ids: ['field'] }}
      after={{ role_ids: ['field', 'deleted'] }}
    />,
  )
  expect(screen.getByRole('row', { name: /專案角色/ })).toHaveTextContent(
    '現場工程師、舊制角色',
  )
})

it('重設臨時密碼只說明事件，不顯示敏感內容', () => {
  render(
    <AuditChanges
      lookup={lookup}
      eventType="user.password_set"
      before={null}
      after={{}}
    />,
  )
  expect(screen.getByText('已重設臨時密碼（不記錄密碼內容）')).toBeVisible()
  expect(screen.queryByText('這次沒有可顯示的欄位變更。')).toBeNull()
})

it('外部協作資格快照以人員用語標示固定欄位', () => {
  render(
    <AuditChanges
      lookup={lookup}
      before={{ is_external_allowed: false }}
      after={{ is_external_allowed: true }}
    />,
  )

  const row = screen.getByRole('row', { name: /外部協作人員可用/ })
  expect(row).toHaveTextContent('否')
  expect(row).toHaveTextContent('是')
  expect(screen.queryByText('外部協作帳號可用')).toBeNull()
})

it('本人更改非臨時密碼時使用符合事件語意的說明', () => {
  render(
    <AuditChanges
      lookup={lookup}
      eventType="user.password_set"
      before={{ is_temporary: true }}
      after={{ is_temporary: false }}
    />,
  )
  expect(screen.getByText('已變更密碼（不記錄密碼內容）')).toBeVisible()
})

it.each([
  ['2026-11-28', '2026-11-29', '2026-11-28', '2026-11-29'],
  ['2026-11-28', null, '2026-11-28', '未設定'],
  [null, '2026-11-29', '未設定', '2026-11-29'],
])(
  'ALG-AC32：改期事件以前後日期白話呈現 %s → %s',
  (before, after, oldValue, newValue) => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="inspection_plan.completion_date_changed"
        before={{ planned_completion_date: before }}
        after={{ planned_completion_date: after }}
      />,
    )
    const row = screen.getByRole('row', { name: /預定查完日/ })
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([oldValue, newValue])
    expect(row).not.toHaveTextContent('planned_completion_date')
  },
)

it('指定經理：指定者顯示姓名、原本的角色換白話，查不到的人整欄隱藏', () => {
  const { rerender } = render(
    <AuditChanges
      lookup={lookup}
      before={null}
      after={{
        user_id: 'known-user',
        assigned_by: 'known-user',
        was_member: true,
        previous_role: 'viewer',
      }}
    />,
  )
  const area = screen.getByRole('region', { name: '改了什麼' })
  expect(within(area).getByText('指定者').nextSibling).toHaveTextContent(
    '林承安',
  )
  expect(within(area).getByText('原本的角色').nextSibling).toHaveTextContent(
    '專案查閱人員',
  )
  rerender(
    <AuditChanges
      lookup={lookup}
      before={null}
      after={{ assigned_by: '00000000-0000-0000-0000-000000000735' }}
    />,
  )
  expect(screen.queryByText('指定者')).toBeNull()
})

it('Admin 降級、移出或移交經理的原因是自由文字，原樣顯示；拒絕代碼仍轉白話', () => {
  for (const eventType of [
    'project_member.roles_changed',
    'project_member.removed',
    'project.manager_transferred',
  ]) {
    const { unmount } = render(
      <AuditChanges
        eventType={eventType}
        lookup={lookup}
        before={{ role: 'manager' }}
        after={{ role: 'engineer', reason: '專案改由工程師負責' }}
      />,
    )
    expect(screen.getByRole('row', { name: /原因/ })).toHaveTextContent(
      '專案改由工程師負責',
    )
    unmount()
  }
  render(
    <AuditChanges
      eventType="project_member.roles_changed"
      lookup={lookup}
      before={{}}
      after={{ reason: 'manager_protected' }}
    />,
  )
  expect(
    screen.getAllByText('專案經理不能降級或移出', { exact: false }).length,
  ).toBeGreaterThan(0)
})

it('其他事件的 reason 是內部代碼，不認得就隱藏，不放行自由文字', () => {
  render(
    <AuditChanges
      eventType="evidence.office_version_edited"
      lookup={lookup}
      before={{ reason: null }}
      after={{ reason: 'label_rule_change' }}
    />,
  )
  expect(screen.queryByText('label_rule_change')).toBeNull()
})

it('沒帶事件類型時，不認得的 reason 一律隱藏', () => {
  render(
    <AuditChanges
      lookup={lookup}
      before={{}}
      after={{ reason: '專案改由工程師負責' }}
    />,
  )
  expect(screen.queryByText('專案改由工程師負責')).toBeNull()
})

it('更正事件的巢狀 values 逐欄比對，欄名用白話且不露出內部欄位', () => {
  const before = {
    project_id: 'p',
    target_type: 'RESULT',
    target_id: 't',
    reason: '補充說明',
    values: {
      comment: 'DEMO 嚴重缺失',
      na_reason: null,
      'measurement:00000000-0000-0000-0000-000000000735': 12,
      sha256: 'abc',
    },
  }
  const after = {
    ...before,
    values: {
      comment: 'DEMO 完成後更正',
      na_reason: null,
      'measurement:00000000-0000-0000-0000-000000000735': 15,
      sha256: 'def',
    },
  }
  render(
    <AuditChanges
      eventType="inspection_task.corrected"
      lookup={lookup}
      before={before}
      after={after}
    />,
  )
  const table = screen.getByRole('table')
  const comment = within(table).getByRole('row', { name: /註記/ })
  expect(comment).toHaveTextContent('DEMO 嚴重缺失')
  expect(comment).toHaveTextContent('DEMO 完成後更正')
  const measured = within(table).getByRole('row', { name: /實測值/ })
  expect(measured).toHaveTextContent('12')
  expect(measured).toHaveTextContent('15')
  // 沒變的欄位與技術欄位（雜湊、識別碼）不列。
  expect(within(table).queryByRole('row', { name: /不適用原因/ })).toBeNull()
  expect(table.textContent).not.toMatch(/sha256|values\.|target_id/)
  expect(table.textContent).not.toContain('00000000-0000')
  expect(screen.queryByText('這次沒有可顯示的欄位變更。')).toBeNull()
})

it('更正照片說明顯示「照片說明」', () => {
  render(
    <AuditChanges
      eventType="inspection_task.corrected"
      lookup={lookup}
      before={{ values: { caption: '舊說明' } }}
      after={{ values: { caption: '新說明' } }}
    />,
  )
  expect(screen.getByRole('row', { name: /照片說明/ })).toHaveTextContent(
    '新說明',
  )
})

it('照片標示的 labels 不攤平：內層鍵名不會被誤標成別的欄位', () => {
  render(
    <AuditChanges
      eventType="evidence.layer_updated"
      lookup={lookup}
      before={{
        layer: 'FIELD',
        labels: { location: 'A 棟', department: '工務' },
      }}
      after={{
        layer: 'FIELD',
        labels: { location: 'B 棟', department: '工務' },
      }}
    />,
  )
  expect(screen.queryByText('辦公地點')).toBeNull()
  expect(screen.queryByText('部門')).toBeNull()
  expect(screen.getByText('這次沒有可顯示的欄位變更。')).toBeVisible()
})

it('更正多個實測欄位時依序編號，單一實測欄位維持「實測值」', () => {
  const two = (a: number, b: number) => ({
    values: {
      'measurement:00000000-0000-0000-0000-000000000001': a,
      'measurement:00000000-0000-0000-0000-000000000002': b,
    },
  })
  const { unmount } = render(
    <AuditChanges
      eventType="inspection_task.corrected"
      lookup={lookup}
      before={two(1, 2)}
      after={two(3, 4)}
    />,
  )
  expect(screen.getByRole('row', { name: /實測值 1/ })).toHaveTextContent('3')
  expect(screen.getByRole('row', { name: /實測值 2/ })).toHaveTextContent('4')
  unmount()
  render(
    <AuditChanges
      eventType="inspection_task.corrected"
      lookup={lookup}
      before={{ values: { 'measurement:x': 1 } }}
      after={{ values: { 'measurement:x': 2 } }}
    />,
  )
  expect(screen.getByRole('row', { name: /實測值/ })).not.toHaveTextContent(
    '實測值 1',
  )
})

it('只換照片檔（雜湊與大小）時顯示「已更換照片檔案」', () => {
  render(
    <AuditChanges
      eventType="inspection_task.corrected"
      lookup={lookup}
      before={{ values: { sha256: 'aaa', byte_size: 10 } }}
      after={{ values: { sha256: 'bbb', byte_size: 12 } }}
    />,
  )
  expect(screen.getByText('已更換照片檔案。')).toBeVisible()
  expect(screen.queryByText('aaa')).toBeNull()
})

it('重新啟用時降為工程師的專案以專案名稱列出，沒有降級就不列', () => {
  const { unmount } = render(
    <AuditChanges
      lookup={lookup}
      eventType="user.active_changed"
      before={{ is_active: false }}
      after={{
        is_active: true,
        restored_project_ids: ['known-project'],
        demoted_project_ids: ['known-project', 'unknown-project'],
      }}
    />,
  )
  const row = screen.getByRole('row', { name: /回去後改為工程師的專案/ })
  expect(row).toHaveTextContent('辦公大樓')
  expect(row).not.toHaveTextContent('known-project')
  unmount()

  render(
    <AuditChanges
      lookup={lookup}
      eventType="user.active_changed"
      before={{ is_active: false }}
      after={{ is_active: true, demoted_project_ids: [] }}
    />,
  )
  expect(
    screen.queryByRole('row', { name: /回去後改為工程師的專案/ }),
  ).toBeNull()
})

// #1196：每種事件的白話區至少要看得到改了哪些業務欄位。
describe('#1196 白話區補齊業務欄位', () => {
  const cells = (row: HTMLElement) =>
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent)

  it.each([
    ['IMPROVED', '已改善'],
    ['NOT_IMPROVED', '改善中'],
  ])('登記改善複查：結果 %s 顯示為「%s」，附說明與照片數', (outcome, text) => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="inspection_result.follow_up_registered"
        before={null}
        after={{
          project_id: 'known-project',
          task_id: '00000000-0000-0000-0000-000000000001',
          point_id: '00000000-0000-0000-0000-000000000002',
          outcome,
          note: '已重新灌漿',
          photo_count: 2,
        }}
      />,
    )
    const area = screen.getByRole('region', { name: '改了什麼' })
    expect(area).toHaveTextContent(`結果${text}`)
    expect(area).toHaveTextContent('說明已重新灌漿')
    expect(area).toHaveTextContent('照片數量2 張')
    expect(area).toHaveTextContent('專案辦公大樓')
    expect(area.textContent).not.toContain('00000000-0000')
    expect(area.textContent).not.toContain(outcome)
  })

  it('修改檢查表：需要重新查核由空變成是', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="project_inspection_item.updated"
        before={{ reinspection_required: null }}
        after={{ reinspection_required: true }}
      />,
    )
    const row = screen.getByRole('row', { name: /需要重新查核/ })
    expect(cells(row)).toEqual(['未設定', '是'])
    expect(row).not.toHaveTextContent('reinspection_required')
  })

  it('修改查驗單的檢查表只列名稱，不露項目編號', () => {
    const id = '00000000-0000-0000-0000-000000000003'
    render(
      <AuditChanges
        lookup={lookup}
        eventType="inspection_task.items_updated"
        before={{ items: { [id]: '鋼筋' } }}
        after={{
          items: {
            [id]: '鋼筋',
            '00000000-0000-0000-0000-000000000004': '模板',
          },
          task_name: '一樓',
        }}
      />,
    )
    const row = screen.getByRole('row', { name: /檢查表/ })
    expect(cells(row)).toEqual(['鋼筋', '鋼筋、模板'])
    expect(row.textContent).not.toContain('0000')
    expect(screen.queryByRole('row', { name: /任務名稱/ })).toBeNull()
  })

  it('不認得的結果代碼與狀態代碼不外露', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="inspection_result.follow_up_registered"
        before={null}
        after={{ outcome: 'SOMETHING_NEW', note: '備註', secret_code: 'X1' }}
      />,
    )
    const area = screen.getByRole('region', { name: '改了什麼' })
    expect(area).toHaveTextContent('說明備註')
    expect(within(area).queryByText('結果')).toBeNull()
    expect(area.textContent).not.toContain('SOMETHING_NEW')
    expect(area.textContent).not.toContain('X1')
  })

  it('重新啟用人員時，未勾選恢復而被移出的專案以名稱列出，空清單與查不到的不列', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="user.active_changed"
        before={{ is_active: false }}
        after={{
          is_active: true,
          removed_project_ids: ['known-project', 'gone-project'],
          restored_project_ids: [],
          removed_permission_codes: ['unknown.code'],
          cleared_task_ids: ['a', 'b'],
        }}
      />,
    )
    expect(screen.getByRole('row', { name: /移出的專案/ })).toHaveTextContent(
      '辦公大樓',
    )
    expect(screen.queryByRole('row', { name: /恢復的專案/ })).toBeNull()
    expect(screen.queryByRole('row', { name: /移除的權限/ })).toBeNull()
    expect(
      screen.getByRole('row', { name: /清除指派的查驗單/ }),
    ).toHaveTextContent('2 項')
  })

  it('管理權（後端寫已授權 key 的排序清單）列出有的項目', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="user.management_right_changed"
        before={{ management_rights: ['all_projects'] }}
        after={{ management_rights: ['people', 'templates'] }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /管理權/ }))).toEqual([
      '跨專案管理',
      '人員管理、範本管理',
    ])
  })

  it('管理權全部收回顯示「無」；兩邊相同不列', () => {
    const { unmount } = render(
      <AuditChanges
        lookup={lookup}
        eventType="user.management_right_changed"
        before={{ management_rights: ['people'] }}
        after={{ management_rights: [] }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /管理權/ }))).toEqual([
      '人員管理',
      '無',
    ])
    unmount()
    render(
      <AuditChanges
        lookup={lookup}
        eventType="user.management_right_changed"
        before={{ management_rights: ['people', 'templates'] }}
        after={{ management_rights: ['people', 'templates'] }}
      />,
    )
    expect(screen.queryByRole('row', { name: /管理權/ })).toBeNull()
  })

  it('權限改制轉換：專案以名稱列出固定角色，查不到的專案與識別碼不外露', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="user.permission_migrated"
        before={{
          conversion_id: 'c-1',
          plan_digest: 'd',
          confirmed_by: 'DEMO 負責人',
          project_roles: { 'known-project': null, 'gone-project': null },
        }}
        after={{
          conversion_id: 'c-1',
          plan_digest: 'd',
          confirmed_by: 'DEMO 負責人',
          project_roles: {
            'known-project': 'manager',
            'gone-project': 'viewer',
          },
        }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /專案固定角色/ }))).toEqual([
      '辦公大樓：無',
      '辦公大樓：專案經理',
    ])
    expect(screen.queryByText(/c-1/)).toBeNull()
    expect(screen.queryByText(/gone-project/)).toBeNull()
  })

  it('也接受 {key: 布林} 形狀的管理權', () => {
    render(
      <AuditChanges
        lookup={lookup}
        before={{ management_rights: { people: false, templates: false } }}
        after={{ management_rights: { people: true, templates: false } }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /管理權/ }))).toEqual([
      '無',
      '人員管理',
    ])
  })

  it('只改統一編號時白話區仍列出統一編號，不被識別碼規則吃掉', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="company.report_profile_updated"
        before={{ tax_id: '12345678' }}
        after={{ tax_id: '87654321' }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /統一編號/ }))).toEqual([
      '12345678',
      '87654321',
    ])
    expect(screen.queryByText(/沒有可顯示/)).toBeNull()
  })

  it('統一編號被清空顯示「未設定」', () => {
    render(
      <AuditChanges
        lookup={lookup}
        before={{ tax_id: '12345678' }}
        after={{ tax_id: null }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /統一編號/ }))).toEqual([
      '12345678',
      '未設定',
    ])
  })

  it('查驗單狀態用查驗單詞，一般事件保留通用狀態詞', () => {
    const { unmount } = render(
      <AuditChanges
        lookup={lookup}
        eventType="inspection_task.updated"
        before={{ status: 'PENDING' }}
        after={{ status: 'CANCELLED' }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /狀態/ }))).toEqual([
      '待填',
      '已作廢',
    ])
    unmount()
    render(
      <AuditChanges
        lookup={lookup}
        eventType="project.status_changed"
        before={{ status: 'PENDING' }}
        after={{ status: 'CANCELLED' }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /狀態/ }))).toEqual([
      '待開始',
      '已取消',
    ])
  })

  it('範本建議的狀態使用審核用語，退回原因原樣顯示', () => {
    render(
      <AuditChanges
        lookup={lookup}
        eventType="template_suggestion.returned"
        before={{ status: 'PENDING' }}
        after={{
          status: 'RETURNED',
          reason: '請補充查核標準',
          review_id: '00000000-0000-0000-0000-000000000005',
        }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /狀態/ }))).toEqual([
      '待審',
      '退回',
    ])
    expect(screen.getByRole('row', { name: /退回原因/ })).toHaveTextContent(
      '請補充查核標準',
    )
  })

  it('套用範本顯示來源類型，公司資料顯示廠商欄位', () => {
    const { unmount } = render(
      <AuditChanges
        lookup={lookup}
        eventType="project.template_applied"
        before={null}
        after={{ source_type: 'system', source_name: '給排水', item_count: 5 }}
      />,
    )
    expect(screen.getByRole('region')).toHaveTextContent('來源類型範本系統')
    unmount()
    render(
      <AuditChanges
        lookup={lookup}
        eventType="company.vendor_profile_updated"
        before={{ vendor_code: 'V-001', remarks: null }}
        after={{ vendor_code: 'V-002', remarks: '新備註' }}
      />,
    )
    expect(cells(screen.getByRole('row', { name: /廠商代碼/ }))).toEqual([
      'V-001',
      'V-002',
    ])
    expect(cells(screen.getByRole('row', { name: /備註/ }))).toEqual([
      '未設定',
      '新備註',
    ])
  })
})

it('專案恢復顯示前後狀態與自由文字原因', () => {
  render(
    <AuditChanges
      lookup={lookup}
      eventType="project.restored"
      before={{ state: 'ARCHIVED' }}
      after={{ state: 'CLOSED', reason: 'DEMO 補辦報告' }}
    />,
  )
  const area = screen.getByRole('region', { name: '改了什麼' })
  expect(
    within(area).getByRole('row', { name: /專案狀態/ }),
  ).toHaveTextContent('已封存')
  expect(
    within(area).getByRole('row', { name: /專案狀態/ }),
  ).toHaveTextContent('已結案')
  expect(within(area).getByRole('row', { name: /原因/ })).toHaveTextContent(
    'DEMO 補辦報告',
  )
})

it('R1-6 公司變更顯示當時名稱與角色，不露修訂或識別', () => {
  render(
    <AuditChanges
      eventType="project.updated"
      lookup={lookup}
      before={{
        companies: { owner: 'old-id' },
        company_names: { owner: '甲公司' },
        company_revision: 1,
      }}
      after={{
        companies: { owner: 'new-id' },
        company_names: { owner: '乙公司' },
        company_revision: 2,
      }}
    />,
  )
  const row = screen.getByRole('row', { name: /業主/ })
  expect(row).toHaveTextContent('甲公司')
  expect(row).toHaveTextContent('乙公司')
  expect(screen.queryByText('公司設定修訂')).toBeNull()
  expect(document.body).not.toHaveTextContent('old-id')
})

it('範本系統代碼變更顯示中文欄位與未設定狀態', () => {
  render(
    <AuditChanges
      lookup={lookup}
      eventType="template_system.updated"
      before={{ code: 'PIPE' }}
      after={{ code: null }}
    />,
  )
  expect(
    within(screen.getByRole('row', { name: /系統代碼/ }))
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['PIPE', '未設定'])
})

it('報告登記摘要保留版次、次數與白話回覆，不外露樣板識別碼', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  render(
    <AuditChanges
      lookup={lookup}
      before={null}
      after={{
        letter: 'B',
        send_no: 2,
        response: 'OWNER_ACCEPTED',
        reply_channel: 'EMAIL',
        voided_kind: 'PRINT_READY',
        default_template_id: id,
        report_number_start: 10,
      }}
    />,
  )
  const area = screen.getByRole('region', { name: '改了什麼' })
  for (const text of [
    '版次',
    'B',
    '送出次數',
    '2',
    '業主接受',
    '電子郵件',
    '可列印',
    '專案預設樣板',
    '已指定樣板',
    '報告起始號',
    '10',
  ])
    expect(within(area).getByText(text, { exact: true })).toBeVisible()
  expect(area.textContent).not.toContain(id)
  expect(area.textContent).not.toContain('OWNER_ACCEPTED')
})

it('預設樣板清空時摘要說明改用內建', () => {
  render(
    <AuditChanges
      lookup={lookup}
      before={{ default_template_id: 'DEMO' }}
      after={{ default_template_id: null }}
    />,
  )
  expect(screen.getByRole('row', { name: /專案預設樣板/ })).toHaveTextContent(
    '使用內建樣板',
  )
})
