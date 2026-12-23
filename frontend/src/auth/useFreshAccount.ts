import { useEffect, useState } from 'react'

import { fetchCurrentUser, type CurrentUser } from './api'
import { useCurrentUser } from './useCurrentUser'

/**
 * 設定頁用：email 與驗證狀態會在別的頁（確認連結）被改掉，
 * context 裡的使用者可能是舊的，所以進頁時重抓一次 `/auth/me`。
 * 抓失敗就沿用 context 的值，不顯示錯誤、也不擋任何操作。
 */
export function useFreshAccount(): CurrentUser {
  const { user } = useCurrentUser()
  const [fresh, setFresh] = useState<CurrentUser | null>(null)
  useEffect(() => {
    let active = true
    fetchCurrentUser()
      .then((value) => {
        if (active && value) setFresh(value)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])
  return fresh ?? user
}
