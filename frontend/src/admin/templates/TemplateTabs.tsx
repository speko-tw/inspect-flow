import { useEffect, useState } from 'react'
import { Link, matchPath, useLocation } from 'react-router'

import type { CurrentUser } from '../../auth/api'
import {
  canBrowseTemplates,
  canManageTemplateLibrary,
} from '../../auth/landing'
import { getPendingCount, SUGGESTIONS_CHANGED } from './suggestions/api'
import { SUGGESTION_BASE, type SuggestionNavState } from './suggestions/paths'
import './TemplateTabs.css'

/** TPL-R09／R34：共用範本頁籤；個人歷程保留既有 settings 深連結。 */
export function TemplateTabs({ user }: { user: CurrentUser }) {
  const { pathname, key } = useLocation()
  const library = Boolean(matchPath('/templates', pathname))
  const review =
    pathname.startsWith(`${SUGGESTION_BASE.review}/`) ||
    pathname === SUGGESTION_BASE.review
  const mine =
    pathname.startsWith(`${SUGGESTION_BASE.mine}/`) ||
    pathname === SUGGESTION_BASE.mine
  const visible = canBrowseTemplates(user) && (library || review || mine)
  const manager = canManageTemplateLibrary(user)
  const [pending, setPending] = useState<{
    userId: string
    count: number | null
  } | null>(null)

  useEffect(() => {
    if (!visible || !manager) return
    let active = true
    let requestNo = 0
    const refresh = () => {
      const current = ++requestNo
      getPendingCount()
        .then(({ pending_count }) => {
          if (active && current === requestNo) {
            setPending({ userId: user.id, count: pending_count })
          }
        })
        .catch(() => {
          // 不把讀取失敗誤報成零件；清單入口仍可使用。
          if (active && current === requestNo) {
            setPending({ userId: user.id, count: null })
          }
        })
    }
    refresh()
    window.addEventListener(SUGGESTIONS_CHANGED, refresh)
    return () => {
      active = false
      window.removeEventListener(SUGGESTIONS_CHANGED, refresh)
    }
  }, [key, manager, user.id, visible])

  if (!visible) return null
  const count = pending?.userId === user.id ? pending.count : null
  return (
    <nav aria-label="範本頁籤" className="template-tabs">
      <Link aria-current={library ? 'page' : undefined} to="/templates">
        查核項目範本
      </Link>
      <Link
        aria-current={(manager ? review || mine : mine) ? 'page' : undefined}
        state={
          manager
            ? undefined
            : ({ origin: 'templates' } satisfies SuggestionNavState)
        }
        to={manager ? SUGGESTION_BASE.review : SUGGESTION_BASE.mine}
      >
        {manager ? '範本建議' : '我的範本建議'}
        {manager && count !== null && `（待審 ${count}）`}
      </Link>
    </nav>
  )
}
