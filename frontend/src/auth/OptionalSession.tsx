// 「可選登入」外殼（SUP-R02）：支援頁在未登入、首次設定尚未完成與
// 必須改密碼的鎖定狀態下都要能開，所以不用 `RequireAuth`。
//
// 身分只靠既有的 `GET /api/v1/auth/me`（訪客回 401 是預期結果）；
// 查詢結果任何失敗（401、網路錯誤、5xx、逾時）一律當訪客，不導頁、
// 不顯示錯誤。已登入時沿用 `CurrentUserProvider`，讓共用頁首的登出
// 按鈕與外觀偏好照常運作。

import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'

import { fetchCurrentUser } from './api'
import {
  OptionalSessionContext,
  type OptionalSessionState,
} from './sessionContext'
import { markSignedOut, rememberUser } from './sessionMemory'
import { CurrentUserProvider } from './useCurrentUser'
import { ROUTES } from '../routes'

/** 身分查詢逾時：視同訪客，支援頁不能因為它慢而一直空白。 */
export const SESSION_TIMEOUT_MS = 5000

type Status = { kind: 'loading' } | OptionalSessionState

export default function OptionalSession({
  children,
}: {
  children: ReactNode
}) {
  const navigate = useNavigate()
  const [status, setStatus] = useState<Status>({ kind: 'loading' })

  useEffect(() => {
    let cancelled = false
    const settle = (next: OptionalSessionState) => {
      if (!cancelled)
        setStatus((current) => (current.kind === 'loading' ? next : current))
    }
    const timer = setTimeout(
      () => settle({ kind: 'guest' }),
      SESSION_TIMEOUT_MS,
    )
    fetchCurrentUser().then(
      (user) => {
        if (user !== null) rememberUser(user.id)
        settle(user ? { kind: 'user', user } : { kind: 'guest' })
      },
      () => settle({ kind: 'guest' }),
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  if (status.kind === 'loading') return null

  if (status.kind === 'guest') {
    return (
      <OptionalSessionContext.Provider value={status}>
        {children}
      </OptionalSessionContext.Provider>
    )
  }

  return (
    <OptionalSessionContext.Provider value={status}>
      <CurrentUserProvider
        value={{
          user: status.user,
          clear: () => {
            // 在支援頁登出：之後的登入一律去落點，不沿用任何原頁面
            // （與 `RequireAuth` 的主動登出相同，#489）。
            markSignedOut()
            navigate(ROUTES.login.path, { replace: true })
          },
        }}
      >
        {children}
      </CurrentUserProvider>
    </OptionalSessionContext.Provider>
  )
}
