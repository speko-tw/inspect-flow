import { describe, expect, it } from 'vitest'

import { auditLogEntryFixture } from '../../testing/contractFixtures'
import auditContract from './fixtures/audit-log-contract.json'
import {
  actorDisplay,
  actorOptionLabel,
  entityLabel,
  EVENT_TYPE_GROUPS,
  eventLabel,
  eventTypeOptionLabel,
  UNKNOWN_EVENT_LABEL,
} from './auditLabels'

const noLookup = { userName: () => null, projectName: () => null }

describe('稽核事件白話對照', () => {
  it.each([
    ['user.active_changed', { is_active: false }, '停用人員'],
    ['user.active_changed', { is_active: true }, '啟用人員'],
    ['module_permission.granted', null, '開通權限'],
    ['module_permission.revoked', null, '收回權限'],
    ['module_delegation.granted', null, '委派權限管理'],
    ['permission_bundle.applied', null, '套用權限組合'],
    ['project_member.roles_changed', null, '調整成員角色'],
    ['user.locked', null, '登入失敗過多，帳號被鎖定'],
    ['template_category.created', null, '新增範本工程類別'],
    ['template_system.updated', null, '修改範本系統'],
    ['template_item.deleted', null, '刪除範本項目'],
    ['project.template_applied', null, '套用範本'],
    ['project.closed', null, '結案專案'],
    ['project.archived', null, '封存專案'],
    ['project.restored', null, '恢復專案'],
    ['project_inspection_item.deleted', null, '刪除檢查表'],
    ['project_inspection_item.deactivated', null, '停用檢查表'],
    ['project_inspection_item.reactivated', null, '恢復檢查表'],
    ['user.created', null, '新增人員'],
    ['user.email_changed', null, '修改人員電子郵件'],
    ['user.account_expiry_changed', null, '修改帳號到期日'],
  ])('把 %s 顯示成「%s」', (eventType, after, label) => {
    expect(
      eventLabel(auditLogEntryFixture({ event_type: eventType, after })),
    ).toBe(label)
  })

  it('首次加入專案顯示加入專案；既有成員角色異動仍顯示調整角色', () => {
    expect(
      eventLabel(
        auditLogEntryFixture({
          event_type: 'project_member.roles_changed',
          before: { role: null },
          after: { role: 'engineer' },
        }),
      ),
    ).toBe('加入專案')
    expect(
      eventLabel(
        auditLogEntryFixture({
          event_type: 'project_member.roles_changed',
          before: { role: 'engineer' },
          after: { role: 'manager' },
        }),
      ),
    ).toBe('調整成員角色')
  })

  it('停用與啟用的資料不全時仍給白話，不露出事件碼', () => {
    const label = eventLabel(
      auditLogEntryFixture({ event_type: 'user.active_changed', after: null }),
    )
    expect(label).toBe('停用或啟用人員')
  })

  it('查不到對照的事件顯示「其他操作」', () => {
    expect(eventLabel(auditLogEntryFixture({ event_type: 'x.unknown' }))).toBe(
      UNKNOWN_EVENT_LABEL,
    )
    expect(
      eventLabel(
        auditLogEntryFixture({
          event_type: 'company.work_categories_updated',
        }),
      ),
    ).toBe(UNKNOWN_EVENT_LABEL)
  })

  it('對象優先顯示事件快照名稱，不使用目前人員清單名稱', () => {
    expect(
      entityLabel(
        auditLogEntryFixture({
          event_type: 'user.created',
          entity_type: 'user',
          after: { name_zh: '當時姓名', username: 'anna.d' },
        }),
        { userName: () => '目前姓名', projectName: () => null },
      ),
    ).toBe('人員：當時姓名')
  })

  it('修改帳號名稱仍以目前人員清單顯示姓名與帳號', () => {
    expect(
      entityLabel(
        auditLogEntryFixture({
          event_type: 'user.username_changed',
          entity_type: 'user',
          after: { username: 'anna.d' },
        }),
        { ...noLookup, userName: () => '鄧安娜 (anna.d)' },
      ),
    ).toBe('人員：鄧安娜 (anna.d)')
  })

  it('#1196：沒有名稱快照的事件只顯示類型；有文件編號或報告名稱時補上', () => {
    expect(
      entityLabel(
        auditLogEntryFixture({
          event_type: 'inspection_result.follow_up_registered',
          entity_type: 'inspection_result',
          after: { outcome: 'IMPROVED', task_id: 't', point_id: 'p' },
        }),
        noLookup,
      ),
    ).toBe('查核結果')
    expect(
      entityLabel(
        auditLogEntryFixture({
          event_type: 'report.document_number_updated',
          entity_type: 'report',
          before: { document_number: 'A-001' },
          after: { document_number: 'A-002' },
        }),
        noLookup,
      ),
    ).toBe('報告：A-002')
  })

  it('report_name 只在對象是報告時當名稱，其他對象不借用', () => {
    expect(
      entityLabel(
        auditLogEntryFixture({
          entity_type: 'report',
          after: { report_name: '期中報告' },
        }),
        noLookup,
      ),
    ).toBe('報告：期中報告')
    expect(
      entityLabel(
        auditLogEntryFixture({
          entity_type: 'company',
          after: { report_name: '報告用名稱' },
        }),
        noLookup,
      ),
    ).toBe('公司')
  })

  it('對象沒有名稱時只顯示類型，不顯示編號', () => {
    const label = entityLabel(
      auditLogEntryFixture({
        entity_type: 'project_member',
        after: { project_id: 'p', role_ids: [] },
      }),
      noLookup,
    )
    expect(label).toBe('成員')
  })

  // 後端事件目錄（audit.py 與 inspection_planning.py）登記的全部事件碼；
  // 後端新增事件時，這份清單與對照表要一起補。
  it.each([
    'creator_role.changed',
    'inspection_task.cancelled',
    'inspection_task.deleted',
    'inspection_task.items_updated',
    'inspection_task.location_updated',
    'inspection_task.renamed',
    'inspection_task.restored',
    'module_delegation.granted',
    'module_delegation.revoked',
    'module_permission.grant_denied',
    'module_permission.granted',
    'module_permission.revoked',
    'permission_bundle.applied',
    'permission_bundle.created',
    'permission_bundle.deleted',
    'permission_bundle.updated',
    'project.created',
    'project.updated',
    'project_inspection_item.updated',
    'project_inspection_item.deleted',
    'project_member.assignment_denied',
    'project_member.removed',
    'project_member.roles_changed',
    'project_zone.created',
    'project_zone.deleted',
    'project_zone.updated',
    'project.template_applied',
    'role.created',
    'role.deleted',
    'role.updated',
    'template_item.created_from_project',
    'template_category.created',
    'template_category.deleted',
    'template_category.updated',
    'template_item.created',
    'template_item.deleted',
    'template_item.updated',
    'template_system.created',
    'template_system.deleted',
    'template_system.updated',
    'company.active_changed',
    'company.deleted',
    'evidence.layer_updated',
    'evidence.office_version_edited',
    'evidence.photo_deleted',
    'evidence.photo_updated',
    'inspection_result.follow_up_registered',
    'inspection_task.corrected',
    'report.generation_failed',
    'report.document_number_updated',
    'report.form_updated',
    'user.active_changed',
    'user.admin_changed',
    'user.company_changed',
    'user.external_flag_changed',
    'user.email_changed',
    'user.account_expiry_changed',
    'user.created',
    'user.deleted',
    'user.invitation_accepted',
    'user.invitation_revoked',
    'user.invitation_sent',
    'user.locked',
    'user.management_right_changed',
    'user.password_set',
    'user.username_changed',
  ])('後端事件 %s 有白話對照', (code) => {
    const label = eventLabel(auditLogEntryFixture({ event_type: code }))
    expect(label).not.toBe(UNKNOWN_EVENT_LABEL)
    expect(label).not.toMatch(/[a-z_]+\.[a-z_]+/)
  })
})

