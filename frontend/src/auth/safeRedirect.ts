// 判斷登入成功後要導回的路徑是不是安全的站內路徑。
//
// `RequireAuth` 把原路徑放進 `location.state`（不是 URL query），
// 所以一般使用者無法透過分享連結竄改；即便如此仍在這裡做一次防
// 禦性檢查，避免任何來源（例如未來改成 query 參數，或呼叫端傳入
// 不受信任的值）意外造成 open redirect：只接受以單一 `/` 開頭、
// 不是 `//`（protocol-relative URL）或反斜線變形的路徑。
export function isSafeRedirectPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.startsWith('/\\')
  )
}

function hasControlOrBackslash(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x1f || code === 0x7f || char === '\\') return true
  }
  return false
}

/**
 * 查詢參數帶進來的「返回」路徑：只收站內絕對路徑，傳回正規化後的字串，
 * 不安全就傳回 `null`。除了 `isSafeRedirectPath` 的規則，還擋控制字元
 * （含 `%09` 解碼後的定位字元，瀏覽器會把 `/<TAB>/host` 當成 `//host`）、
 * 反斜線，以及解碼後才變成 `//` 的寫法，最後以 URL 解析確認仍在本站。
 */
export function internalPathOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || hasControlOrBackslash(value)) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(value)
  } catch {
    return null
  }
  if (hasControlOrBackslash(decoded)) return null
  if (!isSafeRedirectPath(value) || !isSafeRedirectPath(decoded)) return null
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin) return null
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return null
  }
}
