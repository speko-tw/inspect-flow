import { useLayoutEffect } from 'react'
import { useLocation } from 'react-router'

const LINK_PAGES = new Set([
  '/accept-invitation',
  '/reset-password',
  '/verify-email',
  '/confirm-email-change',
  '/confirm-password-change',
])

/** AUT-R57：SPA 內導覽也套用連結頁政策，離開時恢復一般頁面的政策。 */
export default function MailReferrerPolicy() {
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    const linked = LINK_PAGES.has(pathname.replace(/\/$/, ''))
    const existing = document.querySelector<HTMLMetaElement>(
      'meta[name="referrer"]',
    )
    const previous = existing?.content
    if (!linked && previous !== 'no-referrer') return
    const meta = existing ?? document.createElement('meta')
    meta.name = 'referrer'
    // HTML 初次回應可能也是 no-referrer；SPA 離開後回到既有 Nginx 預設。
    meta.content = linked ? 'no-referrer' : 'strict-origin-when-cross-origin'
    if (!existing) document.head.append(meta)
    return () => {
      if (existing) existing.content = previous ?? ''
      else meta.remove()
    }
  }, [pathname])
  return null
}
