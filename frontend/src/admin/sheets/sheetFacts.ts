import type { InspectionType, Sheet } from '../../sheets'

/** 查驗單類型的介面名稱。 */
export const TYPE_LABELS: Record<InspectionType, string> = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '測試',
}

/** 查驗單狀態的介面名稱。 */
export const STATUS_LABELS = {
  DRAFT: '草稿',
  PENDING: '待填',
  IN_PROGRESS: '進行中',
  COMPLETED: '已完成',
  CANCELLED: '已作廢',
} as const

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

/** 完成查驗與缺失處理分開呈現，避免把待處理的單當成全部結束。 */
export function sheetStatusLabel(sheet: Sheet): string {
  return sheet.status === 'COMPLETED' && sheet.deficiency.open > 0
    ? '已完成・缺失待處理'
    : STATUS_LABELS[sheet.status]
}

/** 狀態同時使用文字與顏色，深淺色都沿用既有元件的語意色。 */
export function sheetStatusVariant(
  sheet: Sheet,
): 'neutral' | 'info' | 'warning' | 'success' {
  if (sheet.status === 'COMPLETED')
    return sheet.deficiency.open > 0 ? 'warning' : 'success'
  if (sheet.status === 'PENDING') return 'info'
  if (sheet.status === 'IN_PROGRESS') return 'warning'
  return 'neutral'
}
