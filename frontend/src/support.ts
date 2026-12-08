/**
 * 「回報問題」的收件信箱。
 *
 * 寫成單一常數而不是部署設定：收件者是平台開發商（SPEKO）的固定支援
 * 窗口，所有部署共用；做成環境變數只會讓各現場能把回報導到別處、
 * 也多一個要維護的設定（#948）。信箱是公開聯絡資訊，不屬於 KD-73
 * 規範的「使用單位資料」。
 */
export const SUPPORT_EMAIL = 'support@speko.tw'

/** 回報信件主旨的固定開頭；後面留一個空白給使用者接著寫。 */
export const SUPPORT_SUBJECT = '[inspect-flow] '
