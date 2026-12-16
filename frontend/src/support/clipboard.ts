// 複製到剪貼簿（SUP-R10）。只用標準的 Clipboard API；失敗時**不**
// 退回 `execCommand`，改由呼叫端反白文字並提示使用者手動選取。

/** 複製成功回傳 `true`；沒有 API、非安全環境或被拒絕都回傳 `false`。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** 反白一個元素裡的文字，讓使用者長按或按複製鍵手動複製。 */
export function selectElementText(element: HTMLElement | null): void {
  if (!element) return
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.removeAllRanges()
  selection.addRange(range)
}
