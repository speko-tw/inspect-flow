import { useState, useContext, useEffect, type ReactNode } from 'react'
import { DeliveryDirtyContext } from './dirtyContext'
import { createPortal } from 'react-dom'
import { useModalInert } from '../../../ui/useModalInert'

/** 登記框沿用共用確認框，portal 讓背景可完整 inert。 */
export function DeliveryModal({ children }: { children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const { onRootChange } = useContext(DeliveryDirtyContext)
  useEffect(() => {
    onRootChange(root)
    return () => onRootChange(null)
  }, [root, onRootChange])
  useModalInert(true, root)
  return createPortal(
    <section className="report-delivery delivery-modal" ref={setRoot}>
      {children}
    </section>,
    document.body,
  )
}
