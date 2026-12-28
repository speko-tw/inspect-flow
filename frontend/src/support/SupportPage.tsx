import { Badge } from '../components'
import { Card } from '../components'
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
      lead="先選一個最像你現在的狀況，我們帶你找對的人。"
      title="支援"
    >
      <nav aria-label="本頁區塊" className="support-jump">
        <Link
          state={location.state}
          to={{ hash: '#contact', pathname: ROUTES.support.path }}
        >
          <Card className="support-jump-body">
            <span aria-hidden="true" className="support-num">
              <Badge>1</Badge>
            </span>
            <span>
              <strong className="card-name">
                登不進去、忘記密碼、看不到功能
              </strong>
              <small className="text-note">先問貴公司窗口 ↓</small>
            </span>
          </Card>
        </Link>
        <Link
          state={location.state}
          to={{ hash: '#help', pathname: ROUTES.support.path }}
        >
          <Card className="support-jump-body">
            <span aria-hidden="true" className="support-num">
              <Badge>2</Badge>
            </span>
            <span>
              <strong className="card-name">不知道怎麼操作</strong>
              <small className="text-note">查操作說明 ↓</small>
            </span>
          </Card>
        </Link>
        <Link
          state={location.state}
          to={{ hash: '#report', pathname: ROUTES.support.path }}
        >
          <Card className="support-jump-body">
            <span aria-hidden="true" className="support-num">
              <Badge>3</Badge>
            </span>
            <span>
              <strong className="card-name">
                畫面出錯、系統壞了、傳不上去
              </strong>
              <small className="text-note">回報給開發商 ↓</small>
            </span>
          </Card>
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
      <ReportSection
        from={from}
        initialEmail={
          session.kind === 'user' ? (session.user.email ?? '') : ''
        }
        contacts={
          state.status === 'ready' ? state.profile.support.contacts : []
        }
      />
      <LicensesSection />
    </SupportFrame>
  )
}
