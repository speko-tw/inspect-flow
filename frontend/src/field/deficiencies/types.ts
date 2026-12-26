import type {
  CaptureSource,
  InspectionType,
  SheetPoint,
  SheetStatus,
} from '../../sheets'

/** T23、T33 傳入同一份單與快照，不以角色名稱推測權限。 */
export interface DeficiencySheet {
  id: string
  name: string
  inspection_type: InspectionType
  status: SheetStatus
  project_lifecycle_state: string
  points: Pick<SheetPoint, 'point_id' | 'sequence' | 'title'>[]
}

/** 初查照片由單頁既有照片清單傳入，避免再建立一套照片資料層。 */
export interface InitialPhoto {
  id: string
  pointIds: readonly string[]
  src: string
  alt: string
}

/** 現場層級佇列的改善照片投影；成功的 receipt 必須保留至登記成功。 */
export interface DeficiencyPhoto {
  key: string
  sheetId: string
  deficiencyId: string
  previewUrl: string
  status: 'uploading' | 'failed' | 'uploaded'
  photoId?: string
  message?: string
  retryable?: boolean
}

/**
 * 給既有現場佇列接改善照片的接點；T34 不建立第二個上傳佇列。
 * enqueue 必須保留 file、captureSource 與同一冪等鍵，跨頁與登入過期仍可續傳；
 * 不同缺失的 receipt 不可混用。acknowledge 只釋放已登記的本機項目。
 */
export interface DeficiencyPhotoQueue {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => readonly DeficiencyPhoto[]
  enqueue: (input: {
    key: string
    sheetId: string
    deficiencyId: string
    pointId: string
    itemTitle: string
    file: File
    captureSource: CaptureSource
  }) => void
  retry: (key: string) => void
  discard: (key: string) => void
  acknowledge: (keys: readonly string[]) => void
}
