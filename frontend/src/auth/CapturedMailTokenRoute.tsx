import type { ReactNode } from 'react'

import RouteLoadErrorBoundary from '../ui/RouteLoadErrorBoundary'
import type { ProductRoute } from '../routes'
import RequireAuth from './RequireAuth'
import { captureFragmentToken } from './mailToken'

/**
 * 需要登入的郵件確認頁：token 要在 `RequireAuth` 可能把人導去登入頁
 * 之前就讀進記憶體並移出網址（AUT-R57）。`RequireAuth` 帶 `from` 時再
 * 剔除片段，登入後回到不帶 token 的同一頁，由記憶體取回。
 */
export default function CapturedMailTokenRoute({
  purpose,
  route,
  children,
}: {
  purpose: string
  route: ProductRoute
  children: ReactNode
}) {
  captureFragmentToken(purpose)
  return (
    <RequireAuth key={purpose} route={route}>
      <RouteLoadErrorBoundary>{children}</RouteLoadErrorBoundary>
    </RequireAuth>
  )
}
