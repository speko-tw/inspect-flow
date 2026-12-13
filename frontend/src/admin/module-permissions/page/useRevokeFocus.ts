import { useEffect, useRef } from 'react'
import type { RevokeImpact } from '../api'

/** 等待使用者確認的收回請求；scope 決定確認框顯示在哪張卡片。 */
export type RevokeRequest = {
  code: string
  impact: RevokeImpact
  scope: 'access' | 'diagnostic'
}

/**
 * 收回權限確認框關閉後的焦點交還：優先回到觸發的按鈕，按鈕已消失
 * 或被停用時退回所屬區塊的標題。主頁只需把 ref 綁到畫面上。
 */
export function useRevokeFocus(revoke: RevokeRequest | null, busy: boolean) {
  const revokeTrigger = useRef<HTMLButtonElement>(null)
  const accessHeadingRef = useRef<HTMLHeadingElement>(null)
  const diagnosticHeadingRef = useRef<HTMLHeadingElement>(null)
  const revokeFocusPending = useRef<'access' | 'diagnostic' | null>(null)

  useEffect(() => {
    const scope = revokeFocusPending.current
    if (!scope || revoke || busy) return
    revokeFocusPending.current = null
    const trigger = revokeTrigger.current
    const target =
      trigger?.isConnected && !trigger.disabled
        ? trigger
        : scope === 'diagnostic'
          ? diagnosticHeadingRef.current
          : accessHeadingRef.current
    target?.focus({ preventScroll: true })
  }, [revoke, busy])

  return {
    revokeTrigger,
    accessHeadingRef,
    diagnosticHeadingRef,
    revokeFocusPending,
  }
}
