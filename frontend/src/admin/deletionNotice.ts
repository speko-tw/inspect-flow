/** 依 DELETE API 的實際結果產生不推測資料去向的成功提示。 */
export function deletionNotice(
  subject: 'user' | 'company',
  result: { physically_deleted: boolean },
): string {
  if (result.physically_deleted)
    return subject === 'user' ? '人員已實體刪除。' : '公司已實體刪除。'
  return subject === 'user'
    ? '人員已刪除，既有工程紀錄仍會保留。'
    : '公司已永久退場，既有工程紀錄仍會保留。'
}
