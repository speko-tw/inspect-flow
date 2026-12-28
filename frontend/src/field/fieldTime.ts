const parts = new Intl.DateTimeFormat('en-GB', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/**
 * T26-1：現場畫面的時間一律「YYYY/M/D HH:mm」，以裝置當地時間顯示。
 * 無法解析的值原樣回傳，不把壞資料偽裝成別的時間。
 */
export function formatFieldTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const part = Object.fromEntries(
    parts.formatToParts(date).map((entry) => [entry.type, entry.value]),
  )
  // 月日不補零；部分地區格式即使要求 numeric 也會補零，所以轉成數字。
  return `${part.year}/${Number(part.month)}/${Number(part.day)} ${part.hour}:${part.minute}`
}

/**
 * T27-1：照片張數的統一說法，夠了加 ✓，不夠說還差幾張。
 * 是否足夠與缺幾張以後端覆蓋結果為準；沒給時才用張數推算。
 */
export function photoCountText(
  count: number,
  minimum: number,
  missing = Math.max(0, minimum - count),
): string {
  const base = `已拍 ${count} 張，需至少 ${minimum} 張`
  return missing > 0 ? `${base}，還差 ${missing} 張` : `${base} ✓`
}

/** 將時間轉成臺灣日期，避免 UTC 跨日時把今天算錯。 */
export function taiwanToday(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  return ['year', 'month', 'day']
    .map((key) => parts.find((part) => part.type === key)?.value)
    .join('-')
}
