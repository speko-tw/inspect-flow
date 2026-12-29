/** 報告頁共用的狀態名稱；EXPIRED 在畫面上叫「資料已變動」。 */
export const STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  GENERATING: '產生中',
  PENDING_ISSUE: '待核發',
  EXPIRED: '資料已變動',
  ISSUED: '已核發',
  SUPERSEDED: '已被新版取代',
  CANCELLED: '已捨棄',
}

/**
 * 報告目前的狀態名稱。系統更新造成的過期不能叫「資料已變動」，
 * 否則使用者會以為有人改過查核資料（#1270）。
 */
export function statusLabel(report: {
  status: string
  system_updated?: boolean
}): string {
  if (report.status === 'EXPIRED' && report.system_updated) return '需重新產生'
  return STATUS_LABELS[report.status] ?? report.status
}

/** RPT-R37：列表與版次頁共用正式報告的狀態文字及徽章色。 */
export function reportStatusPresentation(report: {
  status: string
  system_updated?: boolean
  sent_on?: string | null
  owner_response?: { kind: string } | null
  paper_returned_on?: string | null
}): { label: string; variant: 'success' | 'warning' | 'info' | 'neutral' } {
  if (report.paper_returned_on) {
    return { label: '業主退回紙本', variant: 'warning' }
  }
  if (report.owner_response?.kind === 'OWNER_ACCEPTED') {
    return { label: '業主已接受', variant: 'success' }
  }
  if (report.owner_response?.kind === 'OWNER_REJECTED') {
    return { label: '業主不接受，待補件', variant: 'warning' }
  }
  if (report.sent_on) {
    return { label: '已送出，等業主回覆', variant: 'info' }
  }
  if (report.status === 'ISSUED') {
    return { label: '已核發，還沒送出', variant: 'success' }
  }
  return {
    label: statusLabel(report),
    variant:
      report.status === 'PENDING_ISSUE'
        ? 'info'
        : report.status === 'EXPIRED'
          ? 'warning'
          : 'neutral',
  }
}

/** 以台北時間顯示到分鐘；沒有時間就回傳破折號。 */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 報告共用日曆日期；時間戳沿用台北時間，日期值不補上虛構時刻。 */
export function formatReportDate(value: string | null | undefined): string {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value.replaceAll('-', '/')
  }
  return formatTime(value).slice(0, 10)
}

/** 只顯示 API 可準確命名的照片數，不推算查驗單張數。 */
export function formatContent(
  content: { items: number; photos: number } | null | undefined,
): string {
  // `items` 是 inspection_items 數量，不能當成查驗單張數顯示。
  return content ? `${content.photos} 張照片` : '—'
}

/** 同時保留 FAIL 項次與缺失筆數各自的單位，不互相相減。 */
export function defectSummary(
  nonconforming: number | undefined,
  openDefects: number | undefined,
): string | null {
  if (!nonconforming) return null
  if (openDefects === undefined) {
    return `${nonconforming} 個不符合項目`
  }
  if (openDefects === 0) {
    return `${nonconforming} 個不符合項目，沒有未改善的缺失`
  }
  return `${nonconforming} 個不符合項目，還有 ${openDefects} 筆缺失未改善`
}

/** 「名稱・v版次」；內建樣板可以改名，是否內建一律看後端的旗標。 */
export function templateLabel(row: {
  template_name?: string | null
  template_version?: number | null
  template_is_builtin?: boolean
}): string {
  if (!row.template_name) return '報告樣板'
  return (
    row.template_name +
    (row.template_version ? `・v${row.template_version}` : '') +
    (row.template_is_builtin ? '（系統內建）' : '')
  )
}

/**
 * 二級（抽查驗）專案的報告目前沿用承攬方自主檢查表格式（RPT-R30）。
 * 表單與核發確認共用同一句，避免兩處說法分歧。
 */
export const SPOT_CHECK_LAYOUT_NOTE =
  '這份報告會用承攬方的自主檢查表格式；監造用的抽查紀錄表尚未提供。'

/** 報告涵蓋的項目是否含二級（抽查驗）；舊資料沒有 coverage 視為否。 */
export function hasSpotCheckItems(
  coverage: readonly { inspection_level?: string }[] | undefined,
): boolean {
  return Boolean(
    coverage?.some((item) => item.inspection_level === 'spot_check'),
  )
}
