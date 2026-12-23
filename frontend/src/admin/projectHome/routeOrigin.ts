import { useCallback, useLayoutEffect, useRef } from 'react'
import {
  useLocation,
  useNavigate,
  type NavigateOptions,
  type To,
} from 'react-router'

/**
 * 專案頁返回來源的導覽欄位（全部專案、專案管理清單）。
 * 這些欄位要跨頁籤與頁內導覽保留，不是一次性指令。
 */
const ORIGIN_KEYS = [
  'returnTo',
  'consoleSearch',
  'projectListReturnTo',
  'returnQuery',
] as const

/** 只取出返回來源欄位；其他一次性指令（提示、焦點等）一律丟掉。 */
export function pickOrigin(state: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  if (typeof state !== 'object' || state === null) return result
  for (const key of ORIGIN_KEYS)
    if (key in state) result[key] = (state as Record<string, unknown>)[key]
  return result
}

/** 導覽 state 是否還有待清除的一次性欄位（只剩來源時為 false）。 */
export function hasOneTimeState(state: unknown): boolean {
  if (typeof state !== 'object' || state === null) return false
  return Object.keys(state).some(
    (key) => !(ORIGIN_KEYS as readonly string[]).includes(key),
  )
}

/** 清除一次性欄位後要寫回的 state：保留來源，沒有來源時為 null。 */
export function settledState(state: unknown): Record<string, unknown> | null {
  const origin = pickOrigin(state)
  return Object.keys(origin).length ? origin : null
}

/**
 * 頁內導覽用：新的 state 預設帶著目前的返回來源，
 * 否則按「查核計畫」內的連結後專案頁就退回「我的專案」。
 */
export function useOriginNavigate() {
  const navigate = useNavigate()
  const location = useLocation()
  const stateRef = useRef(location.state)
  useLayoutEffect(() => {
    stateRef.current = location.state
  }, [location.state])
  return useCallback(
    (to: To | number, options?: NavigateOptions) => {
      if (typeof to === 'number') return navigate(to)
      const origin = pickOrigin(stateRef.current)
      const own = options?.state
      const merged =
        Object.keys(origin).length === 0
          ? own
          : { ...origin, ...(typeof own === 'object' && own ? own : {}) }
      return navigate(to, { ...options, state: merged })
    },
    [navigate],
  )
}
