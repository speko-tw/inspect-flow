import { RELATED_COMPANY_ROLES } from '../projects/projectCompaniesApi'
import permissionCodeContract from '../../permissionCodeContract'
import { SHEET_STATUS_BADGES } from '../../ui/statusBadge'

// T13：只解讀事件目錄的常用欄位；不猜不認得的識別碼或歷史名稱。
const FIELD_LABELS: Record<string, string> = {
  planned_completion_date: '預定查完日',
  companies: '專案相關公司',
  company_revision: '公司設定修訂',
  role_ids: '專案角色（舊制）',
  role: '專案角色',
  from_role: '交棒者的角色',
  to_role: '接任者的角色',
  from_user_id: '交棒的經理',
  to_user_id: '接任的經理',
  manager_user_id: '專案經理',
  assigned_by: '指定者',
  was_member: '原本已是成員',
  previous_role: '原本的角色',
  demoted_project_ids: '回去後改為工程師的專案',
  name: '名稱',
  code: '系統代碼',
  title: '名稱',
  username: '帳號名稱',
  name_zh: '姓名',
  email: '電子郵件',
  is_active: '啟用狀態',
  is_admin: '系統管理員',
  is_assignable: '非管理者可指派',
  is_external_allowed: '外部協作人員可用',
  is_external_collaborator: '外部協作人員',
  account_expires_on: '帳號到期日',
  company_id: '公司',
  work_scope: '承接工項',
  employee_no: '工號',
  department: '部門',
  location: '辦公地點',
  project_code: '專案代碼',
  client_name: '業主',
  site_location: '工地',
  company_role: '本公司角色',
  company_role_change_reason: '變更角色原因',
  permission_codes: '權限',
  permission_code: '權限',
  module: '功能',
  source: '來源',
  reason: '原因',
  status: '狀態',
  state: '專案狀態',
  sequence: '順序',
  instruction: '說明',
  location_text: '位置',
  user_id: '人員',
  project_id: '專案',
  creator_role_user_id: '建立者角色人選',
  inspection_points: '檢查項目',
  source_name: '來源名稱',
  item_count: '檢查表數量',
  comment: '註記',
  na_reason: '不適用原因',
  caption: '照片說明',
  measurement: '實測值',
  // #1196：每種事件的白話區至少要看得到改了哪些業務欄位。識別碼、
  // 雜湊與內部狀態仍不列入，只留給技術細節。
  outcome: '結果',
  note: '說明',
  photo_count: '照片數量',
  reinspection_required: '需要重新查核',
  cancellation_reason: '取消原因',
  items: '檢查表',
  planned_start_date: '預定開始日',
  document_number: '文件編號',
  letter: '版次',
  send_no: '送出次數',
  response: '業主回覆',
  reply_channel: '回覆方式',
  voided_kind: '作廢的登記',
  default_template_id: '專案預設樣板',
  report_number_start: '報告起始號',
  vendor_code: '廠商代碼',
  erp_vendor_code: 'ERP 廠商代碼',
  remarks: '備註',
  report_name: '報告用公司名稱',
  report_name_en: '報告用公司英文名稱',
  tax_id: '統一編號',
  address: '地址',
  phone: '電話',
  fax: '傳真',
  website: '網站',
  reference_count: '被引用數量',
  contact_count: '聯絡窗口數量',
  deleted_at: '刪除時間',
  locked_until: '鎖定到',
  bundle_name: '權限組合',
  source_type: '來源類型',
  management_rights: '管理權',
  confirmed_by: '確認者',
  project_roles: '專案固定角色',
  restored_permission_codes: '恢復的權限',
  removed_permission_codes: '移除的權限',
  restored_delegated_modules: '恢復的權限管理委派',
  removed_delegated_modules: '移除的權限管理委派',
  restored_project_ids: '恢復的專案',
  removed_project_ids: '移出的專案',
  cleared_task_ids: '清除指派的查驗單',
  description: '說明',
  template_name: '樣板名稱',
  version: '版次',
  affected_report_count: '改用其他版本的未核發報告份數',
}
const VALUE_LABELS: Record<string, string> = {
  ACTIVE: '進行中',
  CLOSED: '已結案',
  ARCHIVED: '已封存',
  project: '專案',
  inspection: '查核',
  template: '範本',
  report: '報告',
  manual: '手動設定',
  bundle: '權限組合',
  implied: '自動包含',
  backfill: '既有資料回填',
  system: '系統',
  viewer: '專案查閱人員',
  inspector: '專案查核人員',
  engineer: '專案工程師',
  manager: '專案經理',
  self_role_change: '不能修改自己的角色',
  manager_protected: '專案經理不能降級或移出',
  self_assignment: '不能指定自己為經理',
  self_created_account: '跨專案管理不能指定自己建立的帳號',
  contractor: '承攬施工方',
  supervisor: '監造方',
  IMPROVED: '已改善',
  NOT_IMPROVED: '改善中',
  PASS: '符合',
  FAIL: '不符合',
  NA: '不適用',
  PENDING: '待開始',
  IN_PROGRESS: '進行中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  DRAFT: '草稿',
  account_expired: '帳號已到期',
  last_membership_removed: '已移出最後專案',
}
// 範本建議的狀態與任務狀態共用 PENDING 等字，意思不同，另放一張表。
const SUGGESTION_STATUS_LABELS: Record<string, string> = {
  PENDING: '待審',
  RETURNED: '退回',
  APPROVED: '已核准',
  WITHDRAWN: '已撤回',
}
const INSPECTION_TASK_STATUS_LABELS: Record<string, string> = {
  PENDING: SHEET_STATUS_BADGES.PENDING.label,
  CANCELLED: SHEET_STATUS_BADGES.VOIDED.label,
}
const SOURCE_TYPE_LABELS: Record<string, string> = {
  item: '範本項目',
  system: '範本系統',
}
const MANAGEMENT_RIGHT_LABELS: Record<string, string> = {
  people: '人員管理',
  all_projects: '跨專案管理',
  templates: '範本管理',
}
// 停用／啟用人員時連帶變動的清單；空清單代表沒有連帶變動，整欄不列。
// tax_id（統一編號）是業務資料，不是識別碼，不能被 `_id` 結尾規則隱藏。
function isIdField(field: string): boolean {
  return (
    field !== 'tax_id' && (field.endsWith('_id') || field.endsWith('_ids'))
  )
}
const OPTIONAL_LIST_FIELDS = new Set([
  'restored_permission_codes',
  'removed_permission_codes',
  'restored_delegated_modules',
  'removed_delegated_modules',
  'restored_project_ids',
  'removed_project_ids',
  'cleared_task_ids',
  'demoted_project_ids',
])
const DATETIME_FIELDS = new Set(['deleted_at', 'locked_until'])
const permissionNames = new Map(
  permissionCodeContract.codes.map((item) => [
    item.code,
    item.description.replace('模組', '功能'),
  ]),
)
const UUID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i

