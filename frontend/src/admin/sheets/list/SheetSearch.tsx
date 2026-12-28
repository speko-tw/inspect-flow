import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigation } from 'react-router'

/** 中文組字完整後才查詢，連續輸入共用一個延遲寫入。 */
export default function SheetSearch({
  value,
  onSearch,
}: {
  value: string
  onSearch: (value: string) => void
}) {
  const [source, setSource] = useState(value)
  const [text, setText] = useState(value)
  if (source !== value) {
    setSource(value)
    setText(value)
  }
  const [composing, setComposing] = useState(false)
  const location = useLocation()
  const navigation = useNavigation()
  const pendingPath = navigation.location?.pathname
  const latestSearch = useRef(onSearch)
  const route = useRef({
    pathname: location.pathname,
    pendingPath: undefined as string | undefined,
  })
  useLayoutEffect(() => {
    route.current = { pathname: location.pathname, pendingPath }
  }, [location.pathname, pendingPath])
  useEffect(() => {
    latestSearch.current = onSearch
  }, [onSearch])
  useEffect(() => {
    if (
      composing ||
      text === value ||
      (pendingPath && pendingPath !== location.pathname)
    )
      return
    const originPath = location.pathname
    const timer = window.setTimeout(() => {
      if (
        route.current.pathname !== originPath ||
        (route.current.pendingPath && route.current.pendingPath !== originPath)
      )
        return
      latestSearch.current(text)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text, value, composing, location.pathname, pendingPath])
  return (
    <input
      type="search"
      value={text}
      placeholder="分項名稱、檢查表、位置、送貨單號"
      onChange={(event) => {
        if (
          (event.nativeEvent as { isComposing?: boolean }).isComposing ===
          false
        ) {
          setComposing(false)
        }
        setText(event.target.value)
      }}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={(event) => {
        setText(event.currentTarget.value)
        setComposing(false)
      }}
      onBlur={() => setComposing(false)}
    />
  )
}
