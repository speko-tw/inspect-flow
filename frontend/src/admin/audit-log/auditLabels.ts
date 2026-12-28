import type { AuditLogEntry } from './api'

/**
 * 事件碼對白話的對照表（#713）。鍵是後端事件目錄
 * （backend/app/services/audit.py 與 inspection_planning.py）實際登記的
 * 事件碼；後端新增事件時要補一列，沒補到的會顯示「其他操作」，
 * 不會露出英文事件碼。
 */
const EVENT_LABELS: Record<string, string> = {
  'inspection_task.checklist_applied': '套用檢查表變更',
  'inspection_batch.created': '新增批次',
  'inspection_batch.updated': '修改批次',
  'inspection_batch.deleted': '刪除批次',
  'inspection_task.created': '開立查驗單',
  'inspection_task.dispatched': '派出查驗單',
  'inspection_task.assigned': '指派查驗單',
  'inspection_task.updated': '修改查驗單',
  'inspection_task.basics_corrected': '更正查驗單基本資料',
  'evidence.layer_updated': '修改照片標示',
  'evidence.office_version_edited': '編修內業版',
  'evidence.photo_deleted': '刪除照片',
  'evidence.photo_updated': '修改照片資料',
  'inspection_plan.completion_date_changed': '修改計畫預定查完日',
  'company.active_changed': '停用／啟用公司',
  'company.contacts_updated': '修改公司聯絡窗口',
  'company.deleted': '刪除公司',
  'company.report_profile_updated': '修改公司報告用資料',
  'company.vendor_profile_updated': '修改公司廠商資料',
  'creator_role.changed': '變更專案建立者的預設角色',
  'inspection_result.deficiency_registered': '新增缺失',
  'inspection_result.follow_up_registered': '登記改善複查',
  'inspection_task.bulk_na': '批次標記不適用',
  'inspection_result.overwritten': '更新查驗結果',
  'inspection_task.cancelled': '作廢查驗單',
  'inspection_task.corrected': '更正已完成的查驗單',
  'inspection_task.deleted': '刪除查驗單',
  'inspection_task.items_updated': '修改查驗單的檢查表',
  'inspection_task.location_updated': '修改查驗單位置',
  'inspection_task.renamed': '修改查驗單名稱',
  'inspection_task.restored': '恢復查驗單',
  'module_delegation.granted': '委派權限管理',
  'module_delegation.revoked': '收回權限委派',
  'module_permission.grant_denied': '開通權限被拒絕',
  'module_permission.granted': '開通權限',
  'module_permission.revoked': '收回權限',
  'permission_bundle.applied': '套用權限組合',
  'permission_bundle.created': '新增權限組合',
  'permission_bundle.deleted': '刪除權限組合',
  'permission_bundle.updated': '修改權限組合',
  'project.created': '新增專案',
  'project.closed': '結案專案',
  'project.archived': '封存專案',
  'project.restored': '恢復專案',
  'project.manager_assigned': '指定專案經理',
  'project.manager_transferred': '轉移專案經理',
  'project.updated': '修改專案',
  'project_inspection_item.created': '新增檢查表',
  'project_inspection_item.deleted': '刪除檢查表',
  'project_inspection_item.deactivated': '停用檢查表',
  'project_inspection_item.reactivated': '恢復檢查表',
  'project_inspection_item.updated': '修改檢查表',
  'project_member.assignment_denied': '指派成員角色被拒絕',
  'project_member.removed': '移除成員',
  'project_member.roles_changed': '調整成員角色',
  'project_zone.active_changed': '停用或恢復位置',
  'project_zone.created': '新增位置',
  'project_zone.deleted': '刪除位置',
  'project_zone.updated': '修改位置',
  'role.created': '新增角色',
  'role.deleted': '刪除角色',
  'role.updated': '修改角色',
  'template_item.created_from_project': '由專案檢查表新增範本項目',
  'template_category.created': '新增範本工程類別',
  'template_category.deleted': '刪除範本工程類別',
  'template_category.updated': '修改範本工程類別',
  'template_item.created': '新增範本項目',
  'template_item.deleted': '刪除範本項目',
  'template_item.updated': '修改範本項目',
  'template_system.created': '新增範本系統',
  'template_system.deleted': '刪除範本系統',
  'template_system.updated': '修改範本系統',
  'project.template_applied': '套用範本',
  'user.account_expiry_changed': '修改帳號到期日',
  'user.active_changed': '停用或啟用人員',
  'user.admin_changed': '變更人員的系統管理身分',
  'user.company_changed': '修改人員的公司與部門',
  'report.sent': '登記報告送出',
  'report.owner_responded': '登記業主回覆',
  'report.paper_returned': '登記紙本退回',
  'report.print_ready_marked': '標示報告可列印',
  'report.event_voided': '作廢報告登記',
  'report.default_template_changed': '修改報告預設樣板',
  'report.number_start_changed': '修改報告起始號',
  'report.document_number_updated': '修改文件編號',
  'report.draft_discarded': '捨棄報告草稿',
  'report.form_updated': '修改報告表單',
  'report.generation_failed': '報告產製失敗',
  'report.issued': '核發報告',
  'report.template_updated': '修改報告樣板名稱與說明',
  'report.template_version_removed': '移除報告樣板版本',
  'report.revision_created': '建立報告新版',
  'report.superseded': '取代舊版報告',
  'template_suggestion.approved': '核准範本建議',
  'template_suggestion.returned': '退回範本建議',
  'template_suggestion.revised': '修訂範本建議',
  'template_suggestion.submitted': '提出範本建議',
  'template_suggestion.withdrawn': '撤回範本建議',
  'user.created': '新增人員',
  'user.deleted': '刪除人員',
  'user.email_changed': '修改人員電子郵件',
  'user.external_flag_changed': '變更人員的外部協作身分',
  'user.invitation_accepted': '接受邀請',
  'user.invitation_revoked': '撤銷邀請',
  'user.invitation_sent': '寄送邀請',
  'user.locked': '登入失敗過多，帳號被鎖定',
  'user.management_right_changed': '變更管理權',
  'user.password_set': '設定帳號密碼',
  'user.permission_migrated': '權限改制轉換',
  'user.username_changed': '修改帳號名稱',
}

