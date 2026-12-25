// 現場上傳佇列的 provider 與讀取用的 hook（SHT-R72、FEV-R08、FUI-R16）。
//
// provider 掛在現場路由的外層（`App.tsx`），畫面進出都不會讓佇列消失；
// 登出或換使用者時 provider 卸載（或換 key），佇列隨之中止並清空。
// 離頁提示也歸這裡管：站內換頁一律不問，只有關閉分頁或重新整理才註冊
// `beforeunload`，交給瀏覽器內建提示（FEV-R08、FEV-AC11）。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

import { useCurrentUser } from '../../auth/useCurrentUser'
import type {
  UploadEntry,
  RetargetChange,
  UploadCounts,
  UploadedListener,
  UploadItem,
  UploadQueueStore,
} from './types'
import { countUploads, createUploadQueueStore } from './uploadQueueStore'

const UploadQueueContext = createContext<UploadQueueStore | null>(null)

/** 清單裡還有任何照片時，關閉分頁或重新整理要請瀏覽器提醒。 */
function useUnloadWarning(store: UploadQueueStore | null) {
  const hasEntries = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    () => (store ? store.getSnapshot().length > 0 : false),
  )
  useEffect(() => {
    if (!hasEntries) return
    function beforeUnload(event: BeforeUnloadEvent) {
      // 現代瀏覽器只顯示固定文字，不接受自訂訊息。
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [hasEntries])
}

function noopSubscribe() {
  return () => {}
}

/** 建立並管理一個佇列的生命週期：掛載時開啟，卸載時中止並清空。 */
function useQueueLifecycle(): UploadQueueStore {
  const [store] = useState(createUploadQueueStore)
  useEffect(() => {
    store.open()
    return () => store.close()
  }, [store])
  return store
}

function Host({ children }: { children: ReactNode }) {
  const store = useQueueLifecycle()
  useUnloadWarning(store)
  return (
    <UploadQueueContext.Provider value={store}>
      {children}
    </UploadQueueContext.Provider>
  )
}

/**
 * 現場層級的上傳佇列。必須放在 `RequireAuth` 之內：以使用者 id 當 key，
 * 換使用者時整個佇列重建，舊使用者的照片不會以新使用者的身分送出。
 */
export function FieldUploadQueueProvider({
  children,
}: {
  children: ReactNode
}) {
  const { user } = useCurrentUser()
  return <Host key={user.id}>{children}</Host>
}

/** 沒有 provider（單元測試、獨立嵌入）時，退回元件自己的一份佇列。 */
function useStore(): UploadQueueStore {
  const shared = useContext(UploadQueueContext)
  const [local] = useState(() => (shared ? null : createUploadQueueStore()))
  useEffect(() => {
    if (!local) return
    local.open()
    return () => local.close()
  }, [local])
  useUnloadWarning(local)
  const store = shared ?? local
  if (!store) throw new Error('upload queue store is missing')
  return store
}

/** 佇列對外的介面：加入、清單、重試、捨棄，以及依單或全部的張數。 */
export interface UploadQueueApi {
  /** 全部照片（所有單）。 */
  entries: readonly UploadEntry[]
  enqueue: (item: UploadItem) => void
  resend: (localId: string) => void
  abandon: (localId: string) => void
  retarget: (localId: string, change: RetargetChange) => boolean
  /** 省略 `taskId` 為全部。 */
  counts: (taskId?: string) => UploadCounts
  /** 照片上傳成功後通知（此時已從清單移除）；回傳取消訂閱。 */
  onUploaded: (listener: UploadedListener) => () => void
}

/** 取得現場上傳佇列。 */
export function useUploadQueueApi(): UploadQueueApi {
  const store = useStore()
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const counts = useCallback(
    (taskId?: string) => countUploads(entries, taskId),
    [entries],
  )
  return useMemo(
    () => ({
      entries,
      enqueue: store.enqueue,
      resend: store.resend,
      abandon: store.abandon,
      retarget: store.retarget,
      counts,
      onUploaded: store.subscribeUploaded,
    }),
    [counts, entries, store],
  )
}

/**
 * 依單（或全部）的待上傳、上傳中、失敗張數；顯示未上傳提示用。
 * 沒有 provider 時一律是 0。
 */
export function useUploadCounts(taskId?: string): UploadCounts {
  const shared = useContext(UploadQueueContext)
  const entries = useSyncExternalStore(
    shared ? shared.subscribe : noopSubscribe,
    () => (shared ? shared.getSnapshot() : NO_ENTRIES),
  )
  return useMemo(() => countUploads(entries, taskId), [entries, taskId])
}

const NO_ENTRIES: readonly UploadEntry[] = []
