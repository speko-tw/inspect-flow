import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useModalInert } from '../../../ui/useModalInert'

/** 登記框沿用共用確認框，portal 讓背景可完整 inert。 */
export function DeliveryModal({ children }: { children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  useModalInert(true, root)
  return createPortal(
    <section className="report-delivery delivery-modal" ref={setRoot}>
      {children}
    </section>,
    document.body,
  )
}
