import { useEffect, useState } from 'react'

function isWide(): boolean {
  return window.matchMedia
    ? window.matchMedia('(min-width: 40rem)').matches
    : window.innerWidth >= 640
}

/** 收合區與 40rem 的 CSS 同步；旋轉螢幕後不會留下隱藏的篩選。 */
export function useWideSheetLayout(): boolean {
  const [wide, setWide] = useState(isWide)
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 40rem)')
    const update = () => setWide(isWide())
    media?.addEventListener('change', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      media?.removeEventListener('change', update)
      window.removeEventListener('resize', update)
    }
  }, [])
  return wide
}
