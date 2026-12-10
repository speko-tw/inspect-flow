import darkLogo from './assets/brand/SPEKO_footer_dark.svg'
import lightLogo from './assets/brand/SPEKO_footer_light.svg'
import './styles/site-footer.css'

/** 版權起始年：首次發布的年份，不隨建置或執行時間變動。 */
const COPYRIGHT_START_YEAR = 2026

/**
 * 版權年份文字：當年與起始年相同只寫一個年份，其後寫「起始年–當年」
 * （en dash）。瀏覽器時鐘早於起始年時仍顯示起始年，避免出現倒退的區間。
 */
function copyrightYears(currentYear: number): string {
  return currentYear <= COPYRIGHT_START_YEAR
    ? String(COPYRIGHT_START_YEAR)
    : `${COPYRIGHT_START_YEAR}\u2013${currentYear}`
}

/**
 * 全站頁尾（UDS-R21、R22）：版本、開發商標示與版權行。
 *
 * 頁尾不放回報入口（#963）：回報改由帳號選單的支援頁提供，信件格式
 * 由 `reportProblem.ts` 保留供該頁使用。
 *
 * 版權行是法律聲明，用法定名稱而非品牌名 SPEKO：著作權法第 13 條規定，
 * 以通常之方法表示著作人之本名或眾所周知之別名者，推定為該著作之著作人；
 * 品牌名的推定力較弱，所以寫公司法定名稱。這是 UDS-R21「頁尾不另寫公司
 * 名稱」的例外（#997）。
 *
 * @param year 當年（西元）；由呼叫端帶入，測試才能固定年份。
 */
export function VersionFooterDisplay({
  version,
  commit,
  year,
}: {
  version: string
  commit: string
  year: number
}) {
  return (
    <footer className="site-footer">
      <div className="site-footer__main">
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
      </div>
      {/* 分兩段各自成塊：窄螢幕換行只發生在兩段之間，「·」會跟著後段，
          不會孤立在行尾。 */}
      <p className="site-footer__copyright">
        <span className="site-footer__copyright-part">
          © {copyrightYears(year)} 思倍秀有限公司
        </span>{' '}
        <span className="site-footer__copyright-part">
          · Special Kingdom Co. Ltd.
        </span>
      </p>
    </footer>
  )
}

/** 帶入建置時注入的版本與 commit，以及瀏覽器當年的頁尾。 */
export default function VersionFooter() {
  return (
    <VersionFooterDisplay
      version={__INSPECTFLOW_VERSION__}
      commit={__INSPECTFLOW_COMMIT__}
      year={new Date().getFullYear()}
    />
  )
}
