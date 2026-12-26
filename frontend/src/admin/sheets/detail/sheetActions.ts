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
