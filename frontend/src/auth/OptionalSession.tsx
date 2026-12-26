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
import { SESSION_EXPIRED_EVENT } from '../http'
import { ROUTES } from '../routes'

/** 身分查詢超過這段時間還沒回來，才顯示載入提示。 */
export const LOADING_HINT_MS = 400

/** 身分查詢逾時：視同訪客，支援頁不能因為它慢而一直空白。 */
export const SESSION_TIMEOUT_MS = 5000

type Status = { kind: 'loading' } | OptionalSessionState

/**
 * 可選登入外殼：先查 `/auth/me`，已登入就提供 `CurrentUserProvider`，
 * 其餘一律當訪客；身分未回來之前，超過 `LOADING_HINT_MS` 才顯示輕量
 * 的載入提示，避免快速回應時閃一下。
 */
export default function OptionalSession({
  children,
}: {
  children: ReactNode
}) {
  const navigate = useNavigate()
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [showHint, setShowHint] = useState(false)

  useEffect(() => {
    let cancelled = false
    const hintTimer = setTimeout(() => {
      if (!cancelled) setShowHint(true)
    }, LOADING_HINT_MS)
    const settle = (next: OptionalSessionState) => {
      // 身分一確定就不再需要載入提示，避免它在計時器到點後才冒出來。
      clearTimeout(hintTimer)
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
      clearTimeout(hintTimer)
    }
  }, [])

  if (status.kind === 'loading') {
    return showHint ? (
      <main className="app-content">
        <p role="status">確認登入狀態中…</p>
      </main>
    ) : null
  }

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
          expire: () => {
            // 登入逾時不是登出：不 `markSignedOut`，上傳佇列因而保留。
            window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
            navigate(ROUTES.login.path, { replace: true })
          },
        }}
      >
        {children}
      </CurrentUserProvider>
    </OptionalSessionContext.Provider>
  )
}
