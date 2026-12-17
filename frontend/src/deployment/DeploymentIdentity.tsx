// 使用單位識別（SUP-R17、R19、R46）：Logo、名稱與環境標籤徽章。
//
// 用在登入頁、首次設定頁卡片頂端、支援頁頁首與登入後的無權限歡迎頁
// （後者傳 `caption`，名稱與小字垂直堆疊）；SPEKO 頁尾不接受任何設定
// 輸入（SUP-R20），所以頁尾元件不會 import 這裡。profile 沒載入、載入
// 失敗或根本沒有資料時退回通用版，不顯示錯誤：沒有 `caption` 時回傳
// null，有 `caption` 時只剩那一行。使用單位的 `display_name` 只用來
// 顯示，不作為任何驗證、授權或邏輯判斷依據（SUP-R18）。

import { useState } from 'react'

import { deploymentLogoUrl, type DeploymentProfile } from './api'
import type { DeploymentProfileState } from './useDeploymentProfile'
import './deployment.css'

/** 只有 Logo、沒有 `logo_alt` 與名稱時的最後備援替代文字。 */
export const FALLBACK_LOGO_ALT = '使用單位標誌'

/** 環境標籤徽章：純文字，色彩不由使用單位指定（SUP-R19）。 */
export function EnvironmentBadge({ profile }: { profile: DeploymentProfile }) {
  const label = profile.identity.environment_label
  return label ? <span className="deployment-env-badge">{label}</span> : null
}

/** 取出 ready 狀態的 profile；其他狀態一律當通用版。 */
export function readyProfile(
  state: DeploymentProfileState,
): DeploymentProfile | null {
  return state.status === 'ready' ? state.profile : null
}

function DeploymentLogoImages({
  logo,
  alt,
  onError,
}: {
  logo: NonNullable<DeploymentProfile['branding']['logo']>
  alt: string
  onError: () => void
}) {
  // 淺深色兩張 <img> 都放進 DOM，由 CSS 依主題切換，不用 JavaScript
  // （SUP-R17）；被隱藏的那張不會進輔助科技的讀取樹。沒有深色版時
  // 同一張圖在深色主題放在白底板上，不反相、不改色。
  const dark = logo.dark
  const style = (image: { width: number; height: number }) => ({
    aspectRatio: `${image.width} / ${image.height}`,
  })
  return (
    <span
      className={
        dark ? 'deployment-logo' : 'deployment-logo deployment-logo--plate'
      }
    >
      <img
        alt={alt}
        className="deployment-logo__img deployment-logo__img--light"
        height={logo.light.height}
        onError={onError}
        src={deploymentLogoUrl('light', logo.light)}
        style={style(logo.light)}
        width={logo.light.width}
      />
      {dark ? (
        <img
          alt={alt}
          className="deployment-logo__img deployment-logo__img--dark"
          height={dark.height}
          onError={onError}
          src={deploymentLogoUrl('dark', dark)}
          style={style(dark)}
          width={dark.width}
        />
      ) : null}
    </span>
  )
}

/**
 * Logo 加名稱的識別區塊；沒有 Logo 也沒有名稱時不畫任何東西。
 *
 * Logo 載入失敗改顯示名稱文字（沒有名稱就什麼都不顯示）。
 */
export function DeploymentIdentity({
  profile,
  showEnvironmentBadge = false,
  className,
  caption,
}: {
  profile: DeploymentProfile | null
  showEnvironmentBadge?: boolean
  className?: string
  /**
   * 名稱下方的一行小字（歡迎頁放產品名）。有給時，沒有 profile、
   * Logo 與名稱也會畫出這一行；沒給時行為與先前完全相同。
   */
  caption?: string
}) {
  const [logoFailed, setLogoFailed] = useState(false)
  if (profile === null && !caption) return null
  const name = profile?.identity.display_name ?? null
  const logo = logoFailed ? null : (profile?.branding.logo ?? null)
  const badge =
    showEnvironmentBadge && profile ? profile.identity.environment_label : null
  if (!name && !logo && !badge && !caption) return null
  // 旁邊有名稱時 Logo 純裝飾（alt=""）；只有 Logo 時依序取
  // `logo_alt`（後端已回退到名稱）、名稱、固定文字。
  const alt = name ? '' : (logo?.alt ?? FALLBACK_LOGO_ALT)
  const nameNode = name ? (
    <span className="deployment-identity__name">{name}</span>
  ) : null
  const badgeNode =
    badge && profile ? <EnvironmentBadge profile={profile} /> : null
  return (
    <div
      className={
        className ? `deployment-identity ${className}` : 'deployment-identity'
      }
    >
      {logo ? (
        <DeploymentLogoImages
          alt={alt}
          logo={logo}
          onError={() => setLogoFailed(true)}
        />
      ) : null}
      {caption ? (
        // 名稱與小字垂直堆疊、與 Logo 垂直置中。
        <span className="deployment-identity__text">
          {nameNode}
          <span className="deployment-identity__caption">{caption}</span>
          {badgeNode}
        </span>
      ) : (
        <>
          {nameNode}
          {badgeNode}
        </>
      )}
    </div>
  )
}
