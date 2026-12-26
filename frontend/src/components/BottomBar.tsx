import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type HTMLAttributes,
  type ReactNode,
} from 'react'
import { keepTogether } from './NoBreak'
import './patterns.css'

const DESKTOP = '(min-width: 40.0625rem)'

function subscribeDesktop(callback: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(DESKTOP)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

function isDesktop() {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia(DESKTOP).matches
  )
}

/**
 * 把 Fragment 攤平成一串**帶穩定 key** 的元素：key 由「所在位置」決定，跟排列順序
 * 無關。電腦直排與手機橫排只換陣列順序，React 認得是同一批節點、不重建，焦點與
 * 輸入狀態才不會在旋轉或縮放視窗時掉掉（direct、Fragment、帶 key 的 Fragment 都一樣）。
 */
function flatten(children: ReactNode, prefix = ''): ReactNode[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [child]
    if (child.type === Fragment)
      return flatten(child.props.children, `${prefix}${child.key}/`)
    return [cloneElement(child, { key: `${prefix}${child.key}` })]
  })
}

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

/**
 * 底列下方「只有空白」的距離：從底列往上走，只要它是父層的最後一個子元素，
 * 就把父層的下內距、下框線與下外距加起來。sticky 會被父層的內容框收住，
 * 捲到底時底列會比視窗底緣高出這段距離（座標跳動）；用相同大小的負下外距
 * 讓底列可以貼到視窗底（文件高度不變，底列蓋在空白處）。底列後面還有別的
 * 內容（例如頁尾）就不補，維持自然位置，不蓋住內容。
 */
export function emptySpaceBelow(element: HTMLElement): number {
  let bleed = 0
  let node: HTMLElement = element
  while (node.parentElement && node.parentElement !== document.body) {
    const parent: HTMLElement = node.parentElement
    if (parent.lastElementChild !== node) break
    const style = getComputedStyle(parent)
    bleed +=
      (Number.parseFloat(style.paddingBottom) || 0) +
      (Number.parseFloat(style.borderBottomWidth) || 0) +
      (Number.parseFloat(style.marginBottom) || 0)
    // 父層會裁切溢出（overflow 不是 visible）：底列只能伸進它自己的內距，
    // 再往外的空白不能算，否則底部會被裁掉。
    if (style.overflowY !== 'visible') break
    node = parent
  }
  return Math.max(0, bleed)
}

/** UDS-R24：只有操作列 sticky；回饋與確認留在呼叫端的文流內。
 * @remarks 實量高度供舊頁尾與捲動留白共用；鍵盤縮小視窗時回到文流。
 *
 * 手機最多兩個操作（UDS-R23、R24），退出由頁首的返回承擔；`stacked` 是電腦的
 * 側欄版（垂直排列、不 sticky），這時才可以多一個只在電腦出現的操作
 * （`desktopOnly`，例：［取消］），總共三個。DOM 順序是［退出類］［主要鈕］，橫排時就是視覺順序；
 * 直向排列（電腦側欄版）時元件依視窗寬度反轉 DOM 順序，主要鈕在最上面、Tab 先到，
 * 視覺與鍵盤順序一致；不用 CSS 反轉、不用正 tabindex。`note` 是列上方的一行說明（張數、停用原因），以
 * `aria-describedby` 關聯整組（UDS-R27）；列內的停用鈕可另用 `noteId` 指向同一段文字。
 */
export function BottomBar({
  children,
  className,
  hidden,
  stacked = false,
  note,
  noteId,
  desktopOnly,
  split = 'weighted',
  desktopSticky = false,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  /**
   * 手機兩個操作的欄寬：預設 1:2（左邊退出、右邊主要）；`content` 依文字寬度分，
   * 給「［暫存離開］［完成查驗（還剩 N 項）］」這種其中一顆字比較長的列。
   */
  split?: 'weighted' | 'content'
  stacked?: boolean
  note?: ReactNode
  noteId?: string
  /** 只在電腦側欄出現的退出類操作；手機不顯示（退出走頁首返回）。 */
  desktopOnly?: ReactNode
  /**
   * 電腦版也黏在視窗底部。**只給「表單與精靈」**：捲長表單時送出鈕一直在；
   * 檢視頁的主要動作放在標題或動作列，電腦版底列不固定（手機才固定底部，
   * 所有底列都一樣）。預設 false，避免檢視頁在內容中間形成橫條、蓋住分頁列。
   */
  desktopSticky?: boolean
}) {
  const bar = useRef<HTMLDivElement>(null)
  const generatedNoteId = useId()
  const resolvedNoteId = noteId ?? generatedNoteId
  const count = countActions(children)
  // 電腦側欄版是直排、主要鈕在最上面：DOM 順序要跟視覺順序一致（Tab 才會先到
  // 最上面的主要鈕），所以直排時反轉順序；手機是橫排，維持［退出］［主要］。
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    isDesktop,
    () => false,
  )
  const verticalOrder = stacked && desktop
  // 跨斷點時瀏覽器搬動節點可能讓焦點掉到 body：記住底列內最後聚焦的元素，順序換完
  // 後若焦點掉到 body 就還給它；使用者點了別處（pointerdown）或焦點明確移到底列外
  // 就忘記，不會硬搶焦點。
  const lastFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const forget = () => {
      lastFocus.current = null
    }
    document.addEventListener('pointerdown', forget, true)
    return () => document.removeEventListener('pointerdown', forget, true)
  }, [])
  useLayoutEffect(() => {
    const target = lastFocus.current
    if (
      target?.isConnected &&
      (!document.activeElement || document.activeElement === document.body)
    )
      target.focus({ preventScroll: true })
  }, [verticalOrder])
  // 呼叫端的配置錯誤應在開發期提示，不讓正式作答流程整頁中斷。
  if (import.meta.env.DEV && count > 2)
    console.error('BottomBar 手機至多提供兩個操作（取消請用頁首返回）')
  if (import.meta.env.DEV && desktopOnly && !stacked)
    console.error('BottomBar 的 desktopOnly 只能搭配 stacked 使用')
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
      element.style.setProperty(
        '--bottom-bar-bleed',
        `${emptySpaceBelow(element)}px`,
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
  const items = flatten(children)
  const exit = desktopOnly ? (
    <div key="desktop-only" className="bottom-bar-desktop-only">
      {desktopOnly}
    </div>
  ) : null
  // 同一個陣列、同一批 key，只有順序不同：直排［主要…退出類…取消］，橫排［取消…退出類…主要］。
  const ordered = verticalOrder
    ? [...items.toReversed(), exit]
    : [exit, ...items]
  return (
    <div
      role="group"
      {...props}
      ref={bar}
      hidden={hidden}
      data-bottom-bar
      onFocus={(event) => {
        lastFocus.current = event.target as HTMLElement
        props.onFocus?.(event)
      }}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && !event.currentTarget.contains(next))
          lastFocus.current = null
        props.onBlur?.(event)
      }}
      data-actions={count}
      data-stacked={stacked || undefined}
      data-desktop-sticky={desktopSticky || undefined}
      data-split={split === 'content' ? 'content' : undefined}
      data-has-note={note ? true : undefined}
      aria-describedby={note ? resolvedNoteId : props['aria-describedby']}
      className={['bottom-bar', className].filter(Boolean).join(' ')}
    >
      {note ? (
        <p id={resolvedNoteId} className="bottom-bar-note">
          {keepTogether(note)}
        </p>
      ) : null}
      {ordered}
    </div>
  )
}
