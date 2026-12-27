import { matchPath } from 'react-router'

import { PAGE_TITLES, TERMS } from './terms'

export type RoutePermission =
  | 'public'
  | 'authenticated'
  | 'admin-only'
  | 'people-management'
  | 'project-list-access'
  | 'dashboard-access'
  | 'project-create-access'
  | 'template-library-access'
  | 'template-management'
  | 'project-access'
  | 'project-template-access'
  | 'field-task-access'

export type ProductRoute = {
  path: string
  title: string
  permission: RoutePermission
}

/** 全站產品路由與進入頁面所需的權限。 */
export const ROUTES = {
  home: {
    path: '/',
    title: PAGE_TITLES.home,
    permission: 'public',
  },
  login: {
    path: '/login',
    title: PAGE_TITLES.login,
    permission: 'public',
  },
  setup: {
    path: '/setup',
    title: PAGE_TITLES.setup,
    permission: 'public',
  },
  // AUT-R57～R64：郵件連結開啟的頁面。公開頁不被未登入導頁攔走；
  // 變更信箱與變更密碼必須是本人登入後才能完成。
  forgotPassword: {
    path: '/forgot-password',
    title: PAGE_TITLES.forgotPassword,
    permission: 'public',
  },
  resetPassword: {
    path: '/reset-password',
    title: PAGE_TITLES.resetPassword,
    permission: 'public',
  },
  verifyEmail: {
    path: '/verify-email',
    title: PAGE_TITLES.verifyEmail,
    permission: 'public',
  },
  acceptInvitation: {
    path: '/accept-invitation',
    title: PAGE_TITLES.acceptInvitation,
    permission: 'public',
  },
  confirmEmailChange: {
    path: '/confirm-email-change',
    title: PAGE_TITLES.confirmEmailChange,
    permission: 'authenticated',
  },
  confirmPasswordChange: {
    path: '/confirm-password-change',
    title: PAGE_TITLES.confirmPasswordChange,
    permission: 'authenticated',
  },
  // SUP-R01：支援頁、手冊與 Q&A 不需登入，由 `OptionalSession` 外殼
  // 辨識身分，不導向登入、首次設定或改密碼。
  support: {
    path: '/support',
    title: PAGE_TITLES.support,
    permission: 'public',
  },
  supportManual: {
    path: '/support/manual',
    title: PAGE_TITLES.supportManual,
    permission: 'public',
  },
  supportManualPage: {
    path: '/support/manual/:slug',
    title: PAGE_TITLES.supportManual,
    permission: 'public',
  },
  supportFaq: {
    path: '/support/faq',
    title: PAGE_TITLES.supportFaq,
    permission: 'public',
  },
  supportFaqItem: {
    path: '/support/faq/:id',
    title: PAGE_TITLES.supportFaq,
    permission: 'public',
  },
  settings: {
    path: '/settings',
    title: PAGE_TITLES.personalSettings,
    permission: 'authenticated',
  },
  welcome: {
    path: '/welcome',
    title: PAGE_TITLES.welcome,
    permission: 'authenticated',
  },
  adminShell: {
    path: '/*',
    title: PAGE_TITLES.admin,
    permission: 'authenticated',
  },
  adminIndex: {
    path: '/accounts',
    title: PAGE_TITLES.account,
    permission: 'people-management',
  },
  adminAccountNew: {
    path: '/accounts/new',
    title: PAGE_TITLES.personNew,
    permission: 'people-management',
  },
  adminPeople: {
    path: '/accounts/:personId?',
    title: PAGE_TITLES.account,
    permission: 'people-management',
  },
  adminCompanies: {
    path: '/companies',
    title: PAGE_TITLES.company,
    permission: 'people-management',
  },
  // ADM-R55：公司單欄改名留詳情。
  adminCompanyNew: {
    path: '/companies/new',
    title: '新增公司',
    permission: 'people-management',
  },
  adminCompanyDetail: {
    path: '/companies/:companyId',
    title: '公司詳情',
    permission: 'people-management',
  },
  adminProjects: {
    path: '/projects',
    title: PAGE_TITLES.projects,
    permission: 'project-list-access',
  },
  projectListManage: {
    path: '/projects/manage',
    title: '專案管理',
    permission: 'project-list-access',
  },
  projectNew: {
    path: '/projects/new',
    title: PAGE_TITLES.projectNew,
    permission: 'project-create-access',
  },
  dashboard: {
    path: '/overview/*',
    title: PAGE_TITLES.overview,
    permission: 'dashboard-access',
  },
  dashboardIndex: {
    path: '/overview',
    title: PAGE_TITLES.overview,
    permission: 'dashboard-access',
  },
  // SHT-R95：舊 `/overview/projects/:id/tasks*` 移除、不轉址。
  dashboardTasks: {
    path: '/overview/projects/:projectId/sheets',
    title: PAGE_TITLES.overview,
    permission: 'dashboard-access',
  },
  dashboardTask: {
    path: '/overview/projects/:projectId/sheets/:sheetId',
    title: PAGE_TITLES.projectTask,
    permission: 'dashboard-access',
  },
  adminAuditLogs: {
    path: '/logs',
    title: PAGE_TITLES.records,
    permission: 'admin-only',
  },
  adminTemplates: {
    path: '/templates',
    title: PAGE_TITLES.templates,
    permission: 'template-library-access',
  },
  reportTemplates: {
    path: '/templates/report',
    title: '報告樣板',
    permission: 'template-library-access',
  },
  reportTemplateDetail: {
    path: '/templates/report/*',
    title: '報告樣板',
    permission: 'template-library-access',
  },
  // TPL-R34：審核清單在範本管理頁之下；個人清單在 `/settings` 之下。
  // 兩者都只有子頁面，不新增全域導覽項目。
  reviewSuggestions: {
    path: '/templates/suggestions/*',
    title: PAGE_TITLES.templateSuggestions,
    permission: 'template-management',
  },
  mySuggestions: {
    path: '/settings/template-suggestions/*',
    title: PAGE_TITLES.mySuggestions,
    permission: 'authenticated',
  },
  projectIntakeQuantities: {
    path: '/projects/:projectId/intake-quantities',
    title: '進貨數量統計',
    permission: 'project-access',
  },
  projectHome: {
    path: '/projects/:projectId',
    title: PAGE_TITLES.projectHome,
    permission: 'project-access',
  },
  projectEdit: {
    path: '/projects/:projectId/edit',
    title: PAGE_TITLES.projectEdit,
    permission: 'project-access',
  },
  // ADM-R52：成員新增、角色修改與分區新增都有直接網址。
  projectMembers: {
    path: '/projects/:projectId/members',
    title: PAGE_TITLES.projectMembers,
    permission: 'project-access',
  },
  projectMemberNew: {
    path: '/projects/:projectId/members/new',
    title: PAGE_TITLES.projectMemberNew,
    permission: 'project-access',
  },
  projectMemberEdit: {
    path: '/projects/:projectId/members/:userId/edit',
    title: PAGE_TITLES.projectMemberEdit,
    permission: 'project-access',
  },
  // 專案內路由（SHT 路由表）：頁籤依序為概況、查驗單、檢查表、報告、成員。
  // 檢查表。靜態段須排在 :checklistId 之前比對。
  projectItems: {
    path: '/projects/:projectId/checklists',
    title: PAGE_TITLES.projectItems,
    permission: 'project-access',
  },
  projectItemNew: {
    path: '/projects/:projectId/checklists/new',
    title: PAGE_TITLES.projectItemNew,
    permission: 'project-access',
  },
  projectInspectionTemplates: {
    path: '/projects/:projectId/checklists/library',
    title: PAGE_TITLES.projectItemLibrary,
    permission: 'project-template-access',
  },
  projectItemChange: {
    path: '/projects/:projectId/checklists/:checklistId',
    title: PAGE_TITLES.projectItemChange,
    permission: 'project-access',
  },
  // 位置與批次：放在概況內「管理」，不是頁籤。
  projectBatches: {
    path: '/projects/:projectId/batches',
    title: '批次管理',
    permission: 'project-access',
  },
  projectZones: {
    path: '/projects/:projectId/zones',
    title: PAGE_TITLES.projectZones,
    permission: 'project-access',
  },
  projectZoneNew: {
    path: '/projects/:projectId/zones/new',
    title: PAGE_TITLES.projectZoneNew,
    permission: 'project-access',
  },
  // 查驗單。`/sheets/planning*` 是【暫存程式】：現有「計畫與任務」頁在新頁
  // 取代前的過渡位置，由 T6（改占位頁）與 T24（開單頁、刪 planning/*）
  // 移除；靜態段須排在 :sheetId 之前比對。
  projectPlanning: {
    path: '/projects/:projectId/sheets/planning',
    title: PAGE_TITLES.projectPlanning,
    permission: 'project-access',
  },
  projectPlanNew: {
    path: '/projects/:projectId/sheets/planning/new',
    title: '新增查核計畫',
    permission: 'project-access',
  },
  projectPlan: {
    path: '/projects/:projectId/sheets/planning/:planId',
    title: '計畫詳情',
    permission: 'project-access',
  },
  projectTaskNew: {
    path: '/projects/:projectId/sheets/planning/:planId/tasks/new',
    title: '新增查驗單',
    permission: 'project-access',
  },
  projectTask: {
    path: '/projects/:projectId/sheets/planning/:planId/tasks/:taskId',
    title: PAGE_TITLES.projectTask,
    permission: 'project-access',
  },
  projectTaskEdit: {
    path: '/projects/:projectId/sheets/planning/:planId/tasks/:taskId/edit',
    title: '修改查驗單',
    permission: 'project-access',
  },
  projectSheetNew: {
    path: '/projects/:projectId/sheets/new',
    title: TERMS.open,
    permission: 'project-access',
  },
  projectSheetsMany: {
    path: '/projects/:projectId/sheets/new/many',
    title: '一次開多張',
    permission: 'project-access',
  },
  projectProgress: {
    path: '/projects/:projectId/sheets',
    title: PAGE_TITLES.projectProgress,
    permission: 'project-access',
  },
  projectSheetPhotos: {
    path: '/projects/:projectId/sheets/:sheetId/photos',
    title: PAGE_TITLES.projectTask,
    permission: 'project-access',
  },
  projectSheetDeficiencies: {
    path: '/projects/:projectId/sheets/:sheetId/deficiencies',
    title: PAGE_TITLES.projectTask,
    permission: 'project-access',
  },
  projectSheetLog: {
    path: '/projects/:projectId/sheets/:sheetId/log',
    title: PAGE_TITLES.projectTask,
    permission: 'project-access',
  },
  projectProgressTask: {
    path: '/projects/:projectId/sheets/:sheetId',
    title: PAGE_TITLES.projectTask,
    permission: 'project-access',
  },
  // 報告。新增、詳情、版次頁由 report-delivery 掛載。
  projectReports: {
    path: '/projects/:projectId/reports',
    title: PAGE_TITLES.projectReports,
    permission: 'project-access',
  },
  // 現場（查核人員）。路徑群組依 FUI-R14：清單、單頁（含分頁）、逐項
  // 填寫、完成前檢視。
  fieldShell: {
    path: '/sheets/*',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },
  fieldTasks: {
    path: '/sheets',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },
  fieldSheetDeficiencies: {
    path: '/sheets/:id/deficiencies',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },

  fieldSheetPhotos: {
    path: '/sheets/:id/photos',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },
  fieldTask: {
    path: '/sheets/:id',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },
  fieldSheetFill: {
    path: '/sheets/:id/fill/:pointId',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },
  fieldSheetReview: {
    path: '/sheets/:id/review',
    title: PAGE_TITLES.tasks,
    permission: 'field-task-access',
  },
} as const satisfies Record<string, ProductRoute>

