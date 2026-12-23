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
