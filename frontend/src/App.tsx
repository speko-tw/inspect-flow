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
import CapturedMailTokenRoute from './auth/CapturedMailTokenRoute'
import MailReferrerPolicy from './auth/MailReferrerPolicy'
import {
  UploadQueueRoot,
  UploadQueueUser,
} from './field/uploadQueue/UploadQueueProvider'
import NotFoundPage from './NotFoundPage'
import RouteLoadErrorBoundary, {
  PageLoadError,
} from './ui/RouteLoadErrorBoundary'
import SetupGate from './setup/SetupGate'
import VersionFooter from './VersionFooter'
import { SESSION_EXPIRED_EVENT } from './http'
import { MaintenanceBanner } from './maintenance/MaintenanceBanner'
import { Notice } from './ui/Notice'
import { ROUTES } from './routes'

const AdminPage = lazy(() => import('./admin/AdminPage'))
const FieldPage = lazy(() => import('./field/FieldPage'))
const SheetResultsPage = lazy(
  () => import('./field/results/sheet/SheetResultsPage'),
)
const FieldSheetOfficePage = lazy(
  () => import('./field/evidence/FieldSheetOfficePage'),
)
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

/** SHT-R98：填寫頁與完成前檢視共用同一個已登入現場外殼。 */
function FieldRoute({ children }: { children?: ReactNode }) {
  return (
    <RequireAuth key="field" route={ROUTES.fieldShell}>
      <UploadQueueUser>
        <RouteLoadErrorBoundary>
          <FieldPage>{children}</FieldPage>
        </RouteLoadErrorBoundary>
      </UploadQueueUser>
    </RequireAuth>
  )
}

function AppShell() {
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
      <MailReferrerPolicy />
      <MaintenanceBanner />
      <div className="app-content">
        {sessionExpiredKey === location.key &&
        location.pathname !== '/login' ? (
          <Notice variant="error">
            登入狀態已失效。請用新分頁登入原帳號，保留這一頁的輸入。
            <Link
              state={{
                from: `${location.pathname}${location.search}${location.hash}`,
              }}
              to="/login"
              target="_blank"
              rel="noopener"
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
                  <UploadQueueUser>
                    <RouteLoadErrorBoundary>
                      <AdminPage />
                    </RouteLoadErrorBoundary>
                  </UploadQueueUser>
                </RequireAuth>
              }
            />
            <Route
              path={ROUTES.adminShell.path}
              element={
                <RequireAuth key="product-pages" route={ROUTES.adminShell}>
                  <UploadQueueUser>
                    <RouteLoadErrorBoundary>
                      <AdminPage />
                    </RouteLoadErrorBoundary>
                  </UploadQueueUser>
                </RequireAuth>
              }
            />
            <Route
              path={ROUTES.fieldSheetPhotos.path}
              element={
                <FieldRoute>
                  {new URLSearchParams(location.search).get('office') ===
                  '1' ? (
                    <FieldSheetOfficePage />
                  ) : undefined}
                </FieldRoute>
              }
            />
            <Route
              path={ROUTES.fieldSheetFill.path}
              element={
                <FieldRoute>
                  <SheetResultsPage />
                </FieldRoute>
              }
            />
            <Route
              path={ROUTES.fieldSheetReview.path}
              element={
                <FieldRoute>
                  <SheetResultsPage />
                </FieldRoute>
              }
            />
            <Route path={ROUTES.fieldShell.path} element={<FieldRoute />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </div>
      <VersionFooter />
    </div>
  )
}

/**
 * 管理登入、路由錯誤邊界與逾時提示，並呈現應用程式路由。照片上傳佇列
 * 在整個應用程式之上：現場與管理端之間換頁不中斷（SHT-R72），只有
 * 登出或換使用者才清空。
 */
export default function App() {
  return (
    <UploadQueueRoot>
      <AppShell />
    </UploadQueueRoot>
  )
}
