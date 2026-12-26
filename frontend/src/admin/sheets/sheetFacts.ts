import type { InspectionType, Sheet } from '../../sheets'
import {
  SHEET_STATUS_BADGES,
  type SheetBadgeStatus,
} from '../../ui/statusBadge'

/** 查驗單類型的介面名稱。 */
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

/** 句子裡提到「待填」「已作廢」時用的字，同樣取自共用定義。 */
export const PENDING_LABEL = SHEET_STATUS_BADGES.PENDING.label
export const VOIDED_LABEL = SHEET_STATUS_BADGES.VOIDED.label

/** 依清單規格產生每張查驗單的下一步提示。 */
export function nextStep(sheet: Sheet): string {
  switch (sheet.status) {
    case 'DRAFT':
      return '還沒派出'
    case 'PENDING':
      return '等現場開始'
    case 'IN_PROGRESS':
      return `現場還有 ${
        sheet.progress.point_count - sheet.progress.complete_count
      } 項沒填齊`
    case 'CANCELLED':
      return '不算進度'
    case 'COMPLETED':
      if (sheet.deficiency.open > 0) return '有不符合，待處理'
      if (sheet.report_refs.length > 0) {
        const numbers = sheet.report_refs.map((report) => report.number)
        return `已收進報告 ${numbers.join('、')}`
      }
      return '可以做成報告'
  }
}

/** 只依伺服器提供的 allowed_actions 判斷清單可選用途。 */
export function selectableKind(sheet: Sheet): 'dispatch' | 'report' | null {
  if (sheet.status === 'DRAFT' && sheet.allowed_actions.includes('dispatch')) {
    return 'dispatch'
  }
  if (
    sheet.status === 'COMPLETED' &&
    sheet.report_refs.length === 0 &&
    sheet.allowed_actions.includes('make_report')
  ) {
    return 'report'
  }
  return null
}

/** 將樓層位置與補充位置合併為清單顯示文字。 */
export function locationLabel(sheet: Sheet): string {
  const parts = [sheet.zone?.name, sheet.location_text].filter(Boolean)
  return parts.length > 0 ? parts.join('／') : '未填位置'
}

/** 這張單要顯示哪一個共用狀態標籤；完成與缺失待處理分開，不把待處理的單當成全部結束。 */
export function sheetBadgeStatus(sheet: Sheet): SheetBadgeStatus {
  if (sheet.status === 'CANCELLED') return 'VOIDED'
  if (sheet.status === 'COMPLETED' && sheet.deficiency.open > 0)
    return 'DEFICIENCY_OPEN'
  return sheet.status
}
