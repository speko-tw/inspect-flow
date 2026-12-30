/**
 * 導覽名稱與畫面標題的單一來源，
 * 避免相同用語在入口間分歧。
 */
export const NAV_LABELS = {
  tasks: '我的查驗單',
  projects: '我的專案',
  overview: '全部專案',
  templates: '檢查表範本',
  people: '人員與公司',
  records: '操作紀錄',
  management: '管理',
  account: '人員',
  company: '公司',
  settings: '設定',
  support: '支援',
  logout: '登出',
} as const

/** 各主要頁面的完整標題，供路由、頁面與導覽共用。 */
export const PAGE_TITLES = {
  home: '首頁',
  welcome: '歡迎使用',
  login: '登入',
  forgotPassword: '忘記密碼',
  resetPassword: '設定新密碼',
  verifyEmail: '驗證信箱',
  acceptInvitation: '接受邀請',
  confirmEmailChange: '確認變更登入信箱',
  confirmPasswordChange: '確認變更密碼',
  setup: '初始設定',
  admin: '管理',
  tasks: '我的查驗單',
  projects: '我的專案',
  myProjects: '我的專案',
  overview: '全部專案',
  templates: '檢查表範本',
  templateSuggestions: '範本建議審核',
  mySuggestions: '我的範本建議',
  account: '人員',
  personNew: '新增人員',
  company: '公司',
  projectRoles: '專案角色',
  records: '操作紀錄',
  personalSettings: '個人設定',
  support: '支援',
  supportManual: '操作手冊',
  supportFaq: '常見問題 Q&A',
  projectHome: '概況',
  projectNew: '新增專案',
  projectEdit: '修改專案',
  projectMembers: '成員',
  projectMemberNew: '加入成員',
  projectMemberEdit: '修改成員角色',
  projectItems: '檢查表',
  projectZones: '位置',
  projectZoneNew: '新增位置',
  projectProgress: '查驗單',
  projectReports: '報告',
  projectTask: '查驗單詳情',
  projectItemNew: '新增檢查表',
  projectItemChange: '修改檢查表',
  projectItemLibrary: '從檢查表範本加入',
} as const

/** 人員管理頁面使用的共用名稱。 */
export const ACCOUNT_LABEL = PAGE_TITLES.account

export type LandingLabelKey =
  | 'account'
  | 'projects'
  | 'overview'
  | 'templates'
  | 'people'
  | 'records'
  | 'welcome'
  | 'settings'
  | 'tasks'

const LANDING_LABELS: Record<LandingLabelKey, string> = {
  account: PAGE_TITLES.account,
  projects: PAGE_TITLES.projects,
  overview: PAGE_TITLES.overview,
  templates: PAGE_TITLES.templates,
  people: NAV_LABELS.people,
  records: NAV_LABELS.records,
  welcome: PAGE_TITLES.welcome,
  settings: PAGE_TITLES.personalSettings,
  tasks: PAGE_TITLES.tasks,
}

/** 取得登入落點連結使用的白話名稱。 */
export function landingLabel(key: LandingLabelKey): string {
  return LANDING_LABELS[key]
}

/** UDS-R10：外觀選項沿用白話名稱，不把技術值當作畫面文字。 */
export const APPEARANCE_LABELS = {
  system: '跟隨裝置（預設）',
  light: '淺色',
  dark: '深色',
} as const

/** #908：在「範本」裡省略重複詞，頁外仍用完整領域名稱。 */
export const TEMPLATE_TAB_LABELS = {
  items: '檢查表範本',
  reports: '報告樣板',
  suggestions: '範本建議',
} as const

/**
 * SHT-R91：查驗單相關名詞的單一來源（名詞常數表）。畫面字串一律引用
 * 這裡的鍵，不在各頁散寫；舊稱「任務」「查核項目」「查核項次」
 * 「分區」「取消任務」不再出現在畫面。
 */
export const TERMS = {
  sheet: '查驗單',
  checklist: '檢查表',
  item: '檢查項目',
  itemName: '分項名稱',
  loc: '檢查位置',
  locShort: '位置',
  open: '開查驗單',
  void: '作廢',
  del: '刪除',
  disable: '停用',
  restore: '恢復',
  system: '系統',
  type: '類型',
  phase: '時機',
  batch: '批次',
  report: '報告',
  issue: '核發',
  mySheets: '我的查驗單',
  library: '檢查表範本',
  reportTemplate: '報告樣板',
  roleManager: '專案經理（工地經理）',
  /** 按鈕用詞例外：建立並派出不跳確認框（SHT-R97）。 */
  btnCreateDispatch: '建立並派出',
  /** 按鈕用詞例外：完成的確認鈕固定「確認完成」。 */
  btnConfirmDone: '確認完成',
} as const

/** SHT-R89：專案頁籤依序為概況、查驗單、檢查表、報告、成員。 */
export const PROJECT_TAB_LABELS = {
  home: PAGE_TITLES.projectHome,
  sheets: PAGE_TITLES.projectProgress,
  checklists: PAGE_TITLES.projectItems,
  reports: PAGE_TITLES.projectReports,
  members: PAGE_TITLES.projectMembers,
} as const

/** SHT-R90：專案角色的畫面名稱；權限仍是四層逐層包含。 */
export const ROLE_LABELS = {
  viewer: '專案查閱人員',
  inspector: '專案查核人員',
  engineer: '專案工程師',
  manager: TERMS.roleManager,
} as const

export type ProjectRoleKey = keyof typeof ROLE_LABELS

/** 取本人在所有專案中最高的角色名稱；沒有專案角色時回傳 null。 */
export function highestRoleLabel(
  roles: readonly string[] | undefined,
): string | null {
  for (const key of ['manager', 'engineer', 'inspector', 'viewer'] as const) {
    if (roles?.includes(key)) return ROLE_LABELS[key]
  }
  return null
}

/**
 * #1305 共用詞庫（UDS-R25）：同一件事一個說法。按鈕與連結文字引用這裡，
 * 不在各頁散寫；`scripts/check-button-copy.mjs` 的 LEGACY_COPY 列出舊詞，
 * 既有頁面依基準檔逐步遷移，新增的不得再用舊詞。
 */
export const BUTTON_COPY = {
  handleDeficiency: '處理缺失',
  /** 缺失已是「已改善」時，卡片上的入口：不再叫「處理」，避免像沒處理完。 */
  registerAgain: '再登記一次',
  viewDeficiency: '看缺失',
  saveAndLeave: '暫存離開',
  nextItem: '下一項',
  previousItem: '上一項',
  cancel: '取消',
  /** 返回＋上一頁名稱，例如 `backTo('我的查驗單')`。 */
  backTo: (parentName: string) => `返回${parentName}`,
} as const
