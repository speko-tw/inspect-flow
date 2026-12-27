import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import { onSignedOut, onUserRemembered } from '../auth/sessionMemory'
import { photoImageUrl } from '../field/evidence/evidenceApi'
import { useUploadQueueApi } from '../field/uploadQueue/UploadQueueProvider'
import type { DeficiencyPhoto, DeficiencyPhotoQueue } from './types'
import { followUpPhotoSender } from './sendPhoto'

const ready = new Map<string, DeficiencyPhoto>()
const listeners = new Set<() => void>()
let snapshot: readonly DeficiencyPhoto[] = []
let owner: string | null = null
let generation = 0

function publish() {
  snapshot = [...ready.values()]
  for (const listener of listeners) listener()
}
function clear() {
  generation += 1
  ready.clear()
  publish()
}
onSignedOut(() => {
  owner = null
  clear()
})
onUserRemembered((id) => {
  if (owner !== null && owner !== id) clear()
  owner = id
})
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const getSnapshot = () => snapshot

/** 已成功的 receipt 留在記憶體等登記，檔案、失敗重送仍歸原現場佇列管理。 */
export function useDeficiencyPhotoQueue(
  userId: string,
  sheetName: string,
): DeficiencyPhotoQueue {
  const queue = useUploadQueueApi()
  const uploaded = useSyncExternalStore(subscribe, getSnapshot)
  useLayoutEffect(() => {
    if (owner !== null && owner !== userId) clear()
    owner = userId
  }, [userId])
  return useMemo(() => {
    // 照片離開分頁仍由上層佇列傳送；這裡只投影，不能自行重送。
    const pending = queue.entries
      .filter((entry) => entry.deficiencyId)
      .map((entry): DeficiencyPhoto => ({
        key: entry.localId,
        sheetId: entry.taskId,
        deficiencyId: entry.deficiencyId!,
        previewUrl: entry.previewUrl,
        status:
          entry.status === 'failed' || entry.status === 'rejected'
            ? 'failed'
            : 'uploading',
        message: entry.message,
        retryable: entry.status !== 'rejected',
      }))
    const photos = [
      ...uploaded,
      ...pending.filter((photo) => !ready.has(photo.key)),
    ]
    return {
      // hook 已訂閱真實佇列與 receipt，新的投影由父元件重繪傳入。
      subscribe: () => () => {},
      getSnapshot: () => photos,
      enqueue(input) {
        // 切帳號後，尚未卸載的舊畫面不得把照片排進新帳號佇列。
        if (owner !== userId) return
        const capturedAt = new Date().toISOString()
        const taskId = input.sheetId
        const currentGeneration = generation
        queue.enqueueFollowUp({
          ...input,
          taskId,
          taskLabel: sheetName,
          capturedAt,
          previewUrl: URL.createObjectURL(input.file),
          send: followUpPhotoSender({ ...input, taskId, capturedAt }),
          onUploaded(id) {
            if (currentGeneration !== generation || owner !== userId) return
            ready.set(input.key, {
              key: input.key,
              sheetId: taskId,
              deficiencyId: input.deficiencyId,
              status: 'uploaded',
              photoId: id,
              previewUrl: photoImageUrl(taskId, id, capturedAt, 640),
            })
            publish()
          },
        })
      },
      retry: queue.resend,
      discard: queue.abandon,
      acknowledge(keys) {
        for (const key of keys) ready.delete(key)
        publish()
      },
    }
  }, [queue, uploaded, userId, sheetName])
}
