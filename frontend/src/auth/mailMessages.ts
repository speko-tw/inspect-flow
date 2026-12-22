// 郵件連結頁共用文案：失效原因一律同一句，不洩漏是過期、已用或不存在
// （AUT-R57），並提醒最常見的非失效原因（重新整理或換瀏覽器）。

const REOPEN_HINT =
  '若是剛重新整理頁面或換了瀏覽器，連結內容已不在這個頁面，請回信件再點一次連結。'

export const INVALID_RESET_LINK_MESSAGE =
  '這個連結已失效、過期或已使用過。請回登入頁，重新按「忘記密碼」申請新的連結。' +
  REOPEN_HINT

export const INVALID_VERIFY_LINK_MESSAGE =
  '這個連結已失效、過期或已使用過。請登入後到「設定」重新寄送驗證信。' +
  REOPEN_HINT

export const INVALID_EMAIL_CHANGE_LINK_MESSAGE =
  '這個連結已失效、過期或已使用過，或不是用這個帳號登入。' +
  '請到「設定」重新申請變更信箱。' +
  REOPEN_HINT

export const INVALID_PASSWORD_CHANGE_LINK_MESSAGE =
  '這個連結已失效、過期或已使用過，或不是用這個帳號登入。' +
  '請到「設定」重新申請變更密碼。' +
  REOPEN_HINT

export const PASSWORD_INVALID_MESSAGE =
  '新密碼長度不符合規定。請設定 8～128 個字元後再試一次。'

export const CURRENT_PASSWORD_INCORRECT_MESSAGE =
  '目前密碼錯誤。請確認後再試一次。'
