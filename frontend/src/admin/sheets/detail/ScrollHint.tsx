import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * 分頁放不下時，在還有內容的那一端淡出，提示可以左右滑。
 * 只包住內層的 `[role=tablist]`（共用 PageTabs 本身會橫向捲動），
 * 位置變化由捲動與尺寸事件回報，不在 effect 本體同步設狀態。
 */
export default function ScrollHint({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ start: false, end: false })
  // 和畫面同時掛上監聽；晚一步的話，剛出現就捲動會漏掉提示。
  useLayoutEffect(() => {
    const list = root.current?.querySelector<HTMLElement>('[role="tablist"]')
    if (!list) return
    const update = () =>
      setMore({
        start: list.scrollLeft > 1,
        end: list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
      })
    list.addEventListener('scroll', update, { passive: true })
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(list)
    window.addEventListener('resize', update)
    return () => {
      list.removeEventListener('scroll', update)
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [])
  return (
    <div
      ref={root}
      className="sheet-tabs-hint"
      data-more-start={more.start || undefined}
      data-more-end={more.end || undefined}
    >
      {children}
    </div>
  )
}
