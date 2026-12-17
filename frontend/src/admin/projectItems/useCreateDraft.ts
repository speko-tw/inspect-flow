import { useCallback, useEffect, useRef, useState } from 'react'

import { SESSION_EXPIRED_EVENT } from '../../http'
import {
  clearProjectItemDrafts,
  onProjectItemDraftsCleared,
  projectItemDraftKey,
  purgeExpiredProjectItemDrafts,
  removeProjectItemDraft,
  writeProjectItemDraft,
} from '../../shared/projectItemDraftStorage'

const DEBOUNCE_MS = 450
const WRITE_FAILED = '本機暫存失敗，請保持頁面開啟。'

/**
 * IP-R35：專案項目新增頁的本機草稿生命週期。
 *
 * - 輸入後延遲暫存；頁面隱藏（pagehide）或卸載時把尚未寫出的最後
 *   一次輸入立刻寫出。
 * - 登出、登入逾時（401）或其他分頁清掉這份草稿後，本頁一律停止
 *   寫入，否則卸載時的暫存會把剛清掉的草稿寫回。
 * - 內容清空（不再 dirty）就移除先前寫出的草稿。
 * - 進頁時順手清掉所有已逾期或損壞的草稿鍵。
 */
export function useCreateDraft<T>({
  projectId,
  userId,
  draft,
  enabled,
  dirty,
  initialSavedAt,
}: {
  projectId: string
  userId: string
  draft: T
  /** 還在詢問「繼續或捨棄」時為 false，不得覆寫舊草稿。 */
  enabled: boolean
  dirty: boolean
  initialSavedAt: number | null
}) {
  const [savedAt, setSavedAt] = useState<number | null>(initialSavedAt)
  const [saveError, setSaveError] = useState('')
  const [suspendedReason, setSuspendedReason] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<T | null>(null)
  const suspended = useRef(false)
  // 舊草稿還在儲存空間（待還原）時，清空內容也要把它移除。
  const wrote = useRef(initialSavedAt !== null)
  const isSuspended = suspendedReason !== ''

  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const persist = useCallback(
    (value: T, quiet: boolean) => {
      if (suspended.current) return
      const ok = writeProjectItemDraft(projectId, userId, value)
      if (ok) wrote.current = true
      if (quiet) return
      if (ok) {
        setSavedAt(Date.now())
        setSaveError('')
      } else {
        setSavedAt(null)
        setSaveError(WRITE_FAILED)
      }
    },
    [projectId, userId],
  )

  const suspend = useCallback(
    (reason: string) => {
      if (suspended.current) return
      suspended.current = true
      pending.current = null
      stopTimer()
      setSuspendedReason(reason)
    },
    [stopTimer],
  )

  useEffect(() => {
    purgeExpiredProjectItemDrafts()
  }, [])

  useEffect(() => {
    if (!enabled || !dirty || isSuspended) return
    pending.current = draft
    timer.current = setTimeout(() => {
      timer.current = null
      pending.current = null
      persist(draft, false)
    }, DEBOUNCE_MS)
    return stopTimer
  }, [draft, enabled, dirty, isSuspended, persist, stopTimer])

  useEffect(() => {
    if (!enabled || dirty) return
    pending.current = null
    stopTimer()
    if (wrote.current && !suspended.current) {
      removeProjectItemDraft(projectId, userId)
      wrote.current = false
    }
  }, [enabled, dirty, projectId, userId, stopTimer])

  useEffect(() => {
    const flush = () => {
      const value = pending.current
      if (value === null) return
      pending.current = null
      stopTimer()
      persist(value, true)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [persist, stopTimer])

  useEffect(() => {
    const key = projectItemDraftKey(projectId, userId)
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        (event.key === key && event.newValue === null)
      ) {
        suspend('這份草稿已在其他分頁或登出時清除，本頁不再暫存。')
      }
    }
    const onExpired = () => {
      suspend('登入已逾時，草稿已清除、不再暫存；重新登入後請重新輸入。')
      clearProjectItemDrafts()
    }
    const unsubscribe = onProjectItemDraftsCleared(() =>
      suspend('草稿已清除，本頁不再暫存。'),
    )
    window.addEventListener('storage', onStorage)
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired)
    return () => {
      unsubscribe()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired)
    }
  }, [projectId, userId, suspend])

  /** 使用者按「暫時保存」：立刻寫出目前內容。 */
  const saveNow = useCallback(() => {
    if (!enabled || suspended.current) return
    pending.current = null
    stopTimer()
    persist(draft, false)
  }, [draft, enabled, persist, stopTimer])

  /** 使用者選擇捨棄舊草稿，或建立成功後清除。 */
  const discard = useCallback(() => {
    pending.current = null
    stopTimer()
    wrote.current = false
    removeProjectItemDraft(projectId, userId)
    setSavedAt(null)
  }, [projectId, userId, stopTimer])

  return {
    savedAt,
    /** 暫存失敗或已停止暫存的說明；空字串表示正常。 */
    notice: suspendedReason || saveError,
    suspended: isSuspended,
    saveNow,
    discard,
  }
}
