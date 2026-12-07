import type { SyntheticEvent } from 'react'
import { useLocation } from 'react-router'

import darkLogo from './assets/brand/SPEKO_footer_dark.svg'
import lightLogo from './assets/brand/SPEKO_footer_light.svg'
import { buildReportMailto, routePatternFor } from './reportProblem'
import { SUPPORT_EMAIL } from './support'
import './styles/site-footer.css'

/**
 * 全站頁尾（UDS-R21、R22）：版本、回報問題與開發商標示。
 *
 * 不依賴 Router，路由樣板由外層傳入，方便單獨測試。
 */
export function VersionFooterDisplay({
  version,
  commit,
  routePattern,
}: {
  version: string
  commit: string
  routePattern: string
}) {
  const mailInfo = () => ({
    version,
    commit,
    routePattern,
    host: window.location.host,
  })

  // 時間要是「點擊當下」，所以不在繪製時固定：游標靠近、觸控按下、
  // 鍵盤聚焦與點擊時才重組 href（郵件程式在點擊的預設動作才讀它）。
  const refreshHref = (event: SyntheticEvent<HTMLAnchorElement>) => {
    event.currentTarget.href = buildReportMailto({
      ...mailInfo(),
      now: new Date(),
    })
  }

  return (
    <footer className="site-footer">
      <div className="site-footer__meta">
        <span title={commit ? `Commit ${commit}` : undefined}>
          InspectFlow v{version}
        </span>
        <span className="site-footer__sep" aria-hidden="true">
          ·
        </span>
        <span>
          回報問題：
          <a
            className="site-footer__mail"
            href={buildReportMailto(mailInfo())}
            onClick={refreshHref}
            onFocus={refreshHref}
            onPointerDown={refreshHref}
          >
            {SUPPORT_EMAIL}
          </a>
        </span>
      </div>
      <span className="site-footer__sep" aria-hidden="true">
        ·
      </span>
      <div className="site-footer__brand">
        平台開發及維護：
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
        思倍秀有限公司
      </div>
    </footer>
  )
}

/** 帶入建置時注入的版本與目前路由樣板的頁尾。 */
export default function VersionFooter() {
  const { pathname } = useLocation()
  return (
    <VersionFooterDisplay
      version={__INSPECTFLOW_VERSION__}
      commit={__INSPECTFLOW_COMMIT__}
      routePattern={routePatternFor(pathname)}
    />
  )
}
