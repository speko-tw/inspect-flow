// 登入、變更密碼、首次設定三頁共用的置中卡片版面。只負責外觀
// （系統名稱、標題、說明文字、卡片寬度），不含任何行為；樣式在
// `styles.css` 的 `.auth-page`、`.auth-card`。
//
// 登入頁與首次設定頁另可顯示使用單位識別（SUP-R17）：卡片頂端的
// Logo 與名稱，登入頁再加環境標籤徽章（SUP-R19）。資料來自公開的
// `GET /api/v1/deployment/profile`；失敗或沒有設定時退回通用版，
// 登入與首次設定照常（SUP-R14）。

import type { ReactNode } from 'react'

import { Card } from '../components'

import './AuthLayout.css'

import {
  DeploymentIdentity,
  EnvironmentBadge,
  readyProfile,
} from '../deployment/DeploymentIdentity'
import { useDeploymentProfile } from '../deployment/useDeploymentProfile'

const SYSTEM_TITLE = 'InspectFlow 工程查核系統'

/** 卡片頂端：使用單位識別加系統名稱（含環境標籤徽章）。 */
function DeploymentCardHeader({
  environmentBadge,
}: {
  environmentBadge: boolean
}) {
  const { state } = useDeploymentProfile()
  const profile = readyProfile(state)
  return (
    <>
      <DeploymentIdentity profile={profile} />
      <p className="text-note auth-brand">
        {SYSTEM_TITLE}
        {environmentBadge && profile ? (
          <>
            {' '}
            <EnvironmentBadge profile={profile} />
          </>
        ) : null}
      </p>
    </>
  )
}

export default function AuthLayout({
  title,
  lead,
  progress,
  back,
  wide = false,
  embedded = false,
  deploymentIdentity = false,
  environmentBadge = false,
  children,
}: {
  title: string
  /** 標題下方的一句說明。 */
  lead?: ReactNode
  /** 標題上方的進度（例如首次設定的步驟列）。 */
  progress?: ReactNode
  /** 卡片最上方的「返回X」連結（BackLink）。 */
  back?: ReactNode
  /** 內容較長的表單（例如新增使用者）用較寬的卡片。 */
  wide?: boolean
  /** 已登入設定頁沿用外層 main，避免巢狀主要地標。 */
  embedded?: boolean
  /** 在卡片頂端顯示使用單位的 Logo 與名稱（登入、首次設定）。 */
  deploymentIdentity?: boolean
  /** 同時顯示環境標籤徽章（登入卡片）；需搭配 `deploymentIdentity`。 */
  environmentBadge?: boolean
  children: ReactNode
}) {
  const Container = embedded ? 'section' : 'main'
  return (
    <Container className="auth-page">
      <Card className={wide ? 'auth-card auth-card-wide' : 'auth-card'}>
        {back}
        {deploymentIdentity ? (
          <DeploymentCardHeader environmentBadge={environmentBadge} />
        ) : (
          <p className="text-note auth-brand">{SYSTEM_TITLE}</p>
        )}
        {progress}
        <h1>{title}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
        {children}
      </Card>
    </Container>
  )
}
