import {
  Children,
  Fragment,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from 'react'
import { keepTogether } from './NoBreak'
import './patterns.css'

/** 把 Fragment 攤平再數：呼叫端常把兩三顆按鈕包在 `<>` 裡傳進來。 */
function countActions(children: ReactNode): number {
  return Children.toArray(children).reduce<number>(
    (total, child) =>
      total +
      (isValidElement<{ children?: ReactNode }>(child) &&
      child.type === Fragment
        ? countActions(child.props.children)
        : 1),
    0,
  )
}

/** UDS-R24：只有操作列 sticky；回饋與確認留在呼叫端的文流內。
 * @remarks 實量高度供舊頁尾與捲動留白共用；鍵盤縮小視窗時回到文流。
 *
 * v0.8.0 起至多三個操作（開查驗單的［取消］［先存草稿］［建立並派出］）：
 * 手機三個時，退出類兩顆並排在上、主要鈕自成一行在下（仍是最後一顆）；
 * 手機的流程表單仍以兩個為常態，第三顆只給需要「取消」的精靈類頁面。
 * `stacked` 是電腦的側欄版：垂直排列、不 sticky，手機照常是底部列。
 * `note` 是列上方的一行說明（張數、停用原因），以 `aria-describedby`
 * 關聯整組（UDS-R27）；列內的停用鈕可另用 `noteId` 指向同一段文字。
 */
export function BottomBar({
  children,
  className,
  hidden,
  stacked = false,
  note,
  noteId,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  stacked?: boolean
  note?: ReactNode
  noteId?: string
}) {
  const bar = useRef<HTMLDivElement>(null)
  const generatedNoteId = useId()
  const resolvedNoteId = noteId ?? generatedNoteId
  const count = countActions(children)
  // 呼叫端的配置錯誤應在開發期提示，不讓正式作答流程整頁中斷。
  if (import.meta.env.DEV && count > 3)
    console.error('BottomBar 至多提供三個操作')
  useLayoutEffect(() => {
    const element = bar.current
    if (!element || hidden) return
    const root = document.documentElement
    const previous = root.style.getPropertyValue('--field-action-bar-height')
    const viewport = window.visualViewport
    function measure() {
      if (!element) return
      // 此比例是保守退回文流的條件，iOS 真機門檻仍需協調者驗證。
      element.dataset.keyboardOpen = String(
        Boolean(viewport && viewport.height < window.innerHeight * 0.75),
      )
      const height = element.getBoundingClientRect().height
      const safeArea =
        Number.parseFloat(
          getComputedStyle(element).getPropertyValue('--bottom-bar-safe-area'),
        ) || 0
      if (height > 0)
        root.style.setProperty(
          '--field-action-bar-height',
          `${Math.max(0, height - safeArea)}px`,
        )
    }
    measure()
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(measure)
    observer?.observe(element)
    window.addEventListener('resize', measure)
    viewport?.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      viewport?.removeEventListener('resize', measure)
      if (previous)
        root.style.setProperty('--field-action-bar-height', previous)
      else root.style.removeProperty('--field-action-bar-height')
    }
  }, [hidden, count])
  // 權限或流程切換後沒有操作時，不留下空白 sticky 區塊。
  if (count === 0) return null
  return (
    <div
      role="group"
      {...props}
      ref={bar}
      hidden={hidden}
      data-bottom-bar
      data-actions={count}
      data-stacked={stacked || undefined}
      data-has-note={note ? true : undefined}
      aria-describedby={note ? resolvedNoteId : props['aria-describedby']}
      className={['bottom-bar', className].filter(Boolean).join(' ')}
    >
      {note ? (
        <p id={resolvedNoteId} className="bottom-bar-note">
          {keepTogether(note)}
        </p>
      ) : null}
      {children}
    </div>
  )
}
