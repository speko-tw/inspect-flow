import { useEffect } from 'react'

/**
 * 開著 modal 時，讓 `document.body` 底下除了 modal 以外的區塊 `inert`
 * （UDS-R18、UDS-R26）：背景不能被 Tab 或點擊操作，焦點不會跑出對話框。
 *
 * `modal` 必須已是 `document.body` 的後代（例如以 portal 掛在 body），
 * 本 hook 只標記原本沒有 `inert` 的區塊，關閉時只還原自己標記的。
 */
export function useModalInert(active: boolean, modal: HTMLElement | null) {
  useEffect(() => {
    if (!active || !modal) return
    const marked: Element[] = []
    for (const child of Array.from(document.body.children)) {
      if (child === modal || child.contains(modal)) continue
      if (child.hasAttribute('inert')) continue
      child.setAttribute('inert', '')
      marked.push(child)
    }
    return () => marked.forEach((child) => child.removeAttribute('inert'))
  }, [active, modal])
}
