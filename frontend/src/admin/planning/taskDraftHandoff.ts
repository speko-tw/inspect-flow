// #1267：新增項目後「用這個項目建立任務」要跨過計畫清單、新增計畫
// 等頁面才到任務表單。導覽 state 會被各頁當一次性欄位清掉，所以把
// 「待勾選的項目」放在這個記憶體小倉庫：只在本次瀏覽中有效，重新整理
// 即消失，不寫入任何儲存空間。

/** 超過這段時間沒用到就視為使用者已改變心意，不再預先勾選。 */
const EXPIRES_MS = 30 * 60 * 1000

let pending: { projectId: string; itemIds: string[]; at: number } | null = null

/** 記下要預先勾選的項目；同一時間只保留最近一次。 */
export function setTaskDraftHandoff(projectId: string, itemIds: string[]) {
  pending = { projectId, itemIds: [...itemIds], at: Date.now() }
}

/** 只看不取：給計畫清單與新增計畫頁決定要不要顯示提示或接續導頁。 */
export function peekTaskDraftHandoff(projectId: string): string[] {
  if (!pending || pending.projectId !== projectId) return []
  if (Date.now() - pending.at > EXPIRES_MS) {
    pending = null
    return []
  }
  return pending.itemIds
}

/** 取出並清掉；任務表單套用預選後呼叫，避免之後的新表單又被勾選。 */
export function takeTaskDraftHandoff(projectId: string): string[] {
  const ids = peekTaskDraftHandoff(projectId)
  if (ids.length > 0) pending = null
  return ids
}

/** 測試與登出時清空。 */
export function clearTaskDraftHandoff() {
  pending = null
}