it.each([
  { before: null, after: { title: '排水管坡度檢查' } },
  { before: { title: '排水管坡度檢查' }, after: null },
  { before: { title: '排水管坡度檢查' }, after: {} },
])('範本對象從既有 title 快照取得名稱', (payload) => {
  expect(
    entityLabel(
      auditLogEntryFixture({
        entity_type: 'template_item',
        ...payload,
      }),
      noLookup,
    ),
  ).toBe('範本項目：排水管坡度檢查')
})

it('作廢查驗單從快照取查驗單名稱', () => {
  expect(
    entityLabel(
      auditLogEntryFixture({
        entity_type: 'inspection_task',
        before: { task_name: '給水管試壓' },
        after: { status: 'CANCELLED' },
      }),
      noLookup,
    ),
  ).toBe('查驗單：給水管試壓')
})

it('角色只改權限時仍顯示角色名；帳號快照可提供刪除前名稱', () => {
  expect(
    entityLabel(
      auditLogEntryFixture({
        entity_type: 'role',
        entity_id: 'known-role',
        after: { permission_codes: ['project.read'] },
      }),
      { ...noLookup, roleName: () => '現場工程師' },
    ),
  ).toBe('角色：現場工程師')
  expect(
    entityLabel(
      auditLogEntryFixture({
        event_type: 'user.deleted',
        entity_type: 'user',
        before: { name_zh: '林承安' },
      }),
      noLookup,
    ),
  ).toBe('人員：林承安')
})

