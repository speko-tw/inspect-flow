import { useEffect, useRef, type RefObject } from 'react'

import { revealElement } from './reveal'

/** 隱藏或 inert 的來源與結果不參與可見焦點路徑。 */
function unavailable(element: HTMLElement): boolean {
  if (!element.isConnected || element.closest('[hidden], [inert]')) return true
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node)
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    )
      return true
  }
  return false
}

/** UDS-R18：揭露操作結果，錯誤聚焦且成功預設不搶焦點。 */
export function useFeedbackReveal({
  ref,
  variant,
  autoReveal = true,
  preserveInputFocus = false,
  focusResult = false,
  requestKey,
  sourceElement,
}: {
  ref: RefObject<HTMLElement | null>
  variant: 'success' | 'error' | 'info'
  autoReveal?: boolean
  preserveInputFocus?: boolean
  focusResult?: boolean
  requestKey?: unknown
  /** 成功後來源消失時，依提交後 DOM 狀態承接焦點。 */
  sourceElement?: HTMLElement | null
}) {
  const previous = useRef<{
    variant: string
    text: string
    key: unknown
    autoReveal: boolean
    focusResult: boolean
    sourceRemoved: boolean
  } | null>(null)
  useEffect(() => {
    const element = ref.current
    // hidden 分支可能保留 DOM；不可在此消耗首次可見時的揭露。
    if (!element || unavailable(element)) {
      previous.current = null
      return
    }
    const text = element.textContent ?? ''
    const sourceRemoved = Boolean(
      variant !== 'error' && sourceElement && unavailable(sourceElement),
    )
    const previousValue = previous.current
    if (
      previousValue?.variant === variant &&
      previousValue.text === text &&
      previousValue.autoReveal === autoReveal &&
      previousValue.focusResult === focusResult &&
      previousValue.sourceRemoved === sourceRemoved &&
      (requestKey === undefined || previousValue.key === requestKey)
    )
      return
    previous.current = {
      variant,
      text,
      key: requestKey,
      autoReveal,
      focusResult,
      sourceRemoved,
    }
    if (!autoReveal) return
    revealElement(element)
    const activeInput = document.activeElement?.closest<HTMLElement>(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
    )
    const editing = activeInput && !unavailable(activeInput)
    if (
      (variant === 'error' || focusResult || sourceRemoved) &&
      !((preserveInputFocus || sourceRemoved) && editing)
    ) {
      element?.focus({ preventScroll: true })
    }
  })
}