// reason 是自由文字的事件：Admin 移出、降級或移交經理時填寫的原因，
// 以及審核者退回範本建議時填寫的退回原因。
// 其他事件的 reason 是內部代碼（如套用規則），不認得就隱藏，不外露。
const FREE_TEXT_REASON_EVENTS = new Set([
  'project.closed',
  'project.archived',
  'project.restored',
  'project_member.roles_changed',
  'project_member.removed',
  'project.manager_transferred',
  'template_suggestion.returned',
])

type Lookup = {
  roleName?: (id: string) => string | null
  userName: (id: string) => string | null
  projectName: (id: string) => string | null
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return value == null ? {} : { status: value }
}

/**
 * 只攤平更正事件的 `values`（例如 `values.comment`），差異表才能逐欄
 * 比對。其他巢狀物件（例如照片標示的 `labels.location`）不攤平：
 * 內層鍵名和別的事件欄位同名時會被誤標成別的意思（辦公地點等）。
 * `inspection_points` 另有專屬摘要。
 */
const FLATTENED_OBJECTS = new Set(['values'])

function flatten(value: Record<string, unknown>): Record<string, unknown> {
  const flat: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (
      FLATTENED_OBJECTS.has(key) &&
      item &&
      typeof item === 'object' &&
      !Array.isArray(item)
    ) {
      for (const [inner, innerValue] of Object.entries(item)) {
        flat[`${key}.${inner}`] = innerValue
      }
    } else {
      flat[key] = item
    }
  }
  return flat
}

/** 攤平後的鍵取最內層當欄位名；實測欄位的鍵帶識別碼，統一成 measurement。 */
function leafField(key: string): string {
  const leaf = key.includes('.') ? key.slice(key.indexOf('.') + 1) : key
  return leaf.startsWith('measurement:') ? 'measurement' : leaf
}

// 把值轉成固定寫法再比較：物件鍵依字母排序，內容相同但鍵順序不同
// 的值視為沒有變動，不會被誤列成差異。
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

/**
 * 把紀錄中的欄位值轉成白話文字；回傳 `null` 表示這個值不該顯示
 * （查不到名稱的識別碼、不認得的代碼）。原始 UUID 與識別碼一律不外露
 * （ALG-R22），寧可省略該欄也不猜。
 */
