import { VOIDED_LABEL } from '../sheetFacts'

/** 單頁動作與一致的確認用字。 */
export type Action =
  | 'dispatch'
  | 'assign'
  | 'cancel'
  | 'delete'
  | 'restore'
  | 'correct_basics'
  | 'edit'
export const TITLES: Record<Action, string> = {
  dispatch: '派給誰？',
  assign: '改派',
  cancel: '作廢這張查驗單？',
  delete: '刪除這張查驗單？',
  restore: '恢復這張查驗單？',
  correct_basics: '更正基本資料',
  edit: '修改內容',
}
export const CONFIRM: Record<Action, string> = {
  dispatch: '確認派出',
  assign: '確認改派',
  cancel: '確認作廢',
  delete: '確認刪除',
  restore: '確認恢復',
  correct_basics: '確認更正',
  edit: '儲存修改',
}
/** 做完就地說結果與下一步（原則 12）。 */
export const DONE: Record<Action, string> = {
  dispatch: '已派出。現場人員會在「我的查驗單」看到。',
  assign: '已改派。',
  cancel: `${VOIDED_LABEL}。不算進度、不進報告，紀錄還在。`,
  delete: '已刪除查驗單。',
  restore: '已恢復。已重新計入進度。',
  correct_basics: '已更正。舊的值留在紀錄裡。',
  edit: '已儲存修改。',
}
