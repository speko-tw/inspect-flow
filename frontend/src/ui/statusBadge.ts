// 狀態碼到標籤文字與顏色變體的對照表（#501）。
// 查驗單狀態由下方 SHEET_STATUS_BADGES 獨立定義，管理端與現場頁共用。

export type BadgeVariant =
  'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'outline'

export const STATUS_BADGES = {
  PASS: { label: '✓ 符合', variant: 'success' },
  FAIL: { label: '✗ 不符合', variant: 'danger' },
  NA: { label: '– 不適用', variant: 'neutral' },
  MINOR: { label: '輕微', variant: 'neutral' },
  MODERATE: { label: '一般', variant: 'neutral' },
  SEVERE: { label: '嚴重', variant: 'neutral' },
  DRAFT: { label: '草稿', variant: 'neutral' },
  IN_PROGRESS: { label: '進行中', variant: 'info' },
  COMPLETED: { label: '已完成', variant: 'success' },
  HAS_DEFECTS: { label: '有缺失', variant: 'danger' },
  CANCELLED: { label: '已取消', variant: 'neutral' },
  ARCHIVED: { label: '已封存', variant: 'neutral' },
  ACTIVE: { label: '啟用', variant: 'success' },
  INACTIVE: { label: '停用', variant: 'neutral' },
} as const satisfies Record<string, { label: string; variant: BadgeVariant }>

export type BadgeStatus = keyof typeof STATUS_BADGES

/** 帳號與公司的啟用旗標轉成狀態碼。 */
export function activeStatus(isActive: boolean): BadgeStatus {
  return isActive ? 'ACTIVE' : 'INACTIVE'
}

// v0.8.0 查驗單（SHT-R40、R81）的專用對照表。
// 管理端與現場頁共用此表；不從一般管理或結果狀態推導查驗單文案。
export const SHEET_STATUS_BADGES = {
  DRAFT: { label: '草稿', variant: 'neutral' },
  // 外框（outline）：還沒開始、不是警示；白底、主文字色、較深的框，和灰底的草稿、已作廢分開。
  PENDING: { label: '待填', variant: 'outline' },
  IN_PROGRESS: { label: '進行中', variant: 'info' },
  COMPLETED: { label: '已完成', variant: 'success' },
  // 橙黃（warning）：有事要處理；紅色留給逾期。
  DEFICIENCY_OPEN: { label: '已查完，缺失待處理', variant: 'warning' },
  OVERDUE: { label: '逾期', variant: 'danger' },
  VOIDED: { label: '已作廢', variant: 'neutral' },
} as const satisfies Record<string, { label: string; variant: BadgeVariant }>

export type SheetBadgeStatus = keyof typeof SHEET_STATUS_BADGES

/** 逾期標籤「逾期 N 天」；天數取整數並至少 1 天（SHT-R84）。 */
export function overdueLabel(days: number): string {
  return `逾期 ${Math.max(1, Math.floor(days))} 天`
}
