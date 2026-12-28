import { createContext, useContext, useEffect } from 'react'

/** 詳情頁集中使用既有離頁守衛，避免兩個對話框各自註冊 router blocker。 */
export const DeliveryDirtyContext = createContext<{
  onDirtyChange: (dirty: boolean) => void
  onRootChange: (root: HTMLElement | null) => void
}>({ onDirtyChange: () => {}, onRootChange: () => {} })

/** 對話框輸入與寫入中的狀態交由詳情頁保護；關閉後即解除。 */
export function useDeliveryDirty(dirty: boolean) {
  const { onDirtyChange } = useContext(DeliveryDirtyContext)
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])
}
