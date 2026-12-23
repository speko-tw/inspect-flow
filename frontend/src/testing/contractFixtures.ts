// 依後端實際回應形狀建立的測試資料（RG-M22）。共用契約位於
// `auth/fixtures/` 與 `admin/audit-log/fixtures/`；後端 API 測試
// 驗證真實回應，這裡的測試驗證模擬資料沒有多欄或缺欄。

import type { CurrentUser } from '../auth/api'
import type { MyProject } from '../admin/projects/api'
import type {
  AuditLogEntry,
  AuditLogOperatorPage,
  AuditLogOperatorSummary,
  AuditLogPage,
} from '../admin/audit-log/api'

export function currentUserFixture(
  overrides: Partial<CurrentUser> = {},
): CurrentUser {
  return {
    id: 'user-1',
    appearance: 'system',
    username: 'demo',
    email: 'demo@example.com',
    email_verified: false,
    pending_email: null,
    email_verification_prompt: false,
    name_en: null,
    name_zh: '示範使用者',
    is_admin: false,
    management_rights: {
      people: false,
      all_projects: false,
      templates: false,
    },
    is_system: false,
    must_change_password: false,
    has_office_access: false,
    has_field_access: false,
    can_inspect_tasks:
      overrides.can_inspect_tasks ?? overrides.has_field_access ?? false,
    has_template_access: false,
    can_browse_templates:
      overrides.can_browse_templates ??
      overrides.can_manage_template_library ??
      overrides.has_template_access ??
      false,
    can_manage_template_library:
      overrides.can_manage_template_library ??
      overrides.has_template_access ??
      false,
    project_roles: [],
    can_create_project: false,
    has_project_access: false,
    company: null,
    department: null,
    location: null,
    employee_no: null,
    extension_1: null,
    extension_2: null,
    mobile: null,
    line_id: null,
    wechat_id: null,
    responsibilities: null,
    management_grants: {
      people: false,
      all_projects: false,
      templates: false,
    },
    ...overrides,
  }
}

export function myProjectFixture(
  overrides: Partial<MyProject> = {},
): MyProject {
  return {
    id: 'project-1',
    project_code: 'DEMO-1',
    lifecycle_state: 'ACTIVE',
    name: '示範工程',
    client_name: '示範業主',
    site_location: '示範工地',
    planned_start_date: null,
    planned_completion_date: null,
    role_id: null,
    role_name: null,
    has_office_access: true,
    can_apply_templates: false,
    ...overrides,
  }
}

export function auditLogEntryFixture(
  overrides: Partial<AuditLogEntry> = {},
): AuditLogEntry {
  return {
    id: '00000000-0000-0000-0000-000000000002',
    created_at: '2026-10-10T08:30:00Z',
    created_by: '00000000-0000-0000-0000-000000000001',
    actor_snapshot: '安娜．甲公司',
    project_id: '00000000-0000-0000-0000-000000000412',
    event_type: 'project_zone.created',
    entity_type: 'project_zone',
    entity_id: '00000000-0000-0000-0000-000000000100',
    before: null,
    after: { name: '一樓' },
    ...overrides,
  }
}

export function auditLogPageFixture(
  overrides: Partial<AuditLogPage> = {},
): AuditLogPage {
  return {
    items: [auditLogEntryFixture()],
    next_cursor: null,
    ...overrides,
  }
}

export function auditLogOperatorFixture(
  overrides: Partial<AuditLogOperatorSummary> = {},
): AuditLogOperatorSummary {
  return {
    actor_id: '00000000-0000-0000-0000-000000000001',
    actor_snapshot: '安娜．甲公司',
    username: 'anna',
    is_deleted: false,
    count: 3,
    last_at: '2026-10-10T08:30:00Z',
    ...overrides,
  }
}

export function auditLogOperatorPageFixture(
  overrides: Partial<AuditLogOperatorPage> = {},
): AuditLogOperatorPage {
  return {
    items: [auditLogOperatorFixture()],
    next_cursor: null,
    ...overrides,
  }
}