/**
 * v0.8.0 完整路由表中「頁面還沒掛上」的部分（SHT 路由表）。它們尚未註冊到
 * 任何 `<Route>`，直接輸入網址仍是找不到頁面；負責各頁的任務掛上頁面時，
 * 把該筆移進 `ROUTES` 與 `ACCESS_ROUTES`（`routes.test.ts` 要求 `ROUTES`
 * 與實際註冊的頁面一致，所以不能先放進 `ROUTES`）。路徑在這裡先定案，
 * 各任務與測試引用同一份，不各寫各的。
 */
export const PLANNED_ROUTES = {
  projectSheetEdit: {
    path: '/projects/:projectId/sheets/:sheetId/edit',
    title: '修改查驗單',
    permission: 'project-access',
  },
  projectReportNew: {
    path: '/projects/:projectId/reports/new',
    title: '新增報告',
    permission: 'project-access',
  },
  projectReport: {
    path: '/projects/:projectId/reports/:reportId',
    title: PAGE_TITLES.projectReports,
    permission: 'project-access',
  },
  projectReportHistory: {
    path: '/projects/:projectId/reports/:reportId/history',
    title: '版次與更正紀錄',
    permission: 'project-access',
  },
} as const satisfies Record<string, ProductRoute>

/** 路由權限判斷需要的使用者存取摘要。 */
export type RouteAccessUser = {
  is_admin: boolean
  management_rights?: {
    people: boolean
    all_projects: boolean
    templates: boolean
  }
  can_inspect_tasks?: boolean
  can_create_project?: boolean
  has_project_access?: boolean
  can_browse_templates?: boolean
  can_manage_template_library?: boolean
  /** 本人在所有專案持有的固定角色鍵（DOM-R19）。 */
  project_roles?: readonly string[]
}

