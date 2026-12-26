import { useLayoutEffect, useRef, type ReactNode } from 'react'

/**
 * 徽章與標籤太長會以刪節號收尾；只有真的被截掉時才補上 `title`，
 * 滑鼠停留或長按就看得到完整文字。沒被截掉就不加，避免每個標籤都冒出提示。
 */
export function useTruncationTitle<T extends HTMLElement>(content: ReactNode) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const text = typeof content === 'string' ? content : undefined
    const update = () => {
      if (text && element.scrollWidth > element.clientWidth + 1) {
        element.title = text
      } else {
        element.removeAttribute('title')
      }
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [content])
  return ref
}
