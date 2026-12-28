// 單一查驗單看到的上傳佇列：現場層級佇列（`field/uploadQueue/`）的
// 「只看這張單」檢視。
//
// 照片真正的上傳、重試與清空都在現場層級的佇列裡，不隨這個畫面卸載而
// 中斷；待上傳的照片只存在記憶體，不寫入 IndexedDB、localStorage 或
// Cache API，也沒有離線佇列（FEV-R08、FEV-AC11）。關閉分頁或重新整理
// 才會提醒，站內換頁不問（SHT-R72）。

import { useCallback, useEffect, useMemo, useRef } from 'react'

import type {
  QueuedUpload,
  UploadEntry,
  UploadItem,
} from '../uploadQueue/types'
import { useUploadQueueApi } from '../uploadQueue/UploadQueueProvider'
import {
  countUploads,
  MAX_CONCURRENT_UPLOADS,
} from '../uploadQueue/uploadQueueStore'

export { MAX_CONCURRENT_UPLOADS }
export type { QueuedUpload }

/** 加入清單所需的內容；請求本身（含冪等鍵）在整個生命週期不變。 */
export type UploadDraft = Omit<UploadItem, 'taskId'>

/**
 * 這張單的待上傳清單。上傳成功就從清單移除並呼叫 `onUploaded`；
 * 放棄會中止進行中的請求並釋放預覽。畫面卸載後上傳繼續，回來時清單
 * 仍在。
 */
export function useUploadQueue(
  taskId: string,
  onUploaded?: (localId: string, entry: UploadEntry) => void,
) {
  const queue = useUploadQueueApi()
  const { enqueue: enqueueFor, onUploaded: subscribe } = queue
  const callback = useRef(onUploaded)
  useEffect(() => {
    callback.current = onUploaded
  }, [onUploaded])

  useEffect(
    () =>
      subscribe((entry) => {
        if (entry.taskId === taskId && !entry.deficiencyId)
          callback.current?.(entry.localId, entry)
      }),
    [subscribe, taskId],
  )

  // 改善照片有獨立缺失歸屬，不進一般照片的補項目流程（SHT-R75）。
  const uploads = useMemo(
    () =>
      queue.entries.filter(
        (entry) => entry.taskId === taskId && !entry.deficiencyId,
      ),
    [queue.entries, taskId],
  )
  const enqueue = useCallback(
    (draft: UploadDraft) => enqueueFor({ ...draft, taskId }),
    [enqueueFor, taskId],
  )
  const counts = useMemo(() => countUploads(uploads), [uploads])

  return {
    uploads,
    counts,
    enqueue,
    resend: queue.resend,
    abandon: queue.abandon,
    retarget: queue.retarget,
  }
}
