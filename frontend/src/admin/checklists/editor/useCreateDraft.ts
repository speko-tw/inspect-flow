import { useCallback, useEffect, useRef, useState } from 'react'

import {
  onProjectItemDraftsCleared,
  projectItemDraftKey,
  purgeExpiredProjectItemDrafts,
  purgeOtherUsersProjectItemDrafts,
  readProjectItemDraft,
  removeProjectItemDraft,
  writeProjectItemDraft,
} from '../../../shared/projectItemDraftStorage'

const DEBOUNCE_MS = 450
const WRITE_FAILED = '本機暫存失敗，請保持頁面開啟。'

/**
 * IP-R35：專案項目新增頁的本機草稿生命週期。
 *
 * - 輸入後延遲暫存；頁面隱藏（pagehide）或卸載時把尚未寫出的最後
 *   一次輸入立刻寫出。
 * - 登出或其他分頁清掉這份草稿後，本頁一律停止寫入，否則卸載時的
 *   暫存會把剛清掉的草稿寫回；登入逾時（401）不清也不停寫。
 * - 內容清空（不再 dirty）就移除先前寫出的草稿。
 * - 進頁時順手清掉所有已逾期、損壞或屬於其他使用者的草稿鍵。
 * - 同帳號同專案開兩個分頁：另一個分頁存了比我知道的更新的草稿時，這一頁
 *   不覆蓋它，停止自動存並回報 `conflict`；由使用者選用哪一份，選之前兩份
 *   都在（一份在儲存空間、一份在這一頁的畫面上），不會遺失。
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
  // 另一個分頁存了較新的草稿；有值時這一頁不再寫入。
  const [conflict, setConflict] = useState<{
    savedAt: number
    value: T
  } | null>(null)
  // 我所知道的儲存空間裡最新一份草稿的時間：開頁時讀到的，或我自己最後寫的。
  const known = useRef<number>(initialSavedAt ?? 0)
  const inConflict = useRef(false)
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

  /** 儲存空間裡有比我知道的更新的草稿：不是我寫的，不能蓋掉。 */
  const detectNewer = useCallback(
    (stored: { savedAt: number; value: unknown } | null): boolean => {
      if (!stored || stored.savedAt <= known.current) return false
      inConflict.current = true
      setConflict({ savedAt: stored.savedAt, value: stored.value as T })
      return true
    },
    [],
  )

  const persist = useCallback(
    (value: T, quiet: boolean) => {
      if (suspended.current || inConflict.current) return
      if (detectNewer(readProjectItemDraft<T>(projectId, userId))) return
      const at = Date.now()
      const ok = writeProjectItemDraft(projectId, userId, value, at)
      if (ok) {
        wrote.current = true
        known.current = at
      }
      if (quiet) return
      if (ok) {
        setSavedAt(Date.now())
        setSaveError('')
      } else {
        setSavedAt(null)
        setSaveError(WRITE_FAILED)
      }
    },
    [projectId, userId, detectNewer],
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

  // 登入逾時（401）不清草稿也不停寫，重新登入同一人可接續；換人登入時
  // 由這裡清掉非目前使用者的草稿，登出成功則由 LogoutButton 清除。
  useEffect(() => {
    purgeExpiredProjectItemDrafts()
    purgeOtherUsersProjectItemDrafts(userId)
  }, [userId])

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
    if (wrote.current && !suspended.current && !inConflict.current) {
      // 儲存空間裡若是別的分頁較新的草稿，不能順手刪掉。
      if (detectNewer(readProjectItemDraft<T>(projectId, userId))) return
      removeProjectItemDraft(projectId, userId)
      wrote.current = false
    }
  }, [enabled, dirty, projectId, userId, stopTimer, detectNewer])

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
        return
      }
      if (event.key === key && event.newValue !== null) {
        // 另一個分頁剛存了草稿：比我知道的新，就停止自動存，等使用者選。
        pending.current = null
        stopTimer()
        detectNewer(readProjectItemDraft<T>(projectId, userId))
      }
    }
    const unsubscribe = onProjectItemDraftsCleared(() =>
      suspend('草稿已清除，本頁不再暫存。'),
    )
    window.addEventListener('storage', onStorage)
    return () => {
      unsubscribe()
      window.removeEventListener('storage', onStorage)
    }
  }, [projectId, userId, suspend, detectNewer, stopTimer])

  /** 使用者明確選擇捨棄草稿：連同儲存空間裡的那份一起清掉。 */
  const discard = useCallback(() => {
    pending.current = null
    stopTimer()
    wrote.current = false
    removeProjectItemDraft(projectId, userId)
    setSavedAt(null)
  }, [projectId, userId, stopTimer])

  /**
   * 建立成功後只清「自己那一版」：儲存空間裡若是另一個分頁較新的草稿，
   * 不能順手刪掉（比對版本，比我知道的新就留著）。
   */
  const clearMine = useCallback(() => {
    pending.current = null
    stopTimer()
    wrote.current = false
    if (!detectNewer(readProjectItemDraft<T>(projectId, userId))) {
      removeProjectItemDraft(projectId, userId)
      setSavedAt(null)
    }
  }, [projectId, userId, stopTimer, detectNewer])

  /**
   * 解決分頁衝突。`theirs`：採用另一個分頁的草稿（回傳它的內容，由呼叫端放
   * 回表單）；`mine`：保留這一頁的內容並寫回儲存空間（蓋掉另一份，是使用者
   * 的選擇）。
   */
  const resolve = useCallback(
    (choice: 'theirs' | 'mine', mine?: T): T | null => {
      const other = conflict
      if (!other) return null
      inConflict.current = false
      setConflict(null)
      if (choice === 'theirs') {
        known.current = other.savedAt
        setSavedAt(other.savedAt)
        return other.value
      }
      const at = Date.now()
      if (
        mine !== undefined &&
        writeProjectItemDraft(projectId, userId, mine, at)
      ) {
        known.current = at
        wrote.current = true
        setSavedAt(at)
      }
      return null
    },
    [conflict, projectId, userId],
  )

  return {
    /** 另一個分頁存了較新的草稿時的那一份；沒有衝突為 null。 */
    conflict,
    resolve,
    clearMine,
    savedAt,
    /** 暫存失敗或已停止暫存的說明；空字串表示正常。 */
    notice: suspendedReason || saveError,
    suspended: isSuspended,
    discard,
  }
}