/** 對象類型的白話名稱；查不到時只說「對象」，不露出英文類型碼。 */
const ENTITY_LABELS: Record<string, string> = {
  company: '公司',
  creator_role: '角色',
  evidence: '照片',
  inspection_batch: '批次',
  inspection_plan: '計畫',
  inspection_result: '查核結果',
  inspection_task: '查驗單',
  module_delegation: '權限委派',
  module_permission: '權限',
  permission_bundle: '權限組合',
  project: '專案',
  project_inspection_item: '檢查表',
  project_member: '成員',
  project_zone: '位置',
  report: '報告',
  role: '角色',
  template_item: '範本項目',
  template_category: '工程類別',
  template_suggestion: '範本建議',
  template_system: '系統',
  user: '人員',
}

export const UNKNOWN_EVENT_LABEL = '其他操作'

/**
 * 「事件類型」下拉的分類與組內順序（常用的在前）。值仍是事件碼（API
 * 契約不變）；停用與啟用共用一個事件碼，所以標籤用合併後的說法。
 * 「人員」是使用者面對的稱呼；「帳號」只用在登入身分（帳號名稱、
 * 密碼、鎖定、到期）。後端新增事件時要放進其中一組，測試會檢查。
 */
export const EVENT_TYPE_GROUPS: ReadonlyArray<{
  label: string
  codes: readonly string[]
}> = [
  {
    label: '照片',
    codes: [
      'evidence.photo_updated',
      'evidence.office_version_edited',
      'evidence.layer_updated',
      'evidence.photo_deleted',
    ],
  },
  {
    label: '查驗單與計畫',
    codes: [
      'inspection_task.checklist_applied',
      'inspection_batch.created',
      'inspection_batch.updated',
      'inspection_batch.deleted',
      'inspection_task.created',
      'inspection_task.dispatched',
      'inspection_task.assigned',
      'inspection_task.updated',
      'inspection_task.basics_corrected',
      'inspection_task.corrected',
      'inspection_task.renamed',
      'inspection_task.location_updated',
      'inspection_task.items_updated',
      'inspection_task.cancelled',
      'inspection_task.restored',
      'inspection_task.deleted',
      'inspection_plan.completion_date_changed',
      'inspection_result.deficiency_registered',
      'inspection_task.bulk_na',
      'inspection_result.overwritten',
      'inspection_result.follow_up_registered',
    ],
  },
  {
    label: '專案與檢查表',
    codes: [
      'project.created',
      'project.closed',
      'project.archived',
      'project.restored',
      'project.updated',
      'project.template_applied',
      'project_member.roles_changed',
      'project_member.removed',
      'project_member.assignment_denied',
      'project.manager_assigned',
      'project.manager_transferred',
      'project_inspection_item.created',
      'project_inspection_item.updated',
      'project_inspection_item.deactivated',
      'project_inspection_item.reactivated',
      'project_inspection_item.deleted',
    ],
  },
  {
    label: '位置與角色',
    codes: [
      'project_zone.active_changed',
      'project_zone.created',
      'project_zone.updated',
      'project_zone.deleted',
      'role.created',
      'role.updated',
      'role.deleted',
      'creator_role.changed',
    ],
  },
  {
    label: '人員與帳號',
    codes: [
      'user.created',
      'user.active_changed',
      'user.deleted',
      'user.company_changed',
      'user.email_changed',
      'user.username_changed',
      'user.password_set',
      'user.invitation_sent',
      'user.invitation_accepted',
      'user.invitation_revoked',
      'user.locked',
      'user.account_expiry_changed',
      'user.external_flag_changed',
    ],
  },
  {
    label: '公司',
    codes: [
      'company.contacts_updated',
      'company.report_profile_updated',
      'company.vendor_profile_updated',
      'company.active_changed',
      'company.deleted',
    ],
  },
  {
    label: '權限',
    codes: [
      'user.management_right_changed',
      'user.admin_changed',
      'user.permission_migrated',
      'module_permission.granted',
      'module_permission.revoked',
      'module_permission.grant_denied',
      'module_delegation.granted',
      'module_delegation.revoked',
      'permission_bundle.created',
      'permission_bundle.updated',
      'permission_bundle.applied',
      'permission_bundle.deleted',
    ],
  },
  {
    label: '範本與範本建議',
    codes: [
      'template_system.created',
      'template_system.updated',
      'template_system.deleted',
      'template_category.created',
      'template_category.updated',
      'template_category.deleted',
      'template_item.created',
      'template_item.created_from_project',
      'template_item.updated',
      'template_item.deleted',
      'template_suggestion.submitted',
      'template_suggestion.revised',
      'template_suggestion.approved',
      'template_suggestion.returned',
      'template_suggestion.withdrawn',
    ],
  },
  {
    label: '報告',
    codes: [
      'report.sent',
      'report.owner_responded',
      'report.paper_returned',
      'report.print_ready_marked',
      'report.event_voided',
      'report.default_template_changed',
      'report.number_start_changed',
      'report.form_updated',
      'report.document_number_updated',
      'report.draft_discarded',
      'report.generation_failed',
      'report.issued',
      'report.revision_created',
      'report.template_updated',
      'report.template_version_removed',
      'report.superseded',
    ],
  },
]

