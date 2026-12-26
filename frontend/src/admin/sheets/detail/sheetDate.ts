const taiwanDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** SHT-R19：日期與實測當地時間不換時區，UTC 紀錄顯示臺灣時間。 */
export function formatSheetDate(value: string | null | undefined): string {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)) {
    return value.replaceAll('-', '/').replace('T', ' ')
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : taiwanDateTime.format(date).replaceAll('-', '/')
}