function readable(
  value: unknown,
  field: string,
  lookup: Lookup,
  eventType?: string,
): string | null {
  // 連帶變動清單（例如重新啟用時降為工程師的專案）沒有內容時整欄不列，
  // 不要每次都顯示「未設定 → 無」。專案以名稱呈現，查不到的不外露。
  if (OPTIONAL_LIST_FIELDS.has(field)) {
    if (!Array.isArray(value) || value.length === 0) return null
    if (field === 'cleared_task_ids') return `${value.length} 項`
    if (field.endsWith('project_ids')) {
      const names = value
        .map((id) => (typeof id === 'string' ? lookup.projectName(id) : null))
        .filter((name): name is string => Boolean(name))
      return names.length ? names.join('、') : null
    }
  }
  // 管理權：後端寫已授權 key 的排序清單（["people","templates"]）；也接受
  // {key: 布林} 的寫法。認得的項目列白話名稱，空的顯示「無」。
  if (field === 'management_rights') {
    const granted = Array.isArray(value)
      ? value
      : Object.entries(record(value))
          .filter(([, enabled]) => enabled === true)
          .map(([key]) => key)
    const rights = Object.keys(MANAGEMENT_RIGHT_LABELS)
      .filter((key) => granted.includes(key))
      .map((key) => MANAGEMENT_RIGHT_LABELS[key])
    return rights.length ? rights.join('、') : '無'
  }
  // 權限改制轉換：{專案識別: 固定角色或 null}；專案以名稱呈現，
  // 查不到名稱的不外露，沒有角色顯示「無」。
  if (field === 'project_roles') {
    const parts = Object.entries(record(value))
      .map(([id, role]) => {
        const name = lookup.projectName(id)
        if (!name) return null
        const label = typeof role === 'string' ? VALUE_LABELS[role] : null
        return `${name}：${label ?? '無'}`
      })
      .filter((part): part is string => part !== null)
    return parts.length ? parts.join('、') : null
  }
  // items 是 {項目編號: 名稱}：編號不外露，只列名稱。
  if (field === 'items' && value && typeof value === 'object') {
    const names = Object.values(record(value)).filter(
      (name): name is string => typeof name === 'string' && name !== '',
    )
    return names.length ? names.join('、') : '無'
  }
  // 稽核只保存樣板識別碼，摘要說明設定狀態，不外露 UUID。
  if (field === 'default_template_id') {
    return value == null ? '使用內建樣板' : '已指定樣板'
  }
  if (value == null) return isIdField(field) ? null : '未設定'
  if (field === 'inspection_points') {
    const items = Array.isArray(value) ? value : record(value).items
    return Array.isArray(items) ? `${items.length} 項` : null
  }
  if (typeof value === 'boolean') {
    return field === 'is_active'
      ? value
        ? '啟用'
        : '停用'
      : value
        ? '是'
        : '否'
  }
  if (typeof value === 'number') {
    return field === 'photo_count' ? `${value} 張` : String(value)
  }
  if (Array.isArray(value)) {
    const items = value
      .map((item) => readable(item, field, lookup, eventType))
      .filter((item): item is string => Boolean(item))
    return items.length ? items.join('、') : value.length ? null : '無'
  }
  if (typeof value !== 'string') return null
  if (['response', 'reply_channel', 'voided_kind'].includes(field)) {
    const labels: Record<string, string> = {
      ACCEPTED: '接受',
      REJECTED: '退回',
      PHONE: '電話',
      EMAIL: '電子郵件',
      MESSAGE: '通訊訊息',
      IN_PERSON: '當面',
      SENT: '送出',
      OWNER_ACCEPTED: '業主接受',
      OWNER_REJECTED: '業主退回',
      PAPER_RETURNED: '紙本退回',
      PRINT_READY: '可列印',
    }
    return labels[value] ?? null
  }
  // P3 起沒有自訂角色；舊事件的角色識別碼只保留歷史，不再能查到名稱。
  if (field === 'role_ids') {
    return lookup.roleName?.(value) ?? '舊制角色'
  }
  // assigned_by 是指定經理的操作者，同樣是帳號識別碼，只顯示查得到的姓名。
  if (field.endsWith('user_id') || field === 'assigned_by') {
    return lookup.userName(value)
  }
  if (field === 'project_id') return lookup.projectName(value)
  if (isIdField(field) || UUID.test(value)) {
    return null
  }
  if (field.endsWith('permission_codes') || field === 'permission_code') {
    return permissionNames.get(value) ?? null
  }
  if (DATETIME_FIELDS.has(field)) {
    const time = new Date(value)
    return Number.isNaN(time.getTime()) ? null : time.toLocaleString('zh-TW')
  }
  if (field === 'source_type') return SOURCE_TYPE_LABELS[value] ?? null
  if (field === 'status' && eventType?.startsWith('inspection_task.')) {
    return INSPECTION_TASK_STATUS_LABELS[value] ?? VALUE_LABELS[value] ?? null
  }
  if (field === 'status' && eventType?.startsWith('template_suggestion.')) {
    return SUGGESTION_STATUS_LABELS[value] ?? null
  }
  // reason 在拒絕事件是代碼、在 Admin 降級、移出或移交經理時是自由文字
  // 原因（長度已由 API 限制 500 字）：認得的代碼轉白話；只有上述四種
  // 事件才原樣顯示自由文字，其他事件不認得就隱藏。
  if (field === 'reason') {
    if (VALUE_LABELS[value]) return VALUE_LABELS[value]
    return eventType && FREE_TEXT_REASON_EVENTS.has(eventType) ? value : null
  }
  if (
    [
      'module',
      'source',
      'status',
      'state',
      'outcome',
      'company_role',
      'role',
      'from_role',
      'to_role',
      'previous_role',
    ].includes(field) ||
    field.endsWith('_delegated_modules')
  ) {
    return VALUE_LABELS[value] ?? null
  }
  return value || '未設定'
}

