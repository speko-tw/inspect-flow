import { useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ConfirmBox, type ConfirmBoxProps } from './ConfirmBox'
import { useModalInert } from './useModalInert'

/** 以共用確認框掛載 modal，背景停用、焦點循環並回到指定觸發者。 */
export function PortalConfirm({
  portalClassName,
  returnFocusId,
  successFocusId,
  ...props
}: ConfirmBoxProps & {
  portalClassName?: string
  returnFocusId?: string
  successFocusId?: string
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  useModalInert(true, host)
  function trap(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return
    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), ' +
          'textarea:not(:disabled), a[href], [tabindex="0"]',
      ),
    ).filter((node) => !node.closest('[hidden]'))
    const target = event.shiftKey ? controls.at(-1) : controls[0]
    const edge = event.shiftKey ? controls[0] : controls.at(-1)
    if (
      document.activeElement === edge ||
      !controls.includes(document.activeElement as HTMLElement)
    ) {
      event.preventDefault()
      target?.focus()
    }
  }
  return createPortal(
    <div ref={setHost} className={portalClassName} onKeyDown={trap}>
      <ConfirmBox
        {...props}
        role="dialog"
        modal
        onConfirm={async () => {
          const path = window.location.pathname
          await props.onConfirm()
          requestAnimationFrame(() => {
            const id = successFocusId ?? returnFocusId
            const target = id ? document.getElementById(id) : null
            if (
              !host?.isConnected &&
              window.location.pathname === path &&
              target &&
              !target.closest('[inert], [hidden]') &&
              !target.matches(':disabled')
            )
              target.focus({ preventScroll: true })
          })
        }}
        onCancel={() => {
          props.onCancel()
          if (returnFocusId)
            requestAnimationFrame(() => {
              document.getElementById(returnFocusId)?.focus()
            })
        }}
      />
    </div>,
    document.body,
  )
}
