// 支援窗口的電話與 Email 連結（SUP-R12）。設定檔內容視為不可信輸入：
// `tel:`、`mailto:` 的 href 只由通過驗證的值組成，並以
// `encodeURIComponent` 編碼；沒通過驗證就不產生連結，只當純文字。

/** 後端對 `tel` 的限制：只允許 `+`、數字與逗號（SUP-R30）。 */
const TEL_PATTERN = /^[+0-9,]{1,24}$/

/** 與後端同等級的簡單檢查，不求完整的 RFC 5322。 */
const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

/** 撥號連結；`tel` 省略或不合法時回傳 `null`，只顯示 `phone` 文字。 */
export function telHref(tel: string | null): string | null {
  if (tel === null || !TEL_PATTERN.test(tel)) return null
  return `tel:${encodeURIComponent(tel)}`
}

/** 寄信連結；Email 不合法時回傳 `null`，只顯示文字。 */
export function mailtoHref(email: string | null): string | null {
  if (email === null || !EMAIL_PATTERN.test(email)) return null
  return `mailto:${encodeURIComponent(email)}`
}
