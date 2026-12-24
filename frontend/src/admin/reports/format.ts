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

/** 「N 個項目／M 張照片」；舊資料沒有數字時不亂猜。 */
export function formatContent(
  content: { items: number; photos: number } | null | undefined,
): string {
  return content ? `${content.items} 個項目／${content.photos} 張照片` : '—'
}

const BUILTIN_TEMPLATE_PATTERN =
  /^InspectFlow R2 demonstration(?: \(built-in \d+\))?$/

/**
 * 系統內建樣板在資料庫裡是英文代稱（含重名時的 built-in 序號），
 * 畫面一律說「系統內建報告樣板」；自訂樣板照實顯示名稱。
 */
export function templateLabel(name: string | null | undefined): string {
  if (!name) return '報告樣板'
  return BUILTIN_TEMPLATE_PATTERN.test(name.trim()) ? '系統內建報告樣板' : name
}
