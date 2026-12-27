// 貼上表格資料的通用解析（檢查表貼上與一次開多張共用）。

/** 解析 TSV 或 RFC 4180 CSV（引號、換行、1/2" 等吋記號）；錯誤丟 Error。 */
export function parseDelimited(
  input: string,
  delimiter: '\t' | ',',
): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let cell = ''
  let quoted = false
  let closedQuote = false
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
        closedQuote = true
      } else {
        cell += char
      }
    } else if (
      closedQuote &&
      char !== delimiter &&
      char !== '\r' &&
      char !== '\n'
    ) {
      throw new Error('引號後只能接欄位分隔符或換行')
    } else if (char === '"' && cell === '' && !closedQuote) {
      quoted = true
    } else if (char === '"') {
      // 只有儲存格開頭才開啟引用；1/2" 管等吋記號保留原文。
      cell += char
    } else if (char === delimiter) {
      record.push(cell)
      cell = ''
      closedQuote = false
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1
      record.push(cell)
      records.push(record)
      record = []
      cell = ''
      closedQuote = false
    } else {
      cell += char
    }
  }
  if (quoted) throw new Error('引號未成對')
  record.push(cell)
  if (record.some((entry) => entry !== '') || records.length === 0) {
    records.push(record)
  }
  return records.filter((row) => row.some((value) => value.trim() !== ''))
}

/**
 * 判斷貼上的文字是否像表格資料（IP-R35）：含 Tab，或去掉尾端換行後
 * 至少兩行。單格文字、只含逗號的一行字不攔截，交還給輸入欄原生貼上。
 */
export function looksLikeTablePaste(text: string): boolean {
  if (text.includes('\t')) return true
  return text.replace(/[\r\n]+$/, '').split(/\r\n|\n|\r/).length >= 2
}
