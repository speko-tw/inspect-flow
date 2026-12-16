import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useBlocker, useLocation } from 'react-router'

/** 站內導覽被攔下時，頁面用此狀態顯示確認框。 */
export interface UnsavedNavigationGuard {
  /** 有導覽待決時為 true。 */
  pending: boolean
  /** 繼續編輯並取消導覽。 */
  stay: () => void
  /** 捨棄編輯並繼續導覽。 */
  leave: () => void
  /** 只放行已確認的單次程式化導覽。 */
  allowNavigation: (action: () => void) => void
}

/**
 * 依 ADM-R15、ADM-R28、ADM-R38 保護含有未儲存草稿的頁面。
 *
 * Data Router blocker 可攔截站內連結與瀏覽器返回；
 * POP、重新整理與關閉分頁均使用瀏覽器原生確認。
 */
export function useUnsavedNavigationGuard(
  hasUnsavedChanges: boolean,
  popMessage = '有尚未儲存的變更。確定要離開嗎？',
): UnsavedNavigationGuard {
  const location = useLocation()
  const [blockedAction, setBlockedAction] = useState<
    'POP' | 'PUSH' | 'REPLACE' | null
  >(null)
  const pendingFocus = useRef<HTMLElement | null>(null)
  const restoreFocusAfterReset = useRef(false)
  const allowNavigation = useRef(false)
  const activeChanges = useRef(hasUnsavedChanges)

  const blocker = useBlocker(
    ({ currentLocation, nextLocation, historyAction }) => {
      if (allowNavigation.current) {
        allowNavigation.current = false
        return false
      }
      if (!activeChanges.current) return false
      setBlockedAction(historyAction)
      if (
        !pendingFocus.current &&
        document.activeElement instanceof HTMLElement
      ) {
        pendingFocus.current = document.activeElement
      }
      const hashOnly =
        currentLocation.pathname === nextLocation.pathname &&
        currentLocation.search === nextLocation.search &&
        currentLocation.hash !== nextLocation.hash
      // 同頁錨點不卸載表單；自連結會換 key，仍須攔截。
      return !hashOnly
    },
  )
  const handledPop = useRef<string | null>(null)

  useLayoutEffect(() => {
    // 同步新草稿狀態，避免舊值攔住頁面更新後的第一個動作。
    activeChanges.current = hasUnsavedChanges
    return () => {
      // blocker 到 passive 清理才移除；已卸載的草稿不能攔新頁導覽。
      activeChanges.current = false
    }
  }, [hasUnsavedChanges])

  useEffect(() => {
    function captureLink(event: MouseEvent): void {
      if (
        !activeChanges.current ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target
      if (!(target instanceof Element)) return
      const link = target.closest<HTMLAnchorElement>('a[href]')
      if (!link || (link.target && link.target !== '_self')) return
      pendingFocus.current = link
    }

    function beforeUnload(event: BeforeUnloadEvent): void {
      if (!activeChanges.current) return
      event.preventDefault()
      event.returnValue = ''
    }

    document.addEventListener('click', captureLink, true)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      document.removeEventListener('click', captureLink, true)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [hasUnsavedChanges])

  useEffect(() => {
    if (!hasUnsavedChanges) {
      pendingFocus.current = null
      restoreFocusAfterReset.current = false
      if (blocker.state === 'blocked') {
        blocker.reset()
        handledPop.current = null
        return
      }
    }
    if (blocker.state !== 'blocked') {
      if (restoreFocusAfterReset.current) {
        restoreFocusAfterReset.current = false
        const target = pendingFocus.current
        pendingFocus.current = null
        if (
          target?.isConnected &&
          !target.matches(':disabled') &&
          !target.closest('[hidden], [inert]')
        ) {
          target.focus()
        }
      }
      handledPop.current = null
      return
    }
    if (blocker.location.key === location.key) return
    if (handledPop.current === blocker.location.key) return
    // Back／Forward 用原生確認；站內連結由頁內確認框處理。
    if (blockedAction !== 'POP') return
    handledPop.current = blocker.location.key
    const shouldLeave = window.confirm(popMessage)
    pendingFocus.current = null
    restoreFocusAfterReset.current = false
    if (shouldLeave) {
      blocker.proceed()
    } else {
      blocker.reset()
    }
  }, [
    blocker,
    blocker.state,
    blockedAction,
    hasUnsavedChanges,
    location.key,
    popMessage,
  ])

  return {
    pending: blocker.state === 'blocked' && blockedAction !== 'POP',
    stay: () => {
      if (blocker.state !== 'blocked') return
      const target = pendingFocus.current
      restoreFocusAfterReset.current = false
      if (target?.isConnected && target.matches(':disabled')) {
        restoreFocusAfterReset.current = true
      } else {
        pendingFocus.current = null
        if (target?.isConnected && !target.closest('[hidden], [inert]')) {
          target.focus()
        }
      }
      blocker.reset()
    },
    leave: () => {
      pendingFocus.current = null
      restoreFocusAfterReset.current = false
      if (blocker.state === 'blocked') blocker.proceed()
    },
    allowNavigation: (action) => {
      pendingFocus.current = null
      restoreFocusAfterReset.current = false
      allowNavigation.current = true
      try {
        action()
      } finally {
        allowNavigation.current = false
      }
    },
  }
}
