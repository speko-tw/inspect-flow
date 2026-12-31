import { SHEET_STATUS_BADGES } from '../ui/statusBadge'
import type { InspectionType } from './types'

/** 查驗單類型的介面名稱；放共用層，現場頁才不會載入內業模組。 */
export const TYPE_LABELS: Record<InspectionType, string> = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '測試',
}

/** 查驗單狀態的文字只有一份：共用的 `SHEET_STATUS_BADGES`。 */
export const STATUS_LABELS = {
  DRAFT: SHEET_STATUS_BADGES.DRAFT.label,
  PENDING: SHEET_STATUS_BADGES.PENDING.label,
  IN_PROGRESS: SHEET_STATUS_BADGES.IN_PROGRESS.label,
  COMPLETED: SHEET_STATUS_BADGES.COMPLETED.label,
  CANCELLED: SHEET_STATUS_BADGES.VOIDED.label,
} as const
