/** 日期僅改呈現格式，避免時區轉換讓純日期偏移一天（#1009 T35-1）。 */
export function projectDate(value: string | null | undefined): string {
  if (!value) return '—'
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return match ? `${match[1]}/${Number(match[2])}/${Number(match[3])}` : value
}