it('套用範本的對象維持專案名，不把來源範本名當成專案', () => {
  expect(
    entityLabel(
      auditLogEntryFixture({
        entity_type: 'project',
        entity_id: 'project',
        after: { source_name: '給排水範本', item_count: 2 },
      }),
      { ...noLookup, projectName: () => '示範工程' },
    ),
  ).toBe('專案：示範工程')
})

it.each([
  ['user.deleted', '刪除人員'],
  ['company.deleted', '刪除公司'],
  ['company.active_changed', '停用／啟用公司'],
  ['user.management_right_changed', '變更管理權'],
  ['report.form_updated', '修改報告表單'],
  ['report.document_number_updated', '修改文件編號'],
  ['report.draft_discarded', '捨棄報告草稿'],
  ['evidence.layer_updated', '修改照片標示'],
  ['evidence.office_version_edited', '編修內業版'],
  ['evidence.photo_deleted', '刪除照片'],
  ['evidence.photo_updated', '修改照片資料'],
  ['inspection_result.follow_up_registered', '登記改善複查'],
  ['inspection_task.corrected', '更正已完成的查驗單'],
  ['report.generation_failed', '報告產製失敗'],
  ['project_inspection_item.created', '新增檢查表'],
  ['template_suggestion.submitted', '提出範本建議'],
  ['template_suggestion.approved', '核准範本建議'],
  ['template_suggestion.returned', '退回範本建議'],
  ['template_suggestion.revised', '修訂範本建議'],
  ['template_suggestion.withdrawn', '撤回範本建議'],
])('事件 %s 的白話是「%s」', (code, label) => {
  expect(eventLabel(auditLogEntryFixture({ event_type: code }))).toBe(label)
})

it('報告對象顯示類型與名稱', () => {
  expect(
    entityLabel(
      auditLogEntryFixture({
        entity_type: 'report',
        event_type: 'report.form_updated',
        after: { name: '期中報告' },
      }),
      noLookup,
    ),
  ).toBe('報告：期中報告')
})

