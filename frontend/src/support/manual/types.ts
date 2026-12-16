// 手冊與 Q&A 的資料型別（SUP-R22、R24）。
//
// 內容是 repo 內的 Markdown，建置時轉成這些結構；渲染層只吃這些
// 結構、輸出 React 元素，不經過任何 HTML 字串。

/** 身分篩選用的角色代碼；`all` 是所有人都適用。 */
export const MANUAL_ROLES = [
  'all',
  'field',
  'office',
  'manager',
  'admin',
] as const
export type ManualRole = (typeof MANUAL_ROLES)[number]

/** 角色在畫面上的白話名稱。 */
export const ROLE_LABELS: Record<ManualRole, string> = {
  all: '所有人',
  field: '現場人員',
  office: '內業人員',
  manager: '主管',
  admin: '系統管理員',
}

/** 手冊章節（SUP-R21）：由內容檔所在的資料夾決定。 */
export const MANUAL_SECTIONS = [
  { dir: 'a-start', key: 'A', label: 'A 開始使用' },
  { dir: 'b-roles', key: 'B', label: 'B 角色入門' },
  { dir: 'c-pages', key: 'C', label: 'C 頁面說明' },
  { dir: 'd-terms', key: 'D', label: 'D 名詞與狀態' },
] as const
export type ManualSectionKey = (typeof MANUAL_SECTIONS)[number]['key']

/** Q&A 分類，順序就是頁面上的顯示順序。 */
export const FAQ_CATEGORIES = [
  '登入與密碼',
  '看不到功能',
  '現場任務',
  '手機與回報',
] as const
export type FaqCategory = (typeof FAQ_CATEGORIES)[number]

/** 行內元素。連結只有三種：手冊頁、Q&A、經白名單的網址。 */
export type Inline =
  | { t: 'text'; text: string }
  | { t: 'bold'; children: Inline[] }
  | { t: 'page'; slug: string; label: string | null }
  | { t: 'faq'; id: string; label: string | null }
  | { t: 'link'; href: string; label: string }

/** 區塊元素：手冊語法子集（SUP-R24）。 */
export type Block =
  | { t: 'h2' | 'h3'; id: string; text: string }
  | { t: 'p'; inline: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'callout'; kind: 'tip' | 'warn'; blocks: Block[] }

/** 一頁手冊（角色入門、頁面說明、名詞等）。 */
export interface ManualPage {
  slug: string
  title: string
  /** 對應的產品路由樣板；有值才會出現「看這一頁的說明」。 */
  route: string | null
  roles: ManualRole[]
  /** 內容對應的系統版本（主.次），供發版前走查比對。 */
  updatedFor: string
  draft: boolean
  section: ManualSectionKey
  /** 同一章節內的排序（來自檔名前綴）。 */
  order: number
  blocks: Block[]
  /** 供搜尋用的純文字。 */
  text: string
  /** 來源檔路徑，只用於錯誤訊息。 */
  file: string
}

/** 一則 Q&A。 */
export interface FaqItem {
  id: string
  title: string
  category: FaqCategory
  roles: ManualRole[]
  /** 使用者可能用的其他說法，只供搜尋。 */
  aliases: string[]
  draft: boolean
  blocks: Block[]
  text: string
  file: string
}

/** 載入完成的內容集合。 */
export interface ContentSet {
  manual: ManualPage[]
  faq: FaqItem[]
}
