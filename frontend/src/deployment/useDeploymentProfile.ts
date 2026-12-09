// 讀取公開 profile 的 hook。載入中、成功、失敗三種狀態交給呼叫端
// 決定怎麼呈現：登入頁與首次設定頁失敗時退回通用版，支援頁窗口區
// 失敗時顯示「重試」。

import { useCallback, useEffect, useState } from 'react'

import { fetchDeploymentProfile, type DeploymentProfile } from './api'

/** profile 的載入狀態；失敗與載入中都不阻擋頁面其他部分。 */
export type DeploymentProfileState =
  | { status: 'loading' }
  | { status: 'ready'; profile: DeploymentProfile }
  | { status: 'error' }

/**
 * 載入公開 profile；`retry` 重新請求一次（支援頁窗口區的「重試」）。
 * 元件卸載後的回應會被丟棄。
 */
export function useDeploymentProfile(): {
  state: DeploymentProfileState
  retry: () => void
} {
  const [state, setState] = useState<DeploymentProfileState>({
    status: 'loading',
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchDeploymentProfile().then(
      (profile) => {
        if (!cancelled) setState({ status: 'ready', profile })
      },
      () => {
        if (!cancelled) setState({ status: 'error' })
      },
    )
    return () => {
      cancelled = true
    }
  }, [attempt])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((count) => count + 1)
  }, [])

  return { state, retry }
}