/** 本人是否在任一專案擔任專案經理（登入落點用，ADM-R23）。 */
export function isProjectManager(
  user: Pick<RouteAccessUser, 'project_roles'>,
): boolean {
  return user.project_roles?.includes('manager') === true
}

/** Admin 或持有 P2 people 管理權的人可管理人員與公司。 */
export function canManagePeople(
  user: Pick<RouteAccessUser, 'is_admin' | 'management_rights'>,
): boolean {
  return user.is_admin || user.management_rights?.people === true
}

/** TPL-R09／A2：導覽與讀取權分開，查閱／查核仍可由深連結讀取。 */
export function showTemplatesNavigation(user: RouteAccessUser): boolean {
  return Boolean(
    user.is_admin ||
    user.can_manage_template_library ||
    user.project_roles?.some((role) => ['engineer', 'manager'].includes(role)),
  )
}

/** 依路由宣告的權限類別判斷是否可進入；資料 API 仍是最終授權。 */
export function canAccessRoute(
  user: RouteAccessUser,
  route: ProductRoute,
): boolean {
  switch (route.permission) {
    case 'public':
    case 'authenticated':
      return true
    case 'admin-only':
      return user.is_admin
    case 'people-management':
      return canManagePeople(user)
    case 'project-list-access':
      return Boolean(
        user.is_admin || user.has_project_access || user.can_create_project,
      )
    case 'project-create-access':
      return Boolean(user.is_admin || user.can_create_project)
    case 'dashboard-access':
      return user.is_admin || user.management_rights?.all_projects === true
    case 'template-library-access':
      return Boolean(
        user.is_admin ||
        user.can_browse_templates ||
        user.can_manage_template_library,
      )
    case 'template-management':
      return Boolean(user.is_admin || user.can_manage_template_library)
    case 'project-access':
      return Boolean(user.is_admin || user.has_project_access)
    case 'project-template-access':
      return Boolean(
        user.is_admin ||
        user.has_project_access ||
        user.can_browse_templates ||
        user.can_manage_template_library,
      )
    case 'field-task-access':
      return Boolean(user.is_admin || user.can_inspect_tasks)
  }
  return false
}

