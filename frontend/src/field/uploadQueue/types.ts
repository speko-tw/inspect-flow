// 現場照片上傳佇列的資料型別（SHT-R72、FEV-R08、FUI-R16）。
//
// 型別與實作分開：之後把佇列換成離線儲存版本（#811）時，只要新實作
// 滿足 `UploadQueueStore`，呼叫端（逐項頁、清單頁）不需要改。

import type { CaptureTarget } from '../evidence/CoverageList'
import type { UploadRequest } from '../evidence/types'

/** 一張待上傳照片的狀態。 */
export type UploadStatus =
  'waiting' | 'sending' | 'retrying' | 'paused' | 'failed' | 'rejected'

/**
 * 清單畫面顯示一張待上傳照片所需的欄位（不含檔案本身，也不含任何
 * 識別碼的顯示）。
 *
 * `status`：`sending` 上傳中；`retrying` 自動重試中；`paused` 維護中暫停、
 * 恢復後自動續傳（UDS-R40）；`failed` 可手動重送；`rejected` 後端拒絕且
 * 重試不會變好，只能放棄或（需求變更時）改選項目。
 */
export interface QueuedUpload {
  /** 佇列內的穩定識別；建立時等於第一次的冪等鍵，改選項目後不變。 */
  localId: string
  /** 清單上顯示用，不含任何識別碼。 */
  itemTitle: string
  targetText: string
  caption: string
  previewUrl: string
  status: UploadStatus
  retry: number
  message: string
}

/**
 * 佇列裡的一筆照片。每一筆自足：知道自己屬於哪張單、哪個檢查項目與
 * 項次，所以呼叫端離開頁面後仍能送到正確的單。
 */
export interface UploadEntry extends QueuedUpload {
  /** 這張照片所屬的查驗單（Field Task）。 */
  taskId: string
  /** 清單上辨認是哪張單用的白話名稱；不含識別碼。 */
  taskLabel: string
  /** 目前的歸屬（項目、項次、總覽）；上傳成功後回報給呼叫端。 */
  target: CaptureTarget
  /** 拍照時最初的歸屬；沿用上一張照片等流程要知道起點。 */
  origin: CaptureTarget
  /** 改善照片與一般查核照片分開顯示，不提供改選項目。 */
  deficiencyId?: string
}

/** 加入佇列所需的內容；請求本身（含冪等鍵）在整個生命週期不變。 */
export interface UploadItem {
  taskId: string
  /** 沒給就是空字串；顯示時由呼叫端自行退回預設說明。 */
  taskLabel?: string
  request: UploadRequest
  itemTitle: string
  targetText: string
  previewUrl: string
  /** 沒給就以請求內的歸屬為起點。 */
  origin?: CaptureTarget
}

/** 改善照片沿用同一現場佇列、重試與登入者守衛（SHT-R72、R75）。 */
export interface FollowUpUploadItem {
  taskId: string
  taskLabel?: string
  deficiencyId: string
  pointId: string
  key: string
  file: File
  captureSource: 'camera' | 'library'
  capturedAt: string
  itemTitle: string
  previewUrl: string
  /** 送出使用同一份檔案與鍵；成功通知不依賴分頁是否仍掛載。 */
  send: (
    signal: AbortSignal,
    beforeSend: () => Promise<void>,
  ) => Promise<{ id: string }>
  onUploaded: (id: string) => void
}

/** 需求變更（409）後改選項目的內容。 */
export interface RetargetChange {
  itemId: string
  isOverview: boolean
  pointIds: string[]
  itemTitle: string
  targetText: string
}

/**
 * 依單或全部統計的張數：待上傳（排隊或維護中暫停）、上傳中
 * （含自動重試）、失敗（等手動重送或只能放棄）。
 */
export interface UploadCounts {
  pending: number
  uploading: number
  failed: number
}

/** 一次上傳成功後通知訂閱者的內容；此時該筆已從清單移除。 */
export type UploadedListener = (entry: UploadEntry) => void

/** 佇列的存取介面；記憶體版與日後的離線儲存版都要滿足它。 */
export interface UploadQueueStore {
  /** 目前清單；內容沒變時回傳同一個陣列（供 `useSyncExternalStore`）。 */
  getSnapshot(): readonly UploadEntry[]
  subscribe(listener: () => void): () => void
  subscribeUploaded(listener: UploadedListener): () => void
  enqueue(item: UploadItem): void
  enqueueFollowUp(item: FollowUpUploadItem): void
  /** 手動重送：沿用同一份請求（同冪等鍵、同檔）。 */
  resend(localId: string): void
  /** 捨棄：中止進行中的請求並釋放預覽。 */
  abandon(localId: string): void
  /**
   * 需求變更（409）後保留照片改選項目：內容改變，所以換新的冪等鍵重送。
   * 只有 `failed`／`rejected` 的照片可以改；成功排入回傳 true。
   */
  retarget(localId: string, change: RetargetChange): boolean
  /**
   * 告知目前登入的是誰。和上一位不同：上一位的照片全部中止並清空；
   * 同一位：因登入逾時或帳號不符而暫停的佇列接著送（沿用原冪等鍵）。
   */
  bindUser(userId: string): void
  /**
   * 登入逾時（別處收到 401）：暫停，沒開始的照片標成可重送；之後
   * 同一位使用者重新登入或手動重送時續傳。
   */
  suspend(): void
  /** 主動登出：中止並清空，也忘掉是誰的。 */
  reset(): void
  /** 開始接受與送出（掛載時）。 */
  open(): void
  /** 登出、換使用者或離開現場區時：中止全部、釋放預覽、清空。 */
  close(): void
}