/** 事件碼是否出現在下拉分組裡（不在時頁面要補一個選項，免得顯示成「全部」）。 */
export function isGroupedEventType(code: string): boolean {
  return EVENT_TYPE_GROUPS.some((group) => group.codes.includes(code))
}

/** 下拉選項的白話標籤；與 `eventLabel` 同源，沒有資料可判斷停用或啟用。 */
export function eventTypeOptionLabel(code: string): string {
  return EVENT_LABELS[code] ?? UNKNOWN_EVENT_LABEL
}

function payloadOf(entry: AuditLogEntry): Record<string, unknown> {
  const before =
    typeof entry.before === 'object' && entry.before !== null
      ? (entry.before as Record<string, unknown>)
      : {}
  const after =
    typeof entry.after === 'object' && entry.after !== null
      ? (entry.after as Record<string, unknown>)
      : {}
  return { ...before, ...after }
}

/** 事件的白話名稱；停用與啟用共用一個事件碼，依改後狀態分開說。 */
export function eventLabel(entry: AuditLogEntry): string {
  if (entry.event_type === 'project_member.roles_changed') {
    const before = entry.before as { role?: unknown } | null
    const after = entry.after as { role?: unknown } | null
    if (before?.role === null && typeof after?.role === 'string') {
      return '加入專案'
    }
  }
  if (entry.event_type === 'user.active_changed') {
    const active = (entry.after as { is_active?: unknown } | null)?.is_active
    if (active === true) return '啟用人員'
    if (active === false) return '停用人員'
  }
  return EVENT_LABELS[entry.event_type] ?? UNKNOWN_EVENT_LABEL
}

