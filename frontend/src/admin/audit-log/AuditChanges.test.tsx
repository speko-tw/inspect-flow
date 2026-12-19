import { render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'

import { AuditChanges } from './AuditSnapshot'

const lookup = {
  userName: (id: string) => (id === 'known-user' ? '林承安' : null),
  projectName: (id: string) => (id === 'known-project' ? '辦公大樓' : null),
}

it('只列真的變更欄位，查核項次以數量呈現', () => {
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
  const points = within(area).getByRole('row', { name: /查核項次/ })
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
