import { isResourceId } from '../../resourceId'

const prefix = 'inspectflow.field.camera-intent:'

function key(sheetId: string) {
  return `${prefix}${sheetId}`
}

/** 開啟系統相機前記住目標，供分頁重建時提示未收到的照片。 */
export function markCameraIntent(sheetId: string): void {
  if (!isResourceId(sheetId)) return
  try {
    sessionStorage.setItem(key(sheetId), '1')
  } catch {
    // 裝置停用儲存時，相機仍可用，只少了重建後的提示。
  }
}

/** 重建時讀取相機目標；讀取不改狀態，供 React render 保持純粹。 */
export function readCameraIntent(sheetId: string): boolean {
  if (!isResourceId(sheetId)) return false
  try {
    return sessionStorage.getItem(key(sheetId)) === '1'
  } catch {
    return false
  }
}

/** 系統回傳檔案（或取消選擇）後，這次相機意圖已結束。 */
export function clearCameraIntent(sheetId: string): void {
  if (!isResourceId(sheetId)) return
  try {
    sessionStorage.removeItem(key(sheetId))
  } catch {
    // 相機選擇流程不能被儲存權限中斷。
  }
}