/**
 * T13：差異表只列變動欄位；新增／刪除保留白話內容，不露原始識別碼。
 *
 * `before` 為空是新增事件、`after` 為空是刪除事件（ALG-R09），這兩種
 * 改列單欄清單而不是改前改後對照。密碼事件不顯示任何欄位內容，只說
 * 明是設定臨時密碼還是變更密碼（ALG-R22、ALG-R08）。
 */
export function AuditChanges({
  before,
  after,
  lookup,
  eventType,
}: {
  eventType?: string
  before: unknown
  after: unknown
  lookup: Lookup
}) {
  if (eventType === 'user.password_set') {
    return (
      <p role="status">
        {record(after).is_temporary === false
          ? '已變更密碼（不記錄密碼內容）'
          : before == null && record(after).is_temporary === true
            ? '已設定臨時密碼（不記錄密碼內容）'
            : '已重設臨時密碼（不記錄密碼內容）'}
      </p>
    )
  }
  const previous = flatten(record(before))
  const current = flatten(record(after))
  // 稽核保存當時名稱；不查現在的公司主檔，避免改名後覆蓋歷史。
  if (eventType === 'project.updated') {
    for (const [role] of RELATED_COMPANY_ROLES) {
      previous[`company_names.${role}`] = record(previous.company_names)[role]
      current[`company_names.${role}`] = record(current.company_names)[role]
    }
  }
  const keys = [
    ...new Set([...Object.keys(previous), ...Object.keys(current)]),
  ]
  const rows = keys
    .filter(
      (key) =>
        (key.startsWith('company_names.') ||
          (key !== 'company_revision' && FIELD_LABELS[leafField(key)])) &&
        canonical(previous[key]) !== canonical(current[key]),
    )
    .map((key) => ({
      key,
      label: key.startsWith('company_names.')
        ? (RELATED_COMPANY_ROLES.find(
            ([role]) => key === `company_names.${role}`,
          )?.[1] ?? '公司')
        : eventType === 'template_suggestion.returned' &&
            leafField(key) === 'reason'
          ? '退回原因'
          : FIELD_LABELS[leafField(key)],
      before: readable(previous[key], leafField(key), lookup, eventType),
      after: readable(current[key], leafField(key), lookup, eventType),
    }))
    .filter((row) => row.before !== null || row.after !== null)
  // 一次更正多個實測欄位時，同名「實測值」分不出是哪一項，依序編號。
  const measurementRows = rows.filter((row) => row.label === '實測值')
  if (measurementRows.length > 1) {
    measurementRows.forEach((row, index) => {
      row.label = `實測值 ${index + 1}`
    })
  }
  // 只換照片檔時 values 只有雜湊與大小（技術欄位，不顯示），補一句白話。
  const photoReplaced =
    rows.length === 0 &&
    eventType === 'inspection_task.corrected' &&
    canonical(previous['values.sha256']) !==
      canonical(current['values.sha256'])
  const creation = before == null
  const deletion = after == null
  return (
    <section className="audit-entry-changes" aria-label="改了什麼">
      <h3>{creation ? '新增內容' : deletion ? '刪除前內容' : '改了什麼'}</h3>
      {rows.length === 0 ? (
        <p>
          {photoReplaced ? '已更換照片檔案。' : '這次沒有可顯示的欄位變更。'}
        </p>
      ) : creation || deletion ? (
        <dl className="audit-summary-fields">
          {rows
            .filter((row) => (creation ? row.after : row.before) !== null)
            .map((row) => (
              <div key={row.key}>
                <dt>{row.label}</dt>
                <dd>{creation ? row.after : row.before}</dd>
              </div>
            ))}
        </dl>
      ) : (
        <table className="audit-diff">
          <thead>
            <tr>
              <th>欄位</th>
              <th>改前</th>
              <th>改後</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td data-label="改前">{row.before ?? '—'}</td>
                <td data-label="改後">{row.after ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
