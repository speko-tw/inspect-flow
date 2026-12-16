// 支援頁（SUP-R01～R12）：公開頁，三個區塊由上到下——① 先找你們公司
// 的窗口、② 自己找答案、③ 回報問題給開發商。手冊與 Q&A 是同一個
// 路由元件下的子頁面（`manual/ManualPages.tsx`）。
//
// 身分由外層的 `OptionalSession` 提供，未登入、必須改密碼與首次設定
// 尚未完成都能開。頁面內容、公開端點與回報區不分身分。

import { useEffect } from 'react'
import { Link, matchPath, useLocation, useNavigate } from 'react-router'

import { useOptionalSession } from '../auth/sessionContext'
import { useDeploymentProfile } from '../deployment/useDeploymentProfile'
import { routeForPath, ROUTES } from '../routes'
import { routePatternFor } from '../reportProblem'
import ContactSection from './ContactSection'
import HelpSection from './HelpSection'
import { hasManualPage } from './manualIndex'
import SupportContent from './manual/ManualPages'
import LicensesSection from './licenses/LicensesSection'
import { supportOriginFrom } from './origin'
import ReportSection from './ReportSection'
import SupportFrame from './SupportFrame'
import './support.css'

const SECTION_IDS = ['contact', 'help', 'report']

/**
 * 支援頁與手冊、Q&A 的路由元件（SUP-R01～R06）。
 *
 * 公開頁面：身分只決定外框與返回目標，不進入頁面內容。
 */
export default function SupportPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const session = useOptionalSession()
  const { state, retry } = useDeploymentProfile()
  const from = supportOriginFrom(location.state)
  const isHome = matchPath(
    { end: true, path: ROUTES.support.path },
    location.pathname,
  )

  // 錨點（#contact、#help、#report）：跳到區塊並把焦點移過去。
  // App 對有錨點的網址不會回捲到頁首。
  useEffect(() => {
    const id = location.hash.slice(1)
    if (!SECTION_IDS.includes(id)) return
    const target = document.getElementById(id)
    target?.scrollIntoView?.({ block: 'start' })
    target?.focus({ preventScroll: true })
  }, [location.hash, location.key])

  if (!isHome) {
    return <SupportContent deployment={state} from={from} />
  }

  return (
    <SupportFrame
      deployment={state}
      from={from}
      lead="遇到問題時，由上往下：先找貴公司窗口、再看說明、最後回報給開發商。"
      title="支援"
    >
      <nav aria-label="本頁區塊" className="support-jump">
        <Link
          state={location.state}
          to={{ hash: '#contact', pathname: ROUTES.support.path }}
        >
          1 聯絡窗口
        </Link>
        <Link
          state={location.state}
          to={{ hash: '#help', pathname: ROUTES.support.path }}
        >
          2 操作說明
        </Link>
        <Link
          state={location.state}
          to={{ hash: '#report', pathname: ROUTES.support.path }}
        >
          3 回報問題
        </Link>
      </nav>
      <ContactSection
        hasAdminManual={hasManualPage('admin-support-contacts')}
        isAdmin={session.kind === 'user' && session.user.is_admin}
        onReport={() =>
          navigate(
            { hash: '#report', pathname: ROUTES.support.path },
            { state: location.state },
          )
        }
        onRetry={retry}
        state={state}
      />
      <HelpSection
        fromLogin={from === ROUTES.login.path}
        fromTitle={from ? (routeForPath(from)?.title ?? null) : null}
        routePattern={from ? routePatternFor(from) : null}
      />
      <ReportSection from={from} />
      <LicensesSection />
    </SupportFrame>
  )
}