const ACCESS_ROUTES: Array<{ route: ProductRoute; end: boolean }> = [
  { route: ROUTES.home, end: true },
  { route: ROUTES.login, end: true },
  { route: ROUTES.setup, end: true },
  { route: ROUTES.forgotPassword, end: true },
  { route: ROUTES.resetPassword, end: true },
  { route: ROUTES.verifyEmail, end: true },
  { route: ROUTES.acceptInvitation, end: true },
  { route: ROUTES.confirmEmailChange, end: true },
  { route: ROUTES.confirmPasswordChange, end: true },
  { route: ROUTES.supportManualPage, end: true },
  { route: ROUTES.supportManual, end: true },
  { route: ROUTES.supportFaqItem, end: true },
  { route: ROUTES.supportFaq, end: true },
  { route: ROUTES.support, end: true },
  { route: ROUTES.mySuggestions, end: false },
  { route: ROUTES.welcome, end: true },
  { route: ROUTES.settings, end: false },
  { route: ROUTES.dashboardTask, end: true },
  { route: ROUTES.dashboardTasks, end: true },
  { route: ROUTES.dashboardIndex, end: true },
  { route: ROUTES.dashboard, end: false },
  { route: ROUTES.adminAccountNew, end: true },
  { route: ROUTES.adminPeople, end: false },
  { route: ROUTES.adminCompanyNew, end: true },
  { route: ROUTES.adminCompanyDetail, end: true },
  { route: ROUTES.adminCompanies, end: false },
  { route: ROUTES.adminAuditLogs, end: false },
  // 靜態段先於動態段：`new`、`library`、`planning` 先於 :id 類路由。
  { route: ROUTES.projectInspectionTemplates, end: true },
  { route: ROUTES.projectItemNew, end: true },
  { route: ROUTES.projectTaskEdit, end: true },
  { route: ROUTES.projectTaskNew, end: true },
  { route: ROUTES.projectTask, end: true },
  { route: ROUTES.projectPlanNew, end: true },
  { route: ROUTES.projectPlan, end: true },
  { route: ROUTES.projectPlanning, end: true },
  { route: ROUTES.projectSheetPhotos, end: true },
  { route: ROUTES.projectSheetDeficiencies, end: true },
  { route: ROUTES.projectSheetLog, end: true },
  { route: ROUTES.projectSheetNew, end: true },
  { route: ROUTES.projectSheetsMany, end: true },
  { route: ROUTES.projectProgressTask, end: true },
  { route: ROUTES.projectProgress, end: true },
  { route: ROUTES.projectReports, end: true },
  { route: ROUTES.projectItemChange, end: true },
  { route: ROUTES.projectItems, end: true },
  { route: ROUTES.projectMemberEdit, end: true },
  { route: ROUTES.projectEdit, end: true },
  { route: ROUTES.projectMemberNew, end: true },
  { route: ROUTES.projectBatches, end: true },
  { route: ROUTES.projectZones, end: true },
  { route: ROUTES.projectZoneNew, end: true },
  { route: ROUTES.projectMembers, end: true },
  { route: ROUTES.projectNew, end: true },
  { route: ROUTES.projectListManage, end: true },
  { route: ROUTES.projectIntakeQuantities, end: true },
  { route: ROUTES.projectHome, end: true },
  { route: ROUTES.adminProjects, end: true },
  { route: ROUTES.reviewSuggestions, end: false },
  { route: ROUTES.reportTemplates, end: true },
  { route: ROUTES.reportTemplateDetail, end: false },
  { route: ROUTES.adminTemplates, end: true },
  { route: ROUTES.fieldSheetFill, end: true },
  { route: ROUTES.fieldSheetReview, end: true },
  { route: ROUTES.fieldSheetPhotos, end: true },
  { route: ROUTES.fieldSheetDeficiencies, end: true },
  { route: ROUTES.fieldTask, end: true },
  { route: ROUTES.fieldTasks, end: true },
  { route: ROUTES.fieldShell, end: false },
]

/** 依宣告的頁面路由尋找路徑對應權限；外殼萬用路由不參與比對。 */
export function routeForPath(pathname: string): ProductRoute | undefined {
  return ACCESS_ROUTES.find(({ route, end }) =>
    matchPath({ path: route.path, end }, pathname),
  )?.route
}

/** 將全站路徑轉成外殼內使用的相對路徑。 */
export function nestedRoutePath(
  route: ProductRoute,
  parent: ProductRoute,
): string {
  const prefix = parent.path.replace(/\/\*$/, '').replace(/\/$/, '')
  if (!route.path.startsWith(`${prefix}/`)) {
    throw new Error(`Route ${route.path} is outside ${parent.path}`)
  }
  return route.path.slice(prefix.length + 1)
}

/** 以參數填入產品路徑，並編碼每個動態識別值。 */
export function routePath(
  route: ProductRoute,
  params: Record<string, string>,
): string {
  return Object.entries(params).reduce((path, [name, value]) => {
    const encodedValue = encodeURIComponent(value)
    return path
      .replace(`:${name}?`, encodedValue)
      .replace(`:${name}`, encodedValue)
  }, route.path)
}