/**
 * 對象的白話描述，例如「人員：安娜 (anna)」。權限、委派、成員這類
 * 紀錄真正受影響的是人；有 name_zh 快照時優先使用，否則查目前人員
 * 清單。其餘取紀錄內容的名稱欄位或專案清單；username 僅作名稱備援。
 * 都查不到就只顯示對象類型，不顯示內部編號（ALG-R22）。
 */
export function entityLabel(
  entry: AuditLogEntry,
  lookup: {
    userName: (id: string) => string | null
    roleName?: (id: string) => string | null
    projectName: (id: string) => string | null
  },
): string {
  const payload = payloadOf(entry)
  const snapshotPerson = typeof payload.name_zh === 'string' && payload.name_zh
  const personId =
    entry.entity_type === 'user'
      ? entry.entity_id
      : typeof payload.user_id === 'string'
        ? payload.user_id
        : null
  const person =
    snapshotPerson || (personId ? lookup.userName(personId) : null)
  if (person) {
    return `${entry.entity_type === 'project_member' ? '成員' : '人員'}：${person}`
  }
  const kind = ENTITY_LABELS[entry.entity_type] ?? '對象'
  const name =
    (typeof payload.name === 'string' && payload.name) ||
    (typeof payload.title === 'string' && payload.title) ||
    (typeof payload.task_name === 'string' && payload.task_name) ||
    (typeof payload.plan_name === 'string' && payload.plan_name) ||
    (typeof payload.zone_name === 'string' && payload.zone_name) ||
    (entry.entity_type !== 'project' &&
      typeof payload.source_name === 'string' &&
      payload.source_name) ||
    (typeof payload.bundle_name === 'string' && payload.bundle_name) ||
    (typeof payload.document_number === 'string' && payload.document_number) ||
    (entry.entity_type === 'report' &&
      typeof payload.report_name === 'string' &&
      payload.report_name) ||
    (typeof payload.name_zh === 'string' && payload.name_zh) ||
    (typeof payload.username === 'string' && payload.username) ||
    (entry.entity_type === 'role'
      ? lookup.roleName?.(entry.entity_id)
      : entry.entity_type === 'creator_role' &&
          typeof payload.creator_role_id === 'string'
        ? lookup.roleName?.(payload.creator_role_id)
        : null) ||
    (entry.entity_type === 'project'
      ? lookup.projectName(entry.entity_id)
      : null)
  return name ? `${kind}：${name}` : kind
}

/** 舊版快照把外部協作者寫成類別文字，沒有姓名（ALG-R29 之前的寫法）。 */
const LEGACY_EXTERNAL_NO_UNIT = '外部協作人員（未填單位）'
const LEGACY_EXTERNAL_WITH_UNIT = /^(.+)．外部協作人員．(.+)$/

type ActorUser = {
  name_zh?: string | null
  username: string
  company_name?: string | null
} | null

/**
 * 操作者的顯示：主行固定是「姓名．單位」，其他說明放次要文字。
 *
 * 事件快照原樣保存（人員日後改名也不改寫）；只有舊版把外部協作者寫成
 * 類別文字的快照，才改用目前名單的姓名，類別留作次要說明，查不到人員
 * （例如已刪除）時維持原文。
 */
export function actorDisplay(
  snapshot: string,
  user: ActorUser,
): { name: string; note: string | null } {
  const withUnit = LEGACY_EXTERNAL_WITH_UNIT.exec(snapshot)
  if (withUnit) {
    return { name: `${withUnit[1]}．${withUnit[2]}`, note: '外部協作人員' }
  }
  if (snapshot === LEGACY_EXTERNAL_NO_UNIT && user) {
    const person = user.name_zh || user.username
    return {
      name: user.company_name ? `${person}．${user.company_name}` : person,
      note: snapshot,
    }
  }
  return { name: snapshot, note: null }
}

/**
 * 「操作者」下拉的選項文字：與表格同樣是「姓名．單位」，登入帳號名稱
 * 放在括號。沒有姓名的人直接顯示帳號名稱，並說明尚未填姓名。
 */
export function actorOptionLabel(user: NonNullable<ActorUser>): string {
  if (!user.name_zh) return `${user.username}（未填姓名）`
  const person = user.company_name
    ? `${user.name_zh}．${user.company_name}`
    : user.name_zh
  return `${person} (${user.username})`
}
