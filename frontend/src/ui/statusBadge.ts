// 狀態碼到標籤文字與顏色變體的唯一對照表（#501）。
//
// 計畫與任務共用同一組狀態詞，同一個詞在任何畫面都是同一個顏色：
//   neutral 灰：還沒開始或已結束但沒有結果（草稿、已取消、已封存、停用）
//   warning 黃：輪到人處理（待開始）
//   info    藍：進行中
//   success 綠：已完成、啟用
//   danger  紅：目前沒有狀態使用；保留給未來的失敗或逾期。
// 新增狀態只改這個檔案。

export type BadgeVariant =
  'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'attention'

export const STATUS_BADGES = {
  PASS: { label: '✓ 符合', variant: 'success' },
  FAIL: { label: '✗ 不符合', variant: 'danger' },
  NA: { label: '– 不適用', variant: 'neutral' },
  MINOR: { label: '輕微', variant: 'neutral' },
  MODERATE: { label: '一般', variant: 'neutral' },
  SEVERE: { label: '嚴重', variant: 'neutral' },
  DRAFT: { label: '草稿', variant: 'neutral' },
  PENDING: { label: '待開始', variant: 'warning' },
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

// v0.8.0 查驗單（SHT-R40、R81）的畫面用語。
//
// 為什麼另立一張表而不是改 STATUS_BADGES：舊的任務頁在 T23～T26 換頁前
// 仍讀「待開始」「已取消」，並有測試釘住；兩張表放在同一個檔案、
// 顏色語意與上表一致（待填＝輪到人處理、作廢＝灰），舊頁刪除後由 T40
// 併回單一張表。
//
// **查驗單狀態的文字與顏色只有這一份**（#1305）：管理端與現場頁一律用
// `components/Badge` 的 `SheetStatusBadge`、`OverdueBadge`，不得各自寫
// 對照；`src/testing/sheetStatusGuard.test.ts` 守門。
//   草稿 灰｜待填 黃（沿用既有 PENDING 的 warning）｜進行中 藍｜
//   已查完、缺失待處理 橙｜已完成 綠｜已作廢 灰｜逾期 紅（另一個標籤）
export const SHEET_STATUS_BADGES = {
  DRAFT: { label: '草稿', variant: 'neutral' },
  PENDING: { label: '待填', variant: 'warning' },
  IN_PROGRESS: { label: '進行中', variant: 'info' },
  COMPLETED: { label: '已完成', variant: 'success' },
  // 橙（attention）：已查完但還有缺失要處理；紅色留給逾期，黃色是待填。
  DEFICIENCY_OPEN: { label: '已查完，缺失待處理', variant: 'attention' },
  OVERDUE: { label: '逾期', variant: 'danger' },
  VOIDED: { label: '已作廢', variant: 'neutral' },
} as const satisfies Record<string, { label: string; variant: BadgeVariant }>

export type SheetBadgeStatus = keyof typeof SHEET_STATUS_BADGES

/** 逾期標籤「逾期 N 天」；天數取整數並至少 1 天（SHT-R84）。 */
export function overdueLabel(days: number): string {
  return `逾期 ${Math.max(1, Math.floor(days))} 天`
}
