import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import {
  Link,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from 'react-router'

import AcceptInvitationPage from './auth/AcceptInvitationPage'
import ConfirmEmailChangePage from './auth/ConfirmEmailChangePage'
import ConfirmPasswordChangePage from './auth/ConfirmPasswordChangePage'
import ForgotPasswordPage from './auth/ForgotPasswordPage'
import HomeRedirect from './auth/HomeRedirect'
import LoginPage from './auth/LoginPage'
import OptionalSession from './auth/OptionalSession'
import RequireAuth from './auth/RequireAuth'
import ResetPasswordPage from './auth/ResetPasswordPage'
import VerifyEmailPage from './auth/VerifyEmailPage'
import { captureFragmentToken } from './auth/mailToken'
import NotFoundPage from './NotFoundPage'
import RouteLoadErrorBoundary, {
  PageLoadError,
} from './ui/RouteLoadErrorBoundary'
import SetupGate from './setup/SetupGate'
import VersionFooter from './VersionFooter'
import { SESSION_EXPIRED_EVENT } from './http'
import { MaintenanceBanner } from './maintenance/MaintenanceBanner'
import { Notice } from './ui/Notice'
import { ROUTES, type ProductRoute } from './routes'

const AdminPage = lazy(() => import('./admin/AdminPage'))
const FieldPage = lazy(() => import('./field/FieldPage'))
const SetupPage = lazy(() => import('./setup/SetupPage'))
const SupportPage = lazy(() => import('./support/SupportPage'))

/**
 * 支援頁、手冊與 Q&A 的公開外殼（SUP-R01、R02）：不需登入，也不被
 * 導向登入、首次設定或改密碼；支援與手冊整包 lazy-load（SUP-R14）。
 */
function SupportRoute() {
  return (
    <OptionalSession>
      <RouteLoadErrorBoundary>
        <SupportPage />
      </RouteLoadErrorBoundary>
    </OptionalSession>
  )
}

/**
 * 需要登入的郵件確認頁：token 要在 `RequireAuth` 可能把人導去登入頁
 * 之前就讀進記憶體並移出網址（AUT-R57），否則 fragment 會跟著 `from`
 * 寫進歷程。這個外層元件先取，再交給 `RequireAuth`。
 */
function CapturedMailTokenRoute({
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

/** 管理登入、路由錯誤邊界與逾時提示，並呈現應用程式路由。 */
export default function App() {
  const [preloadFailed, setPreloadFailed] = useState(false)
  const [sessionExpiredKey, setSessionExpiredKey] = useState<string | null>(
    null,
  )
  const location = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    const handlePreloadError = (event: Event) => {
      event.preventDefault()
      setPreloadFailed(true)
    }

    window.addEventListener('vite:preloadError', handlePreloadError)
    return () => {
      window.removeEventListener('vite:preloadError', handlePreloadError)
    }
  }, [])

  useEffect(() => {
    const handleSessionExpired = () => setSessionExpiredKey(location.key)
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    }
  }, [location.key])

  useEffect(() => {
    // PUSH 進入新頁面從頂端開始；POP 留給瀏覽器與 Field／Progress 頁面還原。
    if (navigationType !== 'PUSH') return
    // 有錨點的網址（支援頁的 #contact、#report）由頁面自己捲到錨點。
    if (location.hash) return
    const state = location.state as {
      notice?: unknown
      planningNotice?: unknown
      projectNotice?: unknown
      zoneNotice?: unknown
    } | null
    // 有目的地回饋時讓 Notice／頁面自己的 reveal 定位，避免被歸零蓋掉。
    if (
      state?.notice ||
      state?.planningNotice ||
      state?.projectNotice ||
      state?.zoneNotice
    )
      return
    window.scrollTo(0, 0)
  }, [location.hash, location.key, location.state, navigationType])

  if (preloadFailed) {
    return (
      <div className="app-root">
        <div className="app-content">
          <PageLoadError variant="updated" />
        </div>
        <VersionFooter />
      </div>
    )
  }

  return (
    <div className="app-root">
      <MaintenanceBanner />
      <div className="app-content">
        {sessionExpiredKey === location.key &&
        location.pathname !== '/login' ? (
          <Notice variant="error">
            登入狀態已失效。
            <Link
              state={{
                from: `${location.pathname}${location.search}${location.hash}`,
              }}
              to="/login"
            >
              重新登入
            </Link>
          </Notice>
        ) : null}
        <Suspense fallback={null}>
          <Routes>
            <Route path="/admin/*" element={<NotFoundPage />} />
            <Route path="/field/*" element={<NotFoundPage />} />
            <Route path="/change-password/*" element={<NotFoundPage />} />
            <Route
              path={ROUTES.home.path}
              element={
                <SetupGate>
                  <HomeRedirect />
                </SetupGate>
              }
            />
            <Route
              path={ROUTES.login.path}
              element={
                <SetupGate>
                  <LoginPage />
                </SetupGate>
              }
            />
            <Route
              path={ROUTES.setup.path}
              element={
                <RouteLoadErrorBoundary>
                  <SetupPage />
                </RouteLoadErrorBoundary>
              }
            />
            <Route
              path={ROUTES.forgotPassword.path}
              element={<ForgotPasswordPage />}
            />
            <Route
              path={ROUTES.resetPassword.path}
              element={<ResetPasswordPage />}
            />
            <Route
              path={ROUTES.verifyEmail.path}
              element={<VerifyEmailPage />}
            />
            <Route
              path={ROUTES.acceptInvitation.path}
              element={<AcceptInvitationPage />}
            />
            <Route
              path={ROUTES.confirmEmailChange.path}
              element={
                <CapturedMailTokenRoute
                  purpose="change_email"
                  route={ROUTES.confirmEmailChange}
                >
                  <ConfirmEmailChangePage />
                </CapturedMailTokenRoute>
              }
            />
            <Route
              path={ROUTES.confirmPasswordChange.path}
              element={
                <CapturedMailTokenRoute
                  purpose="change_password"
                  route={ROUTES.confirmPasswordChange}
                >
                  <ConfirmPasswordChangePage />
                </CapturedMailTokenRoute>
              }
            />
            <Route path={ROUTES.support.path} element={<SupportRoute />} />
            <Route
              path={ROUTES.supportManual.path}
              element={<SupportRoute />}
            />
            <Route
              path={ROUTES.supportManualPage.path}
              element={<SupportRoute />}
            />
            <Route path={ROUTES.supportFaq.path} element={<SupportRoute />} />
            <Route
              path={ROUTES.supportFaqItem.path}
              element={<SupportRoute />}
            />
            <Route
              path={`${ROUTES.settings.path}/*`}
              element={
                <RequireAuth key="settings" route={ROUTES.settings}>
                  <RouteLoadErrorBoundary>
                    <AdminPage />
                  </RouteLoadErrorBoundary>
                </RequireAuth>
              }
            />
            <Route
              path={ROUTES.adminShell.path}
              element={
                <RequireAuth key="product-pages" route={ROUTES.adminShell}>
                  <RouteLoadErrorBoundary>
                    <AdminPage />
                  </RouteLoadErrorBoundary>
                </RequireAuth>
              }
            />
            <Route
              path={ROUTES.fieldShell.path}
              element={
                <RequireAuth key="field" route={ROUTES.fieldShell}>
                  <RouteLoadErrorBoundary>
                    <FieldPage />
                  </RouteLoadErrorBoundary>
                </RequireAuth>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </div>
      <VersionFooter />
    </div>
  )
}