it('後端事件目錄的每個事件碼都有前端白話標籤，不會落到「其他操作」', () => {
  // 清單來自共用契約；後端測試保證它與 `_EVENT_CATALOG` 完全一致，
  // 後端新增事件卻漏補標籤時，這裡會列出缺的事件碼（#713、RG-M22）。
  const missing = auditContract.event_types.filter(
    (code) =>
      eventLabel(auditLogEntryFixture({ event_type: code })) ===
      UNKNOWN_EVENT_LABEL,
  )
  expect(auditContract.event_types.length).toBeGreaterThan(50)
  expect(missing).toEqual([])
})

it('下拉分組涵蓋後端每個事件碼，且每個事件碼只出現在一組', () => {
  const grouped = EVENT_TYPE_GROUPS.flatMap((group) => group.codes)
  expect(new Set(grouped).size).toBe(grouped.length)
  expect([...grouped].sort()).toEqual([...auditContract.event_types].sort())
  expect(EVENT_TYPE_GROUPS.map((group) => group.label)).toEqual([
    '照片',
    '查驗單與計畫',
    '專案與檢查表',
    '位置與角色',
    '人員與帳號',
    '公司',
    '權限',
    '範本與範本建議',
    '報告',
  ])
})

it('使用者面對的人稱「人員」，帳號只用在登入身分', () => {
  const labels = EVENT_TYPE_GROUPS.flatMap((group) => group.codes).map(
    (code) => eventTypeOptionLabel(code),
  )
  const mentionsAccount = labels.filter((label) => label.includes('帳號'))
  expect([...mentionsAccount].sort()).toEqual(
    [
      '修改帳號名稱',
      '修改帳號到期日',
      '登入失敗過多，帳號被鎖定',
      '設定帳號密碼',
    ].sort(),
  )
})

describe('操作者顯示', () => {
  const person = {
    name_zh: '黃子晴',
    username: 'demo-consultant',
    company_name: null,
  }

  it('舊版外部協作者類別文字改顯示姓名，類別留作次要說明', () => {
    expect(actorDisplay('外部協作人員（未填單位）', person)).toEqual({
      name: '黃子晴',
      note: '外部協作人員（未填單位）',
    })
    expect(
      actorDisplay('外部協作人員（未填單位）', {
        ...person,
        company_name: '甲公司',
      }).name,
    ).toBe('黃子晴．甲公司')
    expect(actorDisplay('王小明．外部協作人員．乙公司', null)).toEqual({
      name: '王小明．乙公司',
      note: '外部協作人員',
    })
  })

  it('一般快照原樣顯示；查不到人員的舊類別文字維持原文', () => {
    expect(actorDisplay('安娜．甲公司', person)).toEqual({
      name: '安娜．甲公司',
      note: null,
    })
    expect(actorDisplay('外部協作人員（未填單位）', null).name).toBe(
      '外部協作人員（未填單位）',
    )
  })

  it('下拉選項是「姓名．單位 (帳號名稱)」，沒有姓名時用帳號名稱', () => {
    expect(actorOptionLabel({ ...person, company_name: '甲公司' })).toBe(
      '黃子晴．甲公司 (demo-consultant)',
    )
    expect(actorOptionLabel(person)).toBe('黃子晴 (demo-consultant)')
    expect(
      actorOptionLabel({
        name_zh: null,
        username: 'robot',
        company_name: null,
      }),
    ).toBe('robot（未填姓名）')
  })
})

it.each([
  ['report.sent', '登記報告送出'],
  ['report.owner_responded', '登記業主回覆'],
  ['report.paper_returned', '登記紙本退回'],
  ['report.print_ready_marked', '標示報告可列印'],
  ['report.event_voided', '作廢報告登記'],
  ['report.default_template_changed', '修改報告預設樣板'],
  ['report.number_start_changed', '修改報告起始號'],
])('報告事件 %s 有白話名稱與報告篩選選項', (code, label) => {
  expect(eventTypeOptionLabel(code)).toBe(label)
  expect(eventLabel(auditLogEntryFixture({ event_type: code }))).toBe(label)
  expect(
    EVENT_TYPE_GROUPS.find((group) => group.label === '報告')?.codes,
  ).toContain(code)
})
