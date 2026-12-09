import darkLogo from './assets/brand/SPEKO_footer_dark.svg'
import lightLogo from './assets/brand/SPEKO_footer_light.svg'
import './styles/site-footer.css'

/**
 * 全站頁尾（UDS-R21、R22）：版本與開發商標示。
 *
 * 頁尾不放回報入口（#963）：回報改由帳號選單的支援頁提供，信件格式
 * 由 `reportProblem.ts` 保留供該頁使用。
 */
export function VersionFooterDisplay({
  version,
  commit,
}: {
  version: string
  commit: string
}) {
  return (
    <footer className="site-footer">
      <div className="site-footer__meta">
        <span title={commit ? `Commit ${commit}` : undefined}>
          InspectFlow v{version}
        </span>
      </div>
      <span className="site-footer__sep" aria-hidden="true">
        ·
      </span>
      <div className="site-footer__brand">
        Powered by
        {/* 兩張圖都有 alt：被 CSS 隱藏的那張不會進輔助科技的讀取樹。 */}
        <img
          className="site-footer__logo site-footer__logo--light"
          src={lightLogo}
          alt="SPEKO"
        />
        <img
          className="site-footer__logo site-footer__logo--dark"
          src={darkLogo}
          alt="SPEKO"
        />
      </div>
    </footer>
  )
}

/** 帶入建置時注入的版本與 commit 的頁尾。 */
export default function VersionFooter() {
  return (
    <VersionFooterDisplay
      version={__INSPECTFLOW_VERSION__}
      commit={__INSPECTFLOW_COMMIT__}
    />
  )
}
