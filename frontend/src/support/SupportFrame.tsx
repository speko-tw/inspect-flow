// 支援頁的外框：頁首、返回連結與使用單位識別（SUP-R02、R05、R17）。
//
// 已登入與未登入的差異只有外框與預設值：已登入用共用頁首、返回
// 來源頁；未登入用簡化頁首、返回登入頁。內容、公開端點與回報區
// 完全相同；身分只由 `OptionalSession` 的能力旗標推導，不新增 API
// 呼叫。

import type { ReactNode, Ref } from 'react'
import { Link } from 'react-router'

import { landingPath } from '../auth/landing'
import { useOptionalSession } from '../auth/sessionContext'
import {
  DeploymentIdentity,
  readyProfile,
} from '../deployment/DeploymentIdentity'
import type { DeploymentProfileState } from '../deployment/useDeploymentProfile'
import AppHeader, { memberNavItems, SYSTEM_NAME } from '../layout/AppHeader'
import { BackLink } from '../layout/BackLink'
import { routeForPath, ROUTES } from '../routes'

/**
 * 支援頁共用外框：頁首（已登入）或登入頁品牌列（訪客）、返回連結、
 * 使用單位識別與環境標籤、標題與說明（SUP-R02、R05、R18、R19）。
 */
export default function SupportFrame({
  title,
  lead,
  from,
  deployment,
  titleRef,
  children,
}: {
  title: string
  lead: ReactNode
  /** 進入前的頁面（pathname）；直接開啟時是 `null`。 */
  from: string | null
  deployment: DeploymentProfileState
  /** 要把焦點移到標題時傳入（文章頁，SUP-R23）；有值時標題可程式聚焦。 */
  titleRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}) {
  const session = useOptionalSession()
  const back =
    session.kind === 'user'
      ? {
          to: from ?? landingPath(session.user),
          label: from
            ? `返回${routeForPath(from)?.title ?? '先前的頁面'}`
            : '返回我的首頁',
        }
      : { to: ROUTES.login.path, label: '返回登入頁' }
  return (
    <div className="support-shell">
      {session.kind === 'user' ? (
        <AppHeader
          navItems={memberNavItems(session.user)}
          navLabel={session.user.is_admin ? '管理功能' : '我的功能'}
          user={session.user}
        />
      ) : (
        <header className="app-header">
          <div className="app-header-bar">
            <Link className="topbar-brand" to={ROUTES.login.path}>
              {SYSTEM_NAME}
            </Link>
          </div>
        </header>
      )}
      <main className="support-page">
        <BackLink to={back.to}>{back.label}</BackLink>
        <DeploymentIdentity
          className="support-identity"
          profile={readyProfile(deployment)}
          showEnvironmentBadge
        />
        <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
          {title}
        </h1>
        <p className="support-lead">{lead}</p>
        {children}
      </main>
    </div>
  )
}
